// V7-6: the lease writer (plan-v0.7 3.1 "Lease"; inv-62, inv-63, inv-67): the key file's checks,
// the API-key form only, the issue recorded before the key leaves, renewal at 60 minutes on a fake
// clock, the end recorded, and the value in no refusal, log line or record.
import { chmod, chown, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CREDENTIAL_LEASE_MS, type DeployConfig } from '@asf/api';
import type { ModelRule } from '@asf/seams';
import { FakeClock, fakeKeyRoute } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkedModelKey, issueLease, LEASE_RULES, LeaseRefused, readModelKey } from './lease.js';
import { RecordingLog } from './testing/env.js';

// Built by concatenation so no fixture looks like a credential.
const KEY = ['fake', 'model', 'key', '0123456789abcdef0123456789abcdef'].join('-');
const SUBSCRIPTION = ['sk', 'ant', 'oat01', 'x'.repeat(40)].join('-');
const route = fakeKeyRoute();
let rule: ModelRule;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-v76-lease-'));
  rule = (await route.prepare({ runId: 'r', modelId: 'fake-model-1' })).model;
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deploy(file = '/keys/model'): DeployConfig {
  return { sandbox: null, proxy: null, modelKey: { file, secretRef: 'model-key' } };
}

class LeaseStore {
  readonly issued: { runId: string | null; stepId: string; name: string; host: string }[] = [];
  readonly ended: string[] = [];
  failIssue = false;
  async issueLease(l: { runId: string | null; stepId: string; name: string; host: string }) {
    if (this.failIssue) throw new Error('down');
    this.issued.push(l);
    return { id: String(this.issued.length), ...l, issuedAt: new Date(), endedAt: null };
  }
  async endLeases(stepId: string) {
    this.ended.push(stepId);
    return 1;
  }
}

function ctx(store: LeaseStore, d: DeployConfig = deploy()) {
  const log = new RecordingLog();
  return { c: { store, config: { deploy: d }, log } as never, log };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
};

describe('the key file', () => {
  it('reads a 0600 regular file, dropping one trailing newline', async () => {
    const f = join(dir, 'ok');
    await writeFile(f, `${KEY}\n`, { mode: 0o600 });
    await chmod(f, 0o600);
    expect(await readModelKey(f)).toBe(KEY);
  });

  it('refuses a group- or world-readable file, a symlink, an empty or missing file, with fixed codes', async () => {
    const open = join(dir, 'open');
    await writeFile(open, KEY);
    await chmod(open, 0o644);
    const link = join(dir, 'link');
    const target = join(dir, 'target');
    await writeFile(target, KEY, { mode: 0o600 });
    await symlink(target, link);
    const empty = join(dir, 'empty');
    await writeFile(empty, '', { mode: 0o600 });
    const codes: string[] = [];
    for (const f of [open, link, empty, join(dir, 'missing')]) {
      try {
        await readModelKey(f);
        codes.push('read');
      } catch (err) {
        expect(err).toBeInstanceOf(LeaseRefused);
        expect(String((err as Error).message)).not.toContain(KEY);
        codes.push((err as LeaseRefused).rule);
      }
    }
    expect(codes).toEqual([
      LEASE_RULES.keyFileMode,
      LEASE_RULES.keyUnreadable,
      LEASE_RULES.keyUnreadable,
      LEASE_RULES.keyUnreadable,
    ]);
  });

  it('inv-63: a subscription-shaped token is refused as a key; the refusal holds no part of it', async () => {
    const err = await checkedModelKey(deploy(), route, 'model-key', async () => SUBSCRIPTION).catch((e) => e);
    expect(err).toBeInstanceOf(LeaseRefused);
    expect(err.rule).toBe(LEASE_RULES.keyForm);
    expect(JSON.stringify({ m: err.message, r: err.rule })).not.toContain('oat01');
    expect(await checkedModelKey(deploy(), route, 'model-key', async () => KEY)).toBe(KEY);
  });

  it('no key configured, or a rule naming another secret: refused', async () => {
    const none: DeployConfig = { sandbox: null, proxy: null };
    await expect(checkedModelKey(none, route, null, async () => KEY)).rejects.toMatchObject({
      rule: LEASE_RULES.noModelKey,
    });
    await expect(checkedModelKey(deploy(), route, 'other-key', async () => KEY)).rejects.toMatchObject({
      rule: LEASE_RULES.secretRefMismatch,
    });
  });
});

