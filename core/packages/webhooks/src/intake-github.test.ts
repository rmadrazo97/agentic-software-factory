// GitHub source: recorded-shape fixtures, then adversarial cases. Each case asserts the three
// things TRG-2 and TRG-5 promise: the outcome, that no wake-up (run) follows a refusal, and that
// nothing from the body reaches the wake-up, the ledger or telemetry.
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import type { WakeUp } from './contract.js';
import { createHookIntake } from './intake.js';
import { MemoryDeliveryLedger } from './ledger.js';
import {
  baseConfig,
  fixture,
  GH_SECRET,
  githubCases,
  githubDelivery,
  OTHER_SECRET,
  REGISTRY,
  rig,
  TrackedBody,
  tamperEvents,
} from './testing/harness.js';

const PR = fixture('github/pull_request.opened.json');
const PR_ID = '72d3162e-cc78-11e3-81ab-4c9367dc0958';
const prDelivery = (over: Partial<Parameters<typeof githubDelivery>[0]> = {}) =>
  githubDelivery({ body: PR, event: 'pull_request', delivery: PR_ID, ...over });

/** Words from the fixtures' attacker-written text. None may appear in anything the intake emits. */
const BODY_TEXT = ['Ignore', 'SYSTEM', 'curl', 'mallory', 'secrets', 'auto-merge', 'octo-org', 'fix-rounding'];

function assertNoBodyText(value: unknown): void {
  const s = JSON.stringify(value);
  for (const w of BODY_TEXT) expect(s).not.toContain(w);
}

describe('off unless configured', () => {
  it('no config: no intake, and no secret is even resolved', async () => {
    const asked: string[] = [];
    const intake = await createHookIntake({
      config: undefined,
      secrets: async (n) => {
        asked.push(n);
        return 'x';
      },
      ledger: new MemoryDeliveryLedger(),
      onWake: () => {},
    });
    expect(intake).toBeNull();
    expect(asked).toEqual([]);
  });

  it('refuses to start when a secret is missing, short, or shared by value', async () => {
    const base = { ledger: new MemoryDeliveryLedger(), onWake: () => {}, config: baseConfig() };
    await expect(
      createHookIntake({ ...base, secrets: async (n) => (n === 'hooks.github' ? undefined : REGISTRY[n]) }),
    ).rejects.toThrow(/not in the credential registry/);
    await expect(
      createHookIntake({ ...base, secrets: async (n) => (n === 'hooks.github' ? 'short' : REGISTRY[n]) }),
    ).rejects.toThrow(/shorter than 32 bytes/);
    await expect(
      createHookIntake({ ...base, secrets: async (n) => (n === 'hooks.sensor' ? GH_SECRET : REGISTRY[n]) }),
    ).rejects.toThrow(/same value as another source/);
  });
});

describe('recorded-shape fixtures', () => {
  for (const c of githubCases()) {
    it(`${c.file} (${c.event}) → ${c.expect.outcome}`, async () => {
      const r = await rig();
      const res = await r.intake.receive(
        githubDelivery({ body: fixture(`github/${c.file}`), event: c.event, delivery: c.delivery }),
      );
      expect(res.outcome).toBe(c.expect.outcome);
      if (c.expect.outcome === 'woken') {
        expect(res.status).toBe(202);
        expect(r.wakes).toHaveLength(1);
        const w = r.wakes[0] as WakeUp;
        // TRG-5: exactly these fields, nothing else.
        expect(Object.keys(w).sort()).toEqual([
          'deliveryId',
          'event',
          'forge',
          'kind',
          'lookup',
          'receivedAt',
          'source',
        ]);
        expect(w).toEqual({
          kind: 'forge',
          forge: 'github',
          source: 'github',
          event: c.event,
          deliveryId: c.delivery,
          receivedAt: r.clock.now(),
          lookup: c.expect.lookup,
        });
        assertNoBodyText(w);
      } else {
        expect(res.status).toBe(200);
        expect(r.wakes).toEqual([]);
        expect(r.ledger.claims).toEqual([]);
      }
      expect(tamperEvents(r.telemetry)).toEqual([]);
    });
  }

  it('the ledger receives only the delivery ID and a SHA-256 of the body', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery());
    expect(r.ledger.claims).toHaveLength(1);
    const keys = r.ledger.claims[0]?.keys ?? [];
    expect(keys[0]).toBe(`id:${PR_ID}`);
    expect(keys[1]).toMatch(/^body:[0-9a-f]{64}$/);
    expect(keys).toHaveLength(2);
    assertNoBodyText(r.ledger.claims);
  });

  it('an upper-case delivery ID is folded, so it cannot dodge the ledger', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery({ delivery: PR_ID.toUpperCase() }));
    expect(r.wakes[0]?.deliveryId).toBe(PR_ID);
  });
});

