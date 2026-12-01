// inv-82 (plan-v0.8 §7), the service half on fakes: what leaves the host is `age` only, the
// dump's counts are kept with its name, the restore check records one row per run (codes and
// numbers only), the identity is zeroed and never stored, the scratch database is always dropped,
// and only a passed check opens the install gate. The real tools are `db-tools.real.test.ts`.
import { createHash } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import { dumpName, RestoreCheckedDataSchema } from '@asf/api';
import { ageFile, clearSqlDump } from '@asf/seams/contract';
import { FakeDumpStore, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { DbToolError, type DbTools } from './db-tools.js';
import { createDumpScheduler, runDump } from './dump.js';
import { createOps } from './index.js';
import { offeredDigestOf, readOfferedImage } from './offer.js';
import { identityLines, runRestoreCheck } from './restore.js';
import { dumpDue, installGate, patchStaleOf } from './rules.js';
import { FakeOpsStore, silentLog } from './testing/fake-ops-store.js';

const T0 = new Date('2026-12-01T02:30:00Z');
const RECIPIENT = `age1${'q'.repeat(58)}`;
const IDENTITY = `AGE-SECRET-KEY-1${'Q'.repeat(58)}`;
const COUNTS = { 'public.runs': 3, 'public.run_log': 10 };

class FakeTools implements DbTools {
  released = 0;
  dropped = 0;
  dumpBytes: Buffer = ageFile();
  dumpFails: 'dump' | 'encrypt' | null = null;
  snapshotFails = false;
  restored: Record<string, number> | DbToolError = { ...COUNTS };
  identitySeen: string | null = null;
  async snapshot() {
    if (this.snapshotFails) throw new DbToolError('snapshot');
    return {
      id: '00000003-00000002-1',
      counts: { ...COUNTS },
      release: async () => {
        this.released += 1;
      },
    };
  }
  dumpEncrypted() {
    if (this.dumpFails) {
      const data = new PassThrough();
      data.write(this.dumpBytes.subarray(0, 40));
      const err = new DbToolError(this.dumpFails);
      setTimeout(() => data.destroy(err), 5);
      return { data, done: new Promise<void>((_, rej) => setTimeout(() => rej(err), 5)) };
    }
    return { data: Readable.from([this.dumpBytes]), done: Promise.resolve() };
  }
  async restoreScratch(encrypted: Readable, identity: Buffer) {
    for await (const _ of encrypted) {
      // drain
    }
    this.identitySeen = identity.toString('latin1');
    if (this.restored instanceof DbToolError) throw this.restored;
    return this.restored;
  }
  async dropScratch() {
    this.dropped += 1;
  }
}

function env(o: { dump?: boolean } = {}) {
  let now = T0;
  const store = new FakeOpsStore(() => now);
  const dumpStore = new FakeDumpStore(() => now);
  const tools = new FakeTools();
  const deps = {
    dump: o.dump === false ? undefined : { recipients: [RECIPIENT], at: '02:30' },
    store,
    dumpStore,
    tools,
    now: () => now,
    log: silentLog,
  };
  return {
    store,
    dumpStore,
    tools,
    deps,
    setNow(d: Date) {
      now = d;
    },
  };
}

describe('inv-82: the dump', () => {
  it('stores one age file under the time-stamped name, then keeps its name and snapshot counts', async () => {
    const e = env();
    expect(await runDump(e.deps)).toEqual({ status: 'done', name: dumpName(T0), tables: 2 });
    expect(e.dumpStore.received).toHaveLength(1);
    expect(e.dumpStore.received[0]?.subarray(0, 22).toString('latin1')).toBe('age-encryption.org/v1\n');
    expect(e.store.state).toMatchObject({ lastDumpAt: T0, lastDumpName: dumpName(T0), lastDumpCounts: COUNTS });
    expect(e.tools.released).toBe(1);
    // Security review 4: the ciphertext's digest as it left, for the restore check.
    const stored = e.store.events('dump.stored')[0]?.data;
    expect(stored).toEqual({
      name: dumpName(T0),
      sha256: createHash('sha256').update(e.tools.dumpBytes).digest('hex'),
      bytes: e.tools.dumpBytes.length,
    });
  });

  it('clear text never leaves: the store refuses it before a byte is kept, and nothing is recorded', async () => {
    const e = env();
    e.tools.dumpBytes = clearSqlDump('CANARY-ROW-7731');
    expect(await runDump(e.deps)).toEqual({ status: 'failed', reason: 'store-refused' });
    expect(e.dumpStore.received).toEqual([]);
    expect(e.store.state.lastDumpAt).toBeNull();
    expect(e.tools.released).toBe(1);
  });

  it('a dump or encryption that fails mid-stream stores nothing and says which', async () => {
    for (const fail of ['dump', 'encrypt'] as const) {
      const e = env();
      e.tools.dumpFails = fail;
      expect(await runDump(e.deps)).toEqual({ status: 'failed', reason: fail });
      expect(e.dumpStore.objects.size).toBe(0);
      expect(e.store.state.lastDumpName).toBeNull();
    }
  });

  it('no dump config, a snapshot failure, storage down or denied: failed, with a code', async () => {
    expect(await runDump(env({ dump: false }).deps)).toEqual({ status: 'failed', reason: 'no-dump-config' });
    const s = env();
    s.tools.snapshotFails = true;
    expect(await runDump(s.deps)).toEqual({ status: 'failed', reason: 'snapshot' });
    for (const down of ['unavailable', 'denied'] as const) {
      const e = env();
      e.dumpStore.down = down;
      expect(await runDump(e.deps)).toEqual({ status: 'failed', reason: `store-${down}` });
    }
  });

  it('--if-older-hours skips while the last dump is younger', async () => {
    const e = env();
    await runDump(e.deps);
    e.setNow(new Date(T0.getTime() + 5 * 3_600_000));
    expect(await runDump(e.deps, { ifOlderHours: 20 })).toEqual({ status: 'skipped', ageHours: 5 });
    e.setNow(new Date(T0.getTime() + 21 * 3_600_000));
    expect(await runDump(e.deps, { ifOlderHours: 20 })).toMatchObject({ status: 'done' });
  });

  it('nightly: due once the slot has passed with no dump since; a failure retries after an hour', async () => {
    expect(dumpDue('02:30', null, T0)).toBe(true);
    expect(dumpDue('02:30', new Date('2026-12-01T02:29:00Z'), T0)).toBe(true);
    expect(dumpDue('02:30', T0, new Date('2026-12-01T23:00:00Z'))).toBe(false);
    expect(dumpDue('02:30', T0, new Date('2026-12-02T02:29:00Z'))).toBe(false);
    expect(dumpDue('02:30', T0, new Date('2026-12-02T02:30:00Z'))).toBe(true);
    expect(dumpDue('bad', null, T0)).toBe(false);

    const e = env();
    const sched = createDumpScheduler(e.deps);
    e.dumpStore.down = 'unavailable';
    expect(await sched.tick()).toEqual({ status: 'failed', reason: 'store-unavailable' });
    e.dumpStore.down = null;
    e.setNow(new Date(T0.getTime() + 30 * 60_000));
    expect(await sched.tick()).toBeNull();
    e.setNow(new Date(T0.getTime() + 61 * 60_000));
    expect(await sched.tick()).toMatchObject({ status: 'done' });
    expect(await sched.tick()).toBeNull();
  });
});

describe('inv-82: the restore check', () => {
  async function dumped() {
    const e = env();
    await runDump(e.deps);
    return e;
  }
  const rows = (e: ReturnType<typeof env>) => e.store.events('install.restore_checked').map((r) => r.data);

  it('passes on equal counts: one ok row, restore_checked_at set, scratch dropped, identity zeroed', async () => {
    const e = await dumped();
    const file = Buffer.from(`# created: 2026-12-01\n# public key: ${RECIPIENT}\n${IDENTITY}\n`);
    const r = await runRestoreCheck(e.deps, file);
    expect(r).toEqual({ ok: true, dump: dumpName(T0), tables: 2, mismatched: 0, failure: null });
    expect(rows(e)).toEqual([r]);
    expect(e.store.events('install.restore_checked')[0]?.decision).toBe('ok');
    expect(e.store.state.restoreCheckedAt).toEqual(T0);
    expect(e.tools.identitySeen).toBe(`${IDENTITY}\n`);
    expect(e.tools.dropped).toBe(1);
    expect(file.every((b) => b === 0)).toBe(true);
    // Nothing of the identity in any row.
    expect(JSON.stringify(e.store.log)).not.toContain('AGE-SECRET-KEY');
  });

  it('every failure is one failed row with its code; the gate stays closed', async () => {
    const cases: [string, (e: Awaited<ReturnType<typeof dumped>>) => void, Buffer, string][] = [
      ['identity', () => undefined, Buffer.from('not a key\n'), 'identity'],
      ['identity (empty)', () => undefined, Buffer.alloc(0), 'identity'],
      ['decrypt', (e) => (e.tools.restored = new DbToolError('decrypt')), Buffer.from(IDENTITY), 'decrypt'],
      ['restore', (e) => (e.tools.restored = new DbToolError('restore')), Buffer.from(IDENTITY), 'restore'],
      [
        'counts',
        (e) => (e.tools.restored = { 'public.runs': 3, 'public.run_log': 9 }),
        Buffer.from(IDENTITY),
        'counts',
      ],
      ['store down', (e) => (e.dumpStore.down = 'unavailable'), Buffer.from(IDENTITY), 'store-unavailable'],
      ['store denied', (e) => (e.dumpStore.down = 'denied'), Buffer.from(IDENTITY), 'store-denied'],
    ];
    for (const [label, arrange, identity, failure] of cases) {
      const e = await dumped();
      arrange(e);
      const r = await runRestoreCheck(e.deps, identity);
      expect(r.failure, label).toBe(failure);
      expect(RestoreCheckedDataSchema.safeParse(r).success, label).toBe(true);
      expect(rows(e), label).toEqual([r]);
      expect(e.store.events('install.restore_checked')[0]?.decision, label).toBe('failed');
      expect(e.store.state.restoreCheckedAt, label).toBeNull();
      expect(installGate('development', e.store.state.restoreCheckedAt ?? null), label).toBe('install-incomplete');
    }
  });

  it('a mismatch reports how many tables differ, never which', async () => {
    const e = await dumped();
    e.tools.restored = { 'public.runs': 2, 'public.run_log': 9, 'public.extra': 0 };
    const r = await runRestoreCheck(e.deps, Buffer.from(IDENTITY));
    expect(r).toEqual({ ok: false, dump: dumpName(T0), tables: 3, mismatched: 3, failure: 'counts' });
    expect(JSON.stringify(e.store.log)).not.toContain('run_log');
  });

  it('no dump stored: refused', async () => {
    const none = env();
    expect(await runRestoreCheck(none.deps, Buffer.from(IDENTITY))).toMatchObject({ failure: 'no-dump', dump: null });
  });

  it('security review 4: a later dump planted under the prefix is never restored; only the recorded one is', async () => {
    const e = await dumped();
    e.setNow(new Date(T0.getTime() + 86_400_000));
    const planted = dumpName(new Date(T0.getTime() + 3_600_000 * 23));
    await e.dumpStore.put(planted, Readable.from([ageFile()]));
    const r = await runRestoreCheck(e.deps, Buffer.from(IDENTITY));
    expect(r).toMatchObject({ ok: true, dump: dumpName(T0) });
    expect(JSON.stringify(e.store.log)).not.toContain(planted);
  });

  it('security review 4: a replaced ciphertext or a missing digest record restores nothing (digest)', async () => {
    const swapped = await dumped();
    const name = dumpName(T0);
    const kept = swapped.dumpStore.objects.get(name);
    if (!kept) throw new Error('no dump');
    // Same size, other bytes: a planted dump under the recorded name.
    const other = Buffer.from(kept.data);
    other[other.length - 1] = (other[other.length - 1] ?? 0) ^ 0xff;
    swapped.dumpStore.objects.set(name, { ...kept, data: other });
    let restores = 0;
    const restore = swapped.tools.restoreScratch.bind(swapped.tools);
    swapped.tools.restoreScratch = async (enc, id) => {
      restores += 1;
      return restore(enc, id);
    };
    expect(await runRestoreCheck(swapped.deps, Buffer.from(IDENTITY))).toMatchObject({ failure: 'digest', dump: name });
    expect(restores).toBe(0);

    const unrecorded = await dumped();
    unrecorded.store.log = unrecorded.store.log.filter((r) => r.event !== 'dump.stored');
    expect(await runRestoreCheck(unrecorded.deps, Buffer.from(IDENTITY))).toMatchObject({ failure: 'digest' });
    expect(unrecorded.store.state.restoreCheckedAt).toBeNull();
  });

  it('identityLines: X25519 identities and comments only; anything else or too large is refused', () => {
    expect(identityLines(Buffer.from(`${IDENTITY}\r\n`))?.toString()).toBe(`${IDENTITY}\n`);
    expect(identityLines(Buffer.from(`# c\n\n${IDENTITY}\n${IDENTITY}\n`))?.toString()).toBe(
      `${IDENTITY}\n${IDENTITY}\n`,
    );
    expect(identityLines(Buffer.from('# only a comment\n'))).toBeNull();
    expect(identityLines(Buffer.from(`${IDENTITY}\nAGE-PLUGIN-YUBIKEY-1ABC\n`))).toBeNull();
    expect(identityLines(Buffer.from(RECIPIENT))).toBeNull();
    expect(identityLines(Buffer.alloc(70_000, 0x41))).toBeNull();
  });
});

describe('patch.stale (OP-2)', () => {
  it('counts from the offer; due at 14 days when the offered release is not running', () => {
    const at = new Date('2026-11-01T00:00:00Z');
    const offered = { release: '0.8.1', at };
    const run = (release: string | null, digest: string | null = null) => ({ release, digest });
    expect(patchStaleOf(run('0.8.1'), offered, new Date('2026-12-01T00:00:00Z'))).toBeNull();
    expect(patchStaleOf(run('0.8.0'), offered, new Date('2026-11-14T23:00:00Z'))).toBeNull();
    expect(patchStaleOf(run('0.8.0'), offered, new Date('2026-11-15T00:00:00Z'))).toEqual({
      component: 'image',
      ageDays: 14,
    });
    expect(patchStaleOf(run(null), offered, new Date('2026-11-20T00:00:00Z'))).toMatchObject({ ageDays: 19 });
    expect(patchStaleOf(run('0.8.0'), { release: null, at: null }, new Date())).toBeNull();
  });

  it("decision 63: an offered image digest is matched against the running image's digest", () => {
    const at = new Date('2026-11-01T00:00:00Z');
    const offered = { release: DIGEST_A, at };
    const late = new Date('2026-11-20T00:00:00Z');
    expect(patchStaleOf({ release: '0.8.1', digest: DIGEST_A }, offered, late)).toBeNull();
    expect(patchStaleOf({ release: '0.8.1', digest: DIGEST_B }, offered, late)).toMatchObject({ ageDays: 19 });
    // An unknown running digest is not running it (fail closed); a release name never stands for a digest.
    expect(patchStaleOf({ release: DIGEST_A, digest: null }, offered, late)).toMatchObject({ ageDays: 19 });
  });
});

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

describe('decision 63: the offer is the update bot pull request, read through the forge', () => {
  const bot = 4900;
  const file = (d: string) => `# factory-release.yaml\nimage: ghcr.io/our-org/factory:stable@${d}\n`;

  async function forgeWithRepo() {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'factory-release.yaml': file(DIGEST_A), 'README.md': 'x\n' });
    return { forge, repo };
  }

  it('the newest open pull request that moves only factory-release.yaml offers its pinned digest', async () => {
    const { forge, repo } = await forgeWithRepo();
    try {
      expect(await readOfferedImage(forge, repo)).toBeNull();
      // A person's pull request that also changes other files is no offer; a draft neither.
      await forge.pushAs(repo, 'feature', {
        authorId: 7,
        files: { 'factory-release.yaml': file(DIGEST_B), 'a.ts': '1' },
      });
      await forge.openPrAs(repo, { branch: 'feature', title: 'x', authorId: 7 });
      await forge.pushAs(repo, 'renovate/draft', { authorId: bot, files: { 'factory-release.yaml': file(DIGEST_B) } });
      const draft = await forge.openPrAs(repo, { branch: 'renovate/draft', title: 'x', authorId: bot, draft: true });
      expect(await readOfferedImage(forge, repo)).toBeNull();
      // Off the one shape (a tag other than `stable`): no offer.
      await forge.pushAs(repo, 'renovate/odd', {
        authorId: bot,
        files: { 'factory-release.yaml': 'image: ghcr.io/our-org/factory:latest@sha256:00\n' },
      });
      await forge.openPrAs(repo, { branch: 'renovate/odd', title: 'x', authorId: bot });
      expect(await readOfferedImage(forge, repo)).toBeNull();
      forge.setDraft(repo, draft.number, false);
      expect(await readOfferedImage(forge, repo)).toBe(DIGEST_B);
      expect(offeredDigestOf(file(DIGEST_A))).toBe(DIGEST_A);
    } finally {
      await forge.cleanup();
    }
  });

  it('the ops tick records a new offer once, with the day it was first seen; patch.stale fires 14 days on', async () => {
    let now = new Date('2026-11-01T10:00:00Z');
    const store = new FakeOpsStore(() => now);
    let offer: string | null = DIGEST_B;
    const ops = createOps({
      deploy: undefined,
      postgresUrl: 'postgresql:///unused',
      store: store as never,
      dumpStore: {} as never,
      now: () => now,
      log: { info() {}, warn() {}, error() {} },
      access: false,
      tools: {} as never,
      env: { ASF_RELEASE: '0.8.1', ASF_SERVICE_IMAGE: `registry/asf/service@${DIGEST_A}` },
      offer: async () => offer,
    });
    await ops.tick();
    expect(store.state.lastOfferedRelease).toBe(DIGEST_B);
    expect(store.state.offeredAt?.toISOString()).toBe('2026-11-01T10:00:00.000Z');
    // Seen again later: the day stays the first one.
    now = new Date('2026-11-16T10:00:00Z');
    await ops.tick();
    expect(store.state.offeredAt?.toISOString()).toBe('2026-11-01T10:00:00.000Z');
    expect(store.log.filter((r) => r.event === 'patch.stale')).toHaveLength(1);
    // The pull request merged (none open): nothing new is recorded, the last offer stands.
    offer = null;
    now = new Date('2026-11-17T12:00:00Z');
    await ops.tick();
    expect(store.state.lastOfferedRelease).toBe(DIGEST_B);
  });
});
