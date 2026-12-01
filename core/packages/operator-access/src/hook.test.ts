// The `operator.access` record from the pam_exec hook (plan v0.8 3.1, inv-84, scenario (cb)).

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type OperatorAccessData, OperatorAccessDataSchema, OperatorSessionRowSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type Approval, approveGrant, requestDigest, requestGrant } from './grant.js';
import { HOOK_LINE_MAX_BYTES, pairSessions, parseHookLine, sessionsOutsideGrants, toAccessEvent } from './hook.js';
import { ACME, ctx, GLOBEX, input, minutes, SOLO, T0 } from './testing/fixtures.js';

const at = (d: Date) => d.toISOString().replace('.000Z', 'Z');
const line = (kind: string, when: Date, user = 'asf-ops', service = 'sshd', pid = '4242') =>
  `asf-access v1 ${kind} ${at(when)} ${user} ${service} ${pid}`;

describe('parseHookLine', () => {
  it('reads the fixed fields, with or without the trailing newline, from text or bytes', () => {
    for (const raw of [line('open', T0), `${line('open', T0)}\n`, Buffer.from(line('open', T0))]) {
      const r = parseHookLine(raw);
      expect(r).toEqual({
        ok: true,
        value: { kind: 'open', at: T0, osUser: 'asf-ops', service: 'sshd', session: 4242 },
      });
    }
  });

  const bad: [string, string | Uint8Array][] = [
    ['empty', ''],
    ['wrong magic', line('open', T0).replace('asf-access', 'asf-acces')],
    ['wrong version', line('open', T0).replace(' v1 ', ' v2 ')],
    ['unknown kind', line('opened', T0)],
    ['an extra field', `${line('open', T0)} extra`],
    ['a missing field', line('open', T0).replace(' 4242', '')],
    ['two spaces', line('open', T0).replace(' sshd', '  sshd')],
    ['a tab', line('open', T0).replace(' sshd', '\tsshd')],
    ['two lines (injection)', `${line('open', T0)}\n${line('close', T0)}`],
    ['CR', `${line('open', T0)}\r\n`],
    ['NUL', line('open', T0).replace('sshd', 'ss\u0000d')],
    ['non-ASCII user', line('open', T0, 'asf-öps')],
    ['bidi control', line('open', T0, 'asf‮ops')],
    ['an ANSI escape', line('open', T0, '\u001b[31m')],
    ['a user too long', line('open', T0, `a${'b'.repeat(32)}`)],
    ['a user with a slash', line('open', T0, '../root')],
    ['uppercase service', line('open', T0, 'asf-ops', 'SSHD')],
    ['a local time', line('open', T0).replace('Z ', '+01:00 ')],
    ['milliseconds', line('open', T0).replace('Z ', '.123Z ')],
    ['an impossible date', 'asf-access v1 open 2026-02-30T10:00:00Z asf-ops sshd 1'],
    ['pid zero', line('open', T0, 'asf-ops', 'sshd', '0')],
    ['pid with a sign', line('open', T0, 'asf-ops', 'sshd', '+12')],
    ['pid over pid_max', line('open', T0, 'asf-ops', 'sshd', '4194305')],
    ['too long', `${line('open', T0)}${' '.repeat(HOOK_LINE_MAX_BYTES)}`],
    ['JSON instead', JSON.stringify({ kind: 'open', at: at(T0), account: 'asf-ops' })],
    ['invalid UTF-8 bytes', new Uint8Array([0x61, 0xff, 0xfe])],
  ];
  for (const [name, raw] of bad) {
    it(`refuses ${name}`, () => {
      const r = parseHookLine(raw);
      expect(r.ok ? 'ok' : r.refusal.code).toBe('hook-line-unreadable');
    });
  }
});