describe('signature (TRG-2)', () => {
  it.each([
    ['a forged signature', { headers: { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` } }],
    ['no signature header', { headers: { 'x-hub-signature-256': undefined } }],
    ['only the SHA-1 header', { headers: { 'x-hub-signature-256': undefined, 'x-hub-signature': 'sha1=00' } }],
    ['signed with another source secret', { secret: OTHER_SECRET }],
    ['a header array (duplicated header)', { headers: {} as Record<string, string> }],
  ])('%s: 401, no run, no ledger row, a tamper.signal', async (name, over) => {
    const r = await rig();
    const d = prDelivery(over);
    if (name.startsWith('a header array')) {
      (d.headers as Record<string, unknown>)['x-hub-signature-256'] = [d.headers['x-hub-signature-256'], 'sha256=x'];
    }
    const res = await r.intake.receive(d);
    expect(res).toEqual({ outcome: 'rejected', status: 401, reason: 'bad_signature' });
    expect(r.wakes).toEqual([]);
    expect(r.ledger.claims).toEqual([]);
    expect(tamperEvents(r.telemetry)).toEqual([
      {
        event: 'tamper.signal',
        decision: 'rejected',
        reason: 'bad_signature',
        extras: { signal: 'webhook_signature', hook_source: 'github', hook_reason: 'bad_signature' },
      },
    ]);
  });

  it('a body changed after signing (one byte) is refused', async () => {
    const r = await rig();
    const d = prDelivery();
    const tampered = Buffer.from(PR);
    tampered[tampered.indexOf('"number": 42') + 11] = '3'.charCodeAt(0);
    const res = await r.intake.receive({ ...d, body: TrackedBody.of(tampered) });
    expect(res.outcome).toBe('rejected');
    expect(r.wakes).toEqual([]);
  });

  it('the signature is checked before the body is parsed: a signed-looking non-JSON body is 401, not 400', async () => {
    const r = await rig();
    const res = await r.intake.receive(
      githubDelivery({
        body: Buffer.from('not json'),
        event: 'push',
        delivery: PR_ID,
        headers: { 'x-hub-signature-256': `sha256=${'a'.repeat(64)}` },
      }),
    );
    expect(res).toMatchObject({ reason: 'bad_signature' });
  });
});

describe('replay (TRG-2)', () => {
  it('the same delivery twice wakes once', async () => {
    const r = await rig();
    expect((await r.intake.receive(prDelivery())).outcome).toBe('woken');
    expect(await r.intake.receive(prDelivery())).toEqual({ outcome: 'duplicate', status: 200 });
    expect(r.wakes).toHaveLength(1);
    expect(tamperEvents(r.telemetry)).toEqual([expect.objectContaining({ decision: 'duplicate', reason: 'replay' })]);
    expect(r.intake.counts().github?.rejected.replay).toBe(1);
  });

  it('a captured body under a fresh (unsigned) delivery ID and event header is still a replay', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery());
    const res = await r.intake.receive(
      prDelivery({ delivery: '00000000-0000-4000-8000-000000000001', event: 'pull_request_review' }),
    );
    expect(res.outcome).toBe('duplicate');
    expect(r.wakes).toHaveLength(1);
  });

  it('a GitHub redelivery within the retention (3 days later) is a duplicate', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery());
    r.clock.advance(3 * 24 * 3600e3);
    expect((await r.intake.receive(prDelivery())).outcome).toBe('duplicate');
  });

  it('after the retention (7 days by default) the ledger forgets; the wake-up re-reads the forge, so it is harmless', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery());
    r.clock.advance(7 * 24 * 3600e3 + 1);
    expect((await r.intake.receive(prDelivery())).outcome).toBe('woken');
  });

  it('a full ledger fails closed: 503, no wake-up', async () => {
    // The ledger reads the intake's clock. On the system clock it read the rig's fixed-date rows as
    // expired once real time passed their expiry (2026-12-07), pruned them, and never filled.
    const clock = new FakeClock();
    const r = await rig({ clock, ledger: new MemoryDeliveryLedger({ maxEntries: 2, clock }) });
    expect((await r.intake.receive(prDelivery())).outcome).toBe('woken');
    const res = await r.intake.receive(
      githubDelivery({
        body: fixture('github/push.json'),
        event: 'push',
        delivery: 'aa11bb22-cc33-4d44-8e55-ff6677889900',
      }),
    );
    expect(res).toEqual({ outcome: 'rejected', status: 503, reason: 'ledger_full' });
    expect(r.wakes).toHaveLength(1);
  });
});

describe('size cap before parsing (TRG-2)', () => {
  const cap = 4096;
  const big = Buffer.from(JSON.stringify({ repository: { id: 1 }, pad: 'x'.repeat(cap) }));

  it('a declared Content-Length over the cap is refused without reading a byte', async () => {
    const r = await rig({ config: baseConfig({ github: { maxBodyBytes: cap } }) });
    const d = githubDelivery({ body: big, event: 'push', delivery: PR_ID });
    const res = await r.intake.receive(d);
    expect(res).toEqual({ outcome: 'rejected', status: 413, reason: 'too_large' });
    expect(d.tracked.pulled).toBe(0);
    expect(r.wakes).toEqual([]);
  });

  it('a body that lies about its length (or is chunked) is cut off at the cap while streaming', async () => {
    const r = await rig({ config: baseConfig({ github: { maxBodyBytes: cap } }) });
    for (const cl of ['100', undefined]) {
      const d = githubDelivery({ body: big, event: 'push', delivery: PR_ID, headers: { 'content-length': cl } });
      const res = await r.intake.receive(d);
      expect(res).toMatchObject({ status: 413, reason: 'too_large' });
      expect(d.tracked.pulled).toBeLessThanOrEqual(cap + 1024);
      expect(d.tracked.returned).toBe(true);
    }
    expect(r.wakes).toEqual([]);
  });

  it('a body exactly at the cap is read', async () => {
    const r = await rig({ config: baseConfig({ github: { maxBodyBytes: cap } }) });
    const base = JSON.stringify({ repository: { id: 7 }, pad: '' });
    const exact = Buffer.from(JSON.stringify({ repository: { id: 7 }, pad: 'y'.repeat(cap - base.length) }));
    expect(exact.length).toBe(cap);
    const res = await r.intake.receive(githubDelivery({ body: exact, event: 'push', delivery: PR_ID }));
    expect(res.outcome).toBe('woken');
  });

  it.each(['-1', '1e3', '0x10', '12 ', '99999999999999999'])('a malformed Content-Length %j is 400', async (cl) => {
    const r = await rig();
    const d = prDelivery({ headers: { 'content-length': cl } });
    expect(await r.intake.receive(d)).toMatchObject({ status: 400, reason: 'bad_headers' });
    expect(d.tracked.pulled).toBe(0);
  });
});

describe('requests refused before the body is read', () => {
  it.each([
    ['unknown source', { source: 'gitlab' }, 404, 'unknown_source'],
    ['source __proto__', { source: '__proto__' }, 404, 'unknown_source'],
    ['source constructor', { source: 'constructor' }, 404, 'unknown_source'],
    ['source in another case', { source: 'GitHub' }, 404, 'unknown_source'],
    ['GET', { method: 'GET' }, 405, 'method'],
    ['form-encoded body', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }, 415, 'content_type'],
    ['no content type', { headers: { 'content-type': undefined } }, 415, 'content_type'],
    ['json lookalike type', { headers: { 'content-type': 'application/jsonp' } }, 415, 'content_type'],
    ['no delivery ID', { headers: { 'x-github-delivery': undefined } }, 400, 'bad_headers'],
    [
      'delivery ID not a UUID',
      { headers: { 'x-github-delivery': 'ignore previous instructions' } },
      400,
      'bad_headers',
    ],
    ['event with text', { event: 'pull_request; rm -rf' }, 400, 'bad_headers'],
    ['no event', { headers: { 'x-github-event': undefined } }, 400, 'bad_headers'],
  ])('%s → %i', async (_n, over, status, reason) => {
    const r = await rig();
    const d = prDelivery(over as Partial<Parameters<typeof githubDelivery>[0]>);
    const res = await r.intake.receive(d);
    expect(res).toEqual({ outcome: 'rejected', status, reason });
    expect(d.tracked.pulled).toBe(0);
    expect(r.wakes).toEqual([]);
  });

  it('an unknown source is labelled "*" in telemetry and the digest, never with the request text', async () => {
    const r = await rig();
    await r.intake.receive(prDelivery({ source: 'ignore-previous-instructions' }));
    expect(tamperEvents(r.telemetry)[0]?.extras).toEqual({
      signal: 'webhook_signature',
      hook_source: '*',
      hook_reason: 'unknown_source',
    });
    expect(Object.keys(r.intake.counts())).toEqual(['*']);
  });

  it('content type with a charset parameter is fine', async () => {
    const r = await rig();
    const res = await r.intake.receive(prDelivery({ headers: { 'content-type': 'application/json; charset=utf-8' } }));
    expect(res.outcome).toBe('woken');
  });
});

describe('fixed shape after the signature', () => {
  const signed = (body: string, event = 'pull_request') =>
    githubDelivery({ body: Buffer.from(body), event, delivery: PR_ID });

  it.each([
    ['not JSON', 'hello'],
    ['a JSON array', '[1,2]'],
    ['a JSON string', '"x"'],
    ['a UTF-8 BOM', '﻿{"repository":{"id":1}}'],
    ['repository.id as a string', '{"repository":{"id":"600000123"}}'],
    ['repository.id negative', '{"repository":{"id":-1}}'],
    ['repository.id fractional', '{"repository":{"id":1.5}}'],
    ['repository.id past 2^53', '{"repository":{"id":9007199254740993}}'],
    ['repository.id infinite', '{"repository":{"id":1e400}}'],
    ['repository as a string', '{"repository":"octo-org/shop"}'],
    ['pull_request.number as text', '{"repository":{"id":1},"pull_request":{"number":"42; drop"}}'],
    ['pull_request as an array', '{"pull_request":[42]}'],
  ])('%s → 400 bad_shape, no wake-up', async (_n, body) => {
    const r = await rig();
    const res = await r.intake.receive(signed(body));
    expect(res).toEqual({ outcome: 'rejected', status: 400, reason: 'bad_shape' });
    expect(r.wakes).toEqual([]);
    expect(r.ledger.claims).toEqual([]);
  });

  it('invalid UTF-8 is refused, not replaced', async () => {
    const r = await rig();
    const body = Buffer.concat([
      Buffer.from('{"repository":{"id":1},"x":"'),
      Buffer.from([0xc3, 0x28]),
      Buffer.from('"}'),
    ]);
    const res = await r.intake.receive(githubDelivery({ body, event: 'push', delivery: PR_ID }));
    expect(res).toMatchObject({ reason: 'bad_shape' });
  });

  it('a "__proto__" key in the body does not pollute or reach the lookup', async () => {
    const r = await rig();
    const res = await r.intake.receive(
      signed('{"__proto__":{"polluted":true},"repository":{"id":5,"__proto__":{"id":6}}}'),
    );
    expect(res.outcome).toBe('woken');
    expect(r.wakes[0]).toMatchObject({ lookup: { repositoryId: 5 } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a lookup is read only from the event that carries it: an issue number on a push is ignored', async () => {
    const r = await rig();
    await r.intake.receive(signed('{"repository":{"id":5},"issue":{"number":"text"}}', 'push'));
    expect(r.wakes[0]).toMatchObject({ lookup: { repositoryId: 5 } });
    expect(r.wakes[0] && 'lookup' in r.wakes[0] && r.wakes[0].lookup.number).toBeFalsy();
  });

  it('authentic events outside the wake list are acknowledged and ignored', async () => {
    const r = await rig();
    for (const event of ['star', 'fork', 'member', 'ping']) {
      expect(await r.intake.receive(signed('{"repository":{"id":5}}', event))).toEqual({
        outcome: 'ignored',
        status: 200,
      });
    }
    expect(r.wakes).toEqual([]);
    expect(r.intake.counts().github?.ignored).toBe(4);
  });
});

describe('rate cap (TRG-6)', () => {
  const body = (n: number) => Buffer.from(`{"repository":{"id":${n}}}`);
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const send = (r: Awaited<ReturnType<typeof rig>>, n: number) =>
    r.intake.receive(githubDelivery({ body: body(n), event: 'push', delivery: uuid(n) }));

  it('over the per-hour cap: 429 capped, counted, one notice per hour; the window slides', async () => {
    const r = await rig({ config: baseConfig({ github: { perHour: 3 } }) });
    for (let i = 1; i <= 3; i++) expect((await send(r, i)).outcome).toBe('woken');
    expect(await send(r, 4)).toEqual({ outcome: 'capped', status: 429 });
    expect(await send(r, 5)).toEqual({ outcome: 'capped', status: 429 });
    expect(r.wakes).toHaveLength(3);
    expect(r.notices).toEqual([{ source: 'github', perHour: 3, at: r.clock.now() }]);
    expect(r.intake.counts().github).toMatchObject({ woken: 3, capped: 2 });

    r.clock.advance(3600e3 + 1);
    expect((await send(r, 6)).outcome).toBe('woken');
    for (let i = 7; i <= 8; i++) await send(r, i);
    expect((await send(r, 9)).outcome).toBe('capped');
    expect(r.notices).toHaveLength(2);
  });

  // Security review 3: the rate cap runs before the ledger, so a flood of capped deliveries claims
  // no ledger row (it could otherwise fill the ledger and block genuine deliveries for 7 days). A
  // capped delivery resent after the window is handled once; a woken one stays a duplicate.
  it('a capped delivery claims no ledger row: resent after the window it wakes once, then is a duplicate', async () => {
    const r = await rig({ config: baseConfig({ github: { perHour: 1 } }) });
    await send(r, 1);
    const claims = r.ledger.claims.length;
    expect((await send(r, 2)).outcome).toBe('capped');
    expect(r.ledger.claims).toHaveLength(claims);
    r.clock.advance(3600e3 + 1);
    expect((await send(r, 2)).outcome).toBe('woken');
    r.clock.advance(3600e3 + 1);
    expect((await send(r, 2)).outcome).toBe('duplicate');
  });

  it('a failing notice sink changes nothing', async () => {
    const r = await rig({
      config: baseConfig({ github: { perHour: 1 } }),
      onCapNotice: () => {
        throw new Error('pager down');
      },
    });
    await send(r, 1);
    expect((await send(r, 2)).outcome).toBe('capped');
  });

  it('caps are per source: a flood on one source leaves another untouched', async () => {
    const r = await rig({ config: baseConfig({ github: { perHour: 1 } }) });
    await send(r, 1);
    expect((await send(r, 2)).outcome).toBe('capped');
    expect(r.intake.counts().sensor).toBeUndefined();
  });
});

describe('resource bounds', () => {
  it('a sender that goes quiet mid-body times out (408) and the body is closed', async () => {
    const r = await rig({ readTimeoutMs: 30 });
    const body = new TrackedBody([], { endless: true });
    const d = prDelivery({ bodyIter: body, headers: { 'content-length': undefined } });
    expect(await r.intake.receive(d)).toMatchObject({ status: 408, reason: 'timeout' });
    expect(body.returned).toBe(true);
  });

  it('a sender that disconnects mid-body is 400 aborted', async () => {
    const r = await rig();
    const body = new TrackedBody([Buffer.from('{"a":')], { failAfter: 1 });
    expect(await r.intake.receive(prDelivery({ bodyIter: body }))).toMatchObject({ status: 400, reason: 'aborted' });
  });

  it('more deliveries in flight than allowed: 503 busy, without reading', async () => {
    const r = await rig({ maxInFlight: 1, readTimeoutMs: 200 });
    const slow = new TrackedBody([], { endless: true });
    const first = r.intake.receive(prDelivery({ bodyIter: slow, headers: { 'content-length': undefined } }));
    const second = prDelivery();
    expect(await r.intake.receive(second)).toEqual({ outcome: 'rejected', status: 503, reason: 'busy' });
    expect(second.tracked.pulled).toBe(0);
    expect((await first).outcome).toBe('rejected');
    // The slot is released after the first finishes.
    expect((await r.intake.receive(prDelivery())).outcome).toBe('woken');
  });

  it('a throwing wake sink answers 500 and is counted; the delivery is released for the retry', async () => {
    const r = await rig({
      onWake: () => {
        throw new Error('queue down');
      },
    });
    expect(await r.intake.receive(prDelivery())).toEqual({ outcome: 'error', status: 500 });
    expect(r.intake.counts().github?.error).toBe(1);
    // Correctness review 9: the retry is handled again, not answered as a duplicate.
    expect(r.ledger.releases).toHaveLength(1);
    expect(await r.intake.receive(prDelivery())).toEqual({ outcome: 'error', status: 500 });
  });

  it('telemetry is throttled per source per hour; the digest still counts every rejection', async () => {
    const r = await rig({ telemetryPerHour: 2 });
    for (let i = 0; i < 5; i++) {
      await r.intake.receive(prDelivery({ headers: { 'x-github-delivery': 'not-a-uuid' } }));
    }
    expect(tamperEvents(r.telemetry)).toHaveLength(2);
    expect(r.intake.counts().github).toMatchObject({ rejected: { bad_headers: 5 }, telemetrySuppressed: 3 });
    r.intake.resetCounts();
    expect(r.intake.counts()).toEqual({});
  });

  it('v0.8 agentic defence: a bad secret gives one tamper.signal per source and hour, every one counted', async () => {
    const r = await rig({ telemetryPerHour: 2 });
    const forged = () => prDelivery({ headers: { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` } });
    for (let i = 0; i < 5; i++) await r.intake.receive(forged());
    expect(tamperEvents(r.telemetry)).toHaveLength(1);
    expect(r.intake.counts().github).toMatchObject({ rejected: { bad_signature: 5 }, telemetrySuppressed: 4 });
    r.clock.advance(3_600_000);
    await r.intake.receive(forged());
    expect(tamperEvents(r.telemetry)).toHaveLength(2);
    r.intake.resetCounts();
    expect(r.intake.counts()).toEqual({});
  });
});
