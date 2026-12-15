// plan-ofs WP7a (§7.4): the effective pause of an OFS install (the flag OR the applied code), the
// reconcile write, and `pause_pr` (migrations/20261215070000000_emergency_pause.sql). A legacy row
// (format NULL) reads and behaves exactly as before: `paused` is the flag alone and no `operations`
// field appears. New code on a store that has not run the migration (or `ofs_format`) reads as legacy.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Store, StoreConflictError } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, queuedRun, type TestDb, withAdmin } from './testing/db.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261215070000000_emergency_pause.sql';
const REPO = { owner: 'octo', name: 'factory-control' };

async function conflict(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a StoreConflictError');
}

describe('plan-ofs WP7a: the emergency_pause migration file', () => {
  it('is forward only and only adds one nullable column (no default, no row rewritten, paused untouched)', () => {
    const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    const sql = text.replace(/--[^\n]*/g, '').trim();
    expect(sql).not.toMatch(/\b(UPDATE|INSERT|DELETE|DROP|DEFAULT|NOT NULL)\b/i);
    expect(sql).not.toMatch(/\bpaused\b/);
    expect(sql.match(/ALTER TABLE factory_state ADD COLUMN (\w+)/g)).toEqual([
      'ALTER TABLE factory_state ADD COLUMN pause_pr',
    ]);
  });
});