describe('toAccessEvent', () => {
  it('keeps the user as a class, never the login name', () => {
    expect(toAccessEvent(line('open', T0, 'asf-ops'), T0)).toEqual({
      kind: 'open',
      at: '2026-12-01T10:00:00Z',
      account: 'operator-write',
      service: 'sshd',
      session: 4242,
    });
    expect(toAccessEvent(line('close', T0, 'asf-read'), T0)).toMatchObject({ kind: 'close', account: 'operator-read' });
    const owner = toAccessEvent(line('open', T0, 'alice.smith'.replace('.', '_')), T0);
    expect(owner).toMatchObject({ account: 'other' });
    expect(JSON.stringify(owner)).not.toContain('alice');
  });

  it('maps an unlisted PAM service to other', () => {
    expect(toAccessEvent(line('open', T0, 'asf-ops', 'cron'), T0)).toMatchObject({ service: 'other' });
  });

  it('records every report: an unreadable line still yields a row, at the receive time, with nothing else', () => {
    const e = toAccessEvent('garbage; rm -rf /', minutes(1));
    expect(e).toEqual({ kind: 'unreadable', at: '2026-12-01T10:01:00Z' });
  });

  it('a line whose time is far from the receive time (replayed or forged) is unreadable', () => {
    expect(toAccessEvent(line('open', minutes(-10)), T0)).toEqual({ kind: 'unreadable', at: at(T0) });
    expect(toAccessEvent(line('open', minutes(10)), T0)).toEqual({ kind: 'unreadable', at: at(T0) });
    expect(toAccessEvent(line('open', minutes(-1)), T0)).toMatchObject({ kind: 'open' });
  });

  it('every output passes the proposed strict event schema, and the schema refuses extra fields', () => {
    const raws = [line('open', T0), line('close', T0, 'asf-read', 'login'), 'x', line('open', T0, 'ubuntu', 'su')];
    for (const raw of raws) {
      expect(OperatorAccessDataSchema.safeParse(toAccessEvent(raw, T0)).success, raw).toBe(true);
    }
    const extra = { ...toAccessEvent(line('open', T0), T0), rhost: '203.0.113.9' };
    expect(OperatorAccessDataSchema.safeParse(extra).success).toBe(false);
    expect(OperatorAccessDataSchema.safeParse({ kind: 'unreadable', at: at(T0), account: 'other' }).success).toBe(
      false,
    );
    expect(OperatorAccessDataSchema.safeParse({ kind: 'open', at: at(T0), account: 'asf-ops' }).success).toBe(false);
  });
});

describe('pairSessions (digest lines)', () => {
  it('scenario (cb): a session opens and closes, two events, one line with its minutes', () => {
    const events = [toAccessEvent(line('open', T0), T0), toAccessEvent(line('close', minutes(12)), minutes(12))];
    const rows = pairSessions(events);
    expect(rows).toEqual([
      {
        account: 'operator-write',
        service: 'sshd',
        openedAt: '2026-12-01T10:00:00Z',
        closedAt: '2026-12-01T10:12:00Z',
        minutes: 12,
        unreadable: false,
      },
    ]);
    for (const r of rows) expect(OperatorSessionRowSchema.safeParse(r).success).toBe(true);
  });

  it('pairs by session, in any arrival order; keeps unmatched opens, closes and unreadable reports', () => {
    const ev = (raw: string, t: Date) => toAccessEvent(raw, t);
    const events: OperatorAccessData[] = [
      ev(line('close', minutes(5), 'asf-read', 'sshd', '7'), minutes(5)),
      ev(line('open', minutes(1), 'asf-read', 'sshd', '7'), minutes(1)),
      ev(line('open', minutes(2), 'ubuntu', 'sshd', '8'), minutes(2)),
      ev(line('close', minutes(3), 'asf-ops', 'sshd', '9'), minutes(3)),
      ev('junk', minutes(4)),
    ];
    const rows = pairSessions(events);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ account: 'operator-read', minutes: 4 });
    expect(rows[1]).toMatchObject({ account: 'other', closedAt: null });
    expect(rows[2]).toMatchObject({ account: 'operator-write', openedAt: null, closedAt: '2026-12-01T10:03:00Z' });
    expect(rows[3]).toMatchObject({ unreadable: true });
  });

  it('a close from another user with the same pid does not close the session', () => {
    const rows = pairSessions([
      toAccessEvent(line('open', T0, 'asf-ops', 'sshd', '5'), T0),
      toAccessEvent(line('close', minutes(1), 'asf-read', 'sshd', '5'), minutes(1)),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.closedAt).toBeNull();
  });
});