describe('the lease', () => {
  it('inv-67: issued at step start, renewed at 60 minutes (two issue events), ended at step end', async () => {
    const store = new LeaseStore();
    const clock = new FakeClock();
    const { c, log } = ctx(store);
    const lease = await issueLease(
      c,
      { route, rule, runId: 'run-1', stepId: 'step-1', mayRenew: () => true, onLost: () => undefined },
      { readKey: async () => KEY, sleep: (ms) => clock.sleep(ms) },
    );
    expect(lease.secrets).toEqual({ 'model-key': KEY });
    expect(store.issued).toEqual([{ runId: 'run-1', stepId: 'step-1', name: 'model-key', host: rule.host }]);
    clock.advance(CREDENTIAL_LEASE_MS - 1);
    await flush();
    expect(store.issued).toHaveLength(1);
    clock.advance(1);
    await flush();
    expect(store.issued).toHaveLength(2);
    expect(lease.issues()).toBe(2);
    await lease.end();
    await lease.end();
    expect(store.ended).toEqual(['step-1']);
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(store.issued).toHaveLength(2);
    // Names and hosts only: the value is in no record and no log line.
    expect(JSON.stringify({ issued: store.issued, log: log.lines })).not.toContain(KEY);
  });

  it('stops renewing once the run has no time left; the lease lapses with the step', async () => {
    const store = new LeaseStore();
    const clock = new FakeClock();
    let left = true;
    const lease = await issueLease(
      ctx(store).c,
      { route, rule, runId: null, stepId: 'triage-step', mayRenew: () => left, onLost: () => undefined },
      { readKey: async () => KEY, sleep: (ms) => clock.sleep(ms) },
    );
    left = false;
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(store.issued).toHaveLength(1);
    expect(store.issued[0]?.runId).toBeNull();
    await lease.end();
  });

  it('a renewal that fails (the key now in a refused form) ends the step: onLost, once, with a code', async () => {
    const store = new LeaseStore();
    const clock = new FakeClock();
    let value = KEY;
    const lost: string[] = [];
    const { c, log } = ctx(store);
    const lease = await issueLease(
      c,
      { route, rule, runId: 'run-1', stepId: 'step-1', mayRenew: () => true, onLost: (r) => lost.push(r) },
      { readKey: async () => value, sleep: (ms) => clock.sleep(ms) },
    );
    value = SUBSCRIPTION;
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(lost).toEqual([LEASE_RULES.keyForm]);
    expect(store.issued).toHaveLength(1);
    expect(JSON.stringify(log.lines)).not.toContain('oat01');
    await lease.end();
  });

  it('request V7-6 #3: a renewal hands the re-read value to the proxy; a proxy that refuses it ends the step', async () => {
    const store = new LeaseStore();
    const clock = new FakeClock();
    const rotated = ['fake', 'model', 'key', 'fedcba9876543210fedcba9876543210'].join('-');
    let value = KEY;
    const pushed: Record<string, string>[] = [];
    const lost: string[] = [];
    let refuse = false;
    const { c, log } = ctx(store);
    const lease = await issueLease(
      c,
      {
        route,
        rule,
        runId: 'run-1',
        stepId: 'step-1',
        mayRenew: () => true,
        onLost: (r) => lost.push(r),
        onRenew: async (s) => {
          if (refuse) throw new Error('refused');
          pushed.push({ ...s });
        },
      },
      { readKey: async () => value, sleep: (ms) => clock.sleep(ms) },
    );
    value = rotated;
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(pushed).toEqual([{ 'model-key': rotated }]);
    refuse = true;
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(lost).toEqual([LEASE_RULES.proxyRenew]);
    expect(JSON.stringify(log.lines)).not.toContain(rotated);
    await lease.end();
  });

  it('no record, no key: an issue that cannot be recorded refuses the lease', async () => {
    const store = new LeaseStore();
    store.failIssue = true;
    await expect(
      issueLease(
        ctx(store).c,
        { route, rule, runId: 'run-1', stepId: 'step-1', mayRenew: () => true, onLost: () => undefined },
        { readKey: async () => KEY },
      ),
    ).rejects.toMatchObject({ rule: LEASE_RULES.leaseUnrecorded });
  });
});

describe('v0.7 review fixes: the key file is read once from a checked descriptor, and the proxy drops it at the end', () => {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

  it.skipIf(!isRoot)('S5: a key file another user owns, or one in a folder others can write, is refused', async () => {
    const theirs = join(dir, 'theirs');
    await writeFile(theirs, KEY, { mode: 0o600 });
    await chown(theirs, 1, 1);
    const open = join(dir, 'open-folder');
    await mkdir(open, { mode: 0o777 });
    await chmod(open, 0o777);
    const inOpen = join(open, 'key');
    await writeFile(inOpen, KEY, { mode: 0o600 });
    for (const f of [theirs, inOpen]) {
      const err = await readModelKey(f).catch((e) => e);
      expect(err).toMatchObject({ rule: LEASE_RULES.keyFileOwner });
      expect(String(err.message)).not.toContain(KEY);
    }
  });

  it('S6: the proxy is told to drop the key at end, once; and when the lease lapses with no renewal left', async () => {
    const store = new LeaseStore();
    const clock = new FakeClock();
    const { c } = ctx(store);
    let revokes = 0;
    const lease = await issueLease(
      c,
      {
        route,
        rule,
        runId: 'run-1',
        stepId: 'step-r1',
        mayRenew: () => true,
        onLost: () => undefined,
        onRevoke: async () => {
          revokes += 1;
        },
      },
      { readKey: async () => KEY, sleep: (ms) => clock.sleep(ms) },
    );
    expect(revokes).toBe(0);
    await lease.end();
    await lease.end();
    expect(revokes).toBe(1);

    let lapsed = 0;
    const lapsing = await issueLease(
      c,
      {
        route,
        rule,
        runId: 'run-1',
        stepId: 'step-r2',
        mayRenew: () => false,
        onLost: () => undefined,
        onRevoke: async () => {
          lapsed += 1;
        },
      },
      { readKey: async () => KEY, sleep: (ms) => clock.sleep(ms) },
    );
    clock.advance(CREDENTIAL_LEASE_MS);
    await flush();
    expect(lapsed).toBe(1);
    expect(store.issued.filter((l) => l.stepId === 'step-r2')).toHaveLength(1);
    await lapsing.end();
    expect(lapsed).toBe(1);
  });
});