describe.skipIf(!baseUrl)('plan-ofs WP7a: the effective pause and the reconcile write', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('emergency_pause');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  const startMove = { from: 'queued', to: 'running', actor: 'service', unlessPaused: true } as const;
  const applyOfs = (operations: Record<string, unknown> | undefined, commit: string) =>
    s.setAppliedOfs({
      controlRepo: REPO,
      commit,
      modelMap: {},
      appliedSettings: operations === undefined ? {} : { operations },
      actor: 'service',
    });

  it('legacy: the state has no operations field; paused is the flag; reconcile writes nothing', async () => {
    expect(await s.getFactoryState()).not.toHaveProperty('operations');
    await s.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    const st = await s.getFactoryState();
    expect(st).toMatchObject({ paused: true, pauseReason: 'owner' });
    expect(st).not.toHaveProperty('operations');
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(false);
    expect((await s.getFactoryState()).paused).toBe(true);
    await s.setPaused({ paused: false, reason: null, killLive: false, actor: 'service' });
    expect(await s.getPausePrs?.()).toBeNull();
  });

  it('an OFS install with no operations block is not paused', async () => {
    await applyOfs(undefined, 'a'.repeat(40));
    expect(await s.getFactoryState()).toMatchObject({
      paused: false,
      pauseReason: null,
      operations: { emergency: false, codePaused: false, codePausedApps: [] },
    });
  });

  it('code paused, no flag: effective paused (reason `code`), and the guarded start move is refused', async () => {
    const { run } = await queuedRun(s);
    await applyOfs({ paused: true, pauseReason: 'maintenance window', pausedApps: ['shop'] }, 'b'.repeat(40));
    expect(await s.getFactoryState()).toMatchObject({
      paused: true,
      pauseReason: 'code',
      operations: { emergency: false, codePaused: true, codePausedApps: ['shop'] },
    });
    expect((await conflict(s.moveRun(run.id, { ...startMove, item: { from: 'queued', to: 'running' } }))).code).toBe(
      'state',
    );
    // The code no longer says paused: the move goes through.
    await applyOfs({ paused: false }, 'c'.repeat(40));
    expect((await s.getFactoryState()).paused).toBe(false);
    expect(await s.moveRun(run.id, { ...startMove, item: { from: 'queued', to: 'running' } })).toMatchObject({
      state: 'running',
    });
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('flag only: paused with the flag reason; reconcile refuses while the code does not say paused', async () => {
    await s.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    expect(await s.getFactoryState()).toMatchObject({
      paused: true,
      pauseReason: 'owner',
      operations: { emergency: true, codePaused: false },
    });
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(false);
    expect((await s.getFactoryState()).operations?.emergency).toBe(true);
  });

  it('reconcile: the code says paused, so the flag drops; no run-log row, never factory.resumed {} (no app block lifts)', async () => {
    const events = ['factory.resumed', 'factory.paused'] as const;
    const read = () =>
      s.digestRows({ from: new Date(0), to: new Date(Date.now() + 60_000), events: [...events], limit: 100 });
    const before = (await read()).length;
    await applyOfs({ paused: true }, 'd'.repeat(40));
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(true);
    const st = await s.getFactoryState();
    expect(st).toMatchObject({ paused: true, pauseReason: 'code', operations: { emergency: false, codePaused: true } });
    // Nothing left to drop.
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(false);
    const rows = (await read()).slice(before);
    expect(rows).toEqual([]);
  });

  it('reconcile of an app: only while the code lists the app', async () => {
    await applyOfs({ pausedApps: ['shop'] }, 'e'.repeat(40));
    expect(await s.reconcilePause?.({ scope: 'app', app: 'blog' }, 'service')).toBe(false);
    expect(await s.reconcilePause?.({ scope: 'app', app: 'shop' }, 'service')).toBe(true);
    const rows = await s.digestRows({
      from: new Date(0),
      to: new Date(Date.now() + 60_000),
      events: ['factory.resumed'],
      limit: 100,
    });
    expect(rows.at(-1)).toMatchObject({ data: { app: 'shop' }, actor: 'service' });
  });

  it('review of #208: reconcile refuses while pause_pr holds a resume for the scope or the factory', async () => {
    await applyOfs({ paused: true, pausedApps: ['shop'] }, 'f'.repeat(40));
    await s.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    await s.updatePausePrs?.(() => ({ factory: { resume: { pending: true } } }));
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(false);
    expect(await s.reconcilePause?.({ scope: 'app', app: 'shop' }, 'service')).toBe(false);
    expect((await s.getFactoryState()).operations?.emergency).toBe(true);
    await s.updatePausePrs?.(() => ({ apps: { shop: { resume: { number: 4, branch: 'b', state: 'merged' } } } }));
    expect(await s.reconcilePause?.({ scope: 'app', app: 'shop' }, 'service')).toBe(false);
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(true);
    await s.updatePausePrs?.(() => ({ factory: { stop: { number: 5, branch: 'b', state: 'open' } } }));
    expect(await s.reconcilePause?.({ scope: 'app', app: 'shop' }, 'service')).toBe(true);
    await s.updatePausePrs?.(() => null);
  });

  it('pause_pr: read and rewritten under the row lock; refuses a non-object', async () => {
    expect(await s.getPausePrs?.()).toBeNull();
    await s.updatePausePrs?.((cur) => ({ ...(cur as object | null), factory: { stop: { number: 7 } } }));
    await s.updatePausePrs?.((cur) => ({ ...(cur as object), apps: { shop: { resume: { pending: true } } } }));
    expect(await s.getPausePrs?.()).toEqual({
      factory: { stop: { number: 7 } },
      apps: { shop: { resume: { pending: true } } },
    });
    await expect(s.updatePausePrs?.(() => [] as unknown as Record<string, unknown>)).rejects.toThrow();
    await s.updatePausePrs?.(() => null);
    expect(await s.getPausePrs?.()).toBeNull();
  });
});

describe.skipIf(!baseUrl)('plan-ofs WP7a: new code on a store without emergency_pause or ofs_format', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('emergency_pause_old');
    await withAdmin(db.url, (c) =>
      c.query('ALTER TABLE factory_state DROP COLUMN pause_pr, DROP COLUMN format, DROP COLUMN applied_settings'),
    );
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('reads as legacy: the flag alone, the guarded move as before, nothing reconciles, pause_pr null', async () => {
    const { run } = await queuedRun(s);
    await s.setApplied({ controlRepo: REPO, commit: 'a'.repeat(40), modelMap: {}, actor: 'service' });
    expect(await s.getFactoryState()).not.toHaveProperty('operations');
    await s.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    expect((await conflict(s.moveRun(run.id, { ...startMove(), item: { from: 'queued', to: 'running' } }))).code).toBe(
      'state',
    );
    expect(await s.reconcilePause?.({ scope: 'factory' }, 'service')).toBe(false);
    expect((await s.getFactoryState()).paused).toBe(true);
    await s.setPaused({ paused: false, reason: null, killLive: false, actor: 'service' });
    expect(await s.moveRun(run.id, { ...startMove(), item: { from: 'queued', to: 'running' } })).toMatchObject({
      state: 'running',
    });
    expect(await s.getPausePrs?.()).toBeNull();
    await expect(s.updatePausePrs?.(() => ({}))).rejects.toThrow();
  });
});

function startMove() {
  return { from: 'queued', to: 'running', actor: 'service', unlessPaused: true } as const;
}