describe('sessionsOutsideGrants', () => {
  const read = (() => {
    const r = requestGrant(input({ clientId: ACME.id }), ctx(), T0);
    if (!r.ok) throw new Error('setup');
    return r.value.grant;
  })();

  it('an operator session inside an active grant of its scope is fine; the client’s own sessions are not judged', () => {
    const events = [
      toAccessEvent(line('open', minutes(5), 'asf-read'), minutes(5)),
      toAccessEvent(line('open', minutes(5), 'ubuntu'), minutes(5)),
    ];
    expect(sessionsOutsideGrants(events, [read], ACME.id)).toEqual([]);
  });

  it('flags a session after the grant expired, one of a higher scope, one on a grant for another client, and unreadable lines', () => {
    const late = toAccessEvent(line('open', minutes(31), 'asf-read'), minutes(31));
    const write = toAccessEvent(line('open', minutes(5), 'asf-ops'), minutes(5));
    const junk = toAccessEvent('junk', minutes(6));
    const anomalies = sessionsOutsideGrants([late, write, junk], [read], ACME.id);
    expect(anomalies.map((a) => a.reason)).toEqual(['no-active-grant', 'no-active-grant', 'unreadable']);
    // The same read grant does not cover GLOBEX's host.
    const elsewhere = toAccessEvent(line('open', minutes(5), 'asf-read'), minutes(5));
    expect(sessionsOutsideGrants([elsewhere], [read], GLOBEX.id)).toHaveLength(1);
  });

  it('an approved write grant covers asf-ops sessions in its window', () => {
    const r = requestGrant(input({ scope: 'write' }), ctx(SOLO), T0);
    if (!r.ok) throw new Error('setup');
    const g = r.value.grant;
    const a: Approval = {
      requestId: g.request.id,
      requestDigest: requestDigest(g.request),
      approver: 'acme-contact-1',
    };
    const approved = approveGrant(g, a, ctx(SOLO), minutes(2));
    if (!approved.ok) throw new Error('setup');
    const inside = toAccessEvent(line('open', minutes(3)), minutes(3));
    const before = toAccessEvent(line('open', minutes(1)), minutes(1));
    expect(sessionsOutsideGrants([inside], [approved.value], ACME.id)).toEqual([]);
    expect(sessionsOutsideGrants([before], [approved.value], ACME.id)).toHaveLength(1);
  });
});

describe('the hook script', () => {
  const script = fileURLToPath(new URL('../../../deploy/hook/asf-session-hook', import.meta.url));
  const run = (env: Record<string, string>, args: string[] = ['--print']) =>
    execFileSync('bash', [script, ...args], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env },
    }).toString();

  it('prints one line the parser reads, for open and close, with its parent pid as the session', () => {
    for (const [type, kind] of [
      ['open_session', 'open'],
      ['close_session', 'close'],
    ] as const) {
      const out = run({ PAM_TYPE: type, PAM_USER: 'asf-ops', PAM_SERVICE: 'sshd' });
      expect(out.endsWith('\n')).toBe(true);
      expect(out.trimEnd().split('\n')).toHaveLength(1);
      const r = parseHookLine(out);
      if (!r.ok) throw new Error(r.refusal.detail);
      expect(r.value).toMatchObject({ kind, osUser: 'asf-ops', service: 'sshd' });
      expect(r.value.session).toBeGreaterThan(0);
      expect(toAccessEvent(out, new Date())).toMatchObject({ kind, account: 'operator-write' });
    }
  });

  it('a hostile PAM_USER or PAM_SERVICE cannot add a line or a field: the report becomes unreadable, not dropped', () => {
    for (const user of ['asf-ops\nasf-access v1 close 2026-12-01T10:00:00Z asf-ops sshd 1', 'a b', '$(id)', '']) {
      const out = run({ PAM_TYPE: 'open_session', PAM_USER: user, PAM_SERVICE: 'sshd' });
      expect(out.trimEnd().split('\n')).toHaveLength(1);
      expect(toAccessEvent(out, new Date()).kind).toBe('unreadable');
    }
    const out = run({ PAM_TYPE: 'open_session', PAM_USER: 'asf-ops', PAM_SERVICE: 'sshd extra' });
    expect(toAccessEvent(out, new Date()).kind).toBe('unreadable');
  });

  it('other PAM stages print nothing, and a missing socket never fails the login', () => {
    expect(run({ PAM_TYPE: 'auth', PAM_USER: 'asf-ops', PAM_SERVICE: 'sshd' })).toBe('');
    const out = run({ PAM_TYPE: 'open_session', PAM_USER: 'asf-ops', PAM_SERVICE: 'sshd' }, [
      '--socket',
      '/nonexistent/asf/access.sock',
    ]);
    expect(out).toBe('');
  });
});
