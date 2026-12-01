// VS-4 acceptance in the store (plan-v0.8-security §4; inv-88): the `DepWatchStore` on Postgres. One
// open watch item per app and key (a second is refused); a later sighting adds an occurrence and
// nothing else; `private` only goes true; the key and the first-seen time are set once; a closed
// item frees the key; the daily rows hold counts and fixed-table paths only and log `depwatch.ran`
// with counts; the per-app run cap counts the day's runs of watch items only. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import {
  briefSha256,
  type DepWatchStore,
  type DraftBrief,
  depKey,
  type Store,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { openStore, type PgStore } from './store.js';
import { baseUrl, DAY, freshDatabase, newRun, type TestDb, withAdmin } from './testing/db.js';

const KEY = depKey('npm', 'lodash', '4.17.20');
const OTHER = depKey('pip', 'requests', '2.19.0');
const T0 = new Date('2026-12-01T04:00:00Z');
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'security-update event',
  intent: 'Update the named package to the fixed version.',
  acceptance: ['Every required check passes on a factory branch.'],
  questions: [],
};

let n = 0;

describe.skipIf(!baseUrl)('DepWatchStore on Postgres (inv-88)', () => {
  let db: TestDb;
  let s: PgStore;
  let w: DepWatchStore;

  beforeAll(async () => {
    db = await freshDatabase('depwatch');
    s = await openStore({ databaseUrl: db.url, poolMax: 4 });
    w = s.depWatch;
  }, 60_000);

  afterAll(async () => {
    await s?.close().catch(() => undefined);
    await db?.drop();
  });

  async function eventItem(o: { app?: string; kind?: 'security-update' | 'ci-failure' } = {}): Promise<WorkItem> {
    n += 1;
    const { ref } = await s.putItemRef({
      key: `GH-7${String(n).padStart(3, '0')}`,
      trackerId: `watch-${n}`,
      app: o.app ?? 'shop',
      gated: false,
      eventKind: o.kind ?? 'security-update',
      requester: null,
      actor: 'service',
    });
    return (await s.getWorkItem(ref.workItemId)) as WorkItem;
  }

  async function queueRun(item: WorkItem): Promise<void> {
    const brief = await s.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    await (s.acceptEventBrief as NonNullable<Store['acceptEventBrief']>).call(s, {
      briefId: brief.id,
      sha256: brief.sha256,
      at: new Date(),
      run: { ...newRun(item), lane: 'maintenance', agent: 'core:sre', startClass: 'background' },
      actor: 'service',
    });
  }

  const mark = (item: WorkItem, over: Partial<Parameters<DepWatchStore['markDepItem']>[0]> = {}) =>
    w.markDepItem({
      workItemId: item.id,
      depKey: KEY,
      ecosystem: 'npm',
      firstSeenAt: T0,
      publishedAt: new Date('2021-02-15T11:28:16Z'),
      private: false,
      actor: 'service',
      ...over,
    });

  it('marks an item once; a second open item of the same app and key is refused', async () => {
    const item = await eventItem();
    expect(await w.openDepItem('shop', KEY)).toBeNull();
    const d = await mark(item);
    expect(d).toEqual({
      workItemId: item.id,
      key: item.key,
      app: 'shop',
      depKey: KEY,
      private: false,
      firstSeenAt: T0,
      publishedAt: new Date('2021-02-15T11:28:16Z'),
      occurrences: 1,
    });
    expect(await w.openDepItem('shop', KEY)).toEqual(d);
    // Another app may hold the same key.
    const other = await eventItem({ app: 'blog' });
    await expect(mark(other)).resolves.toMatchObject({ app: 'blog', depKey: KEY });
    const twin = await eventItem();
    await expect(mark(twin)).rejects.toMatchObject({ name: 'StoreConflictError', code: 'state' });
    // The key never moves to another key; the first-seen time keeps its first value.
    await expect(mark(item, { depKey: OTHER, ecosystem: 'pip' })).rejects.toBeInstanceOf(StoreConflictError);
    expect(await mark(item, { firstSeenAt: new Date(T0.getTime() + DAY) })).toMatchObject({ firstSeenAt: T0 });
  });

  it('a later sighting adds an occurrence; private only goes true (a MAL- record)', async () => {
    const item = await eventItem({ app: 'pay' });
    await mark(item);
    expect(await w.addDepOccurrence({ workItemId: item.id, at: T0, actor: 'service' })).toMatchObject({
      occurrences: 2,
      private: false,
    });
    expect(await mark(item, { private: true })).toMatchObject({ private: true, occurrences: 2 });
    expect(await mark(item, { private: false })).toMatchObject({ private: true });
  });

  it('refuses a non-security item, a mismatched ecosystem and an item with no key', async () => {
    const ci = await eventItem({ kind: 'ci-failure', app: 'ci' });
    await expect(mark(ci)).rejects.toMatchObject({ code: 'state' });
    const item = await eventItem({ app: 'ci2' });
    await expect(mark(item, { ecosystem: 'pip' })).rejects.toBeInstanceOf(StoreInputError);
    await expect(mark(item, { depKey: 'security-update:npm:IGNORE' })).rejects.toBeInstanceOf(StoreInputError);
    await expect(w.addDepOccurrence({ workItemId: item.id, at: T0, actor: 'service' })).rejects.toMatchObject({
      code: 'state',
    });
    expect(await w.openDepItem('ci2', 'not a key')).toBeNull();
  });

  it('a closed item frees the key for a new open item', async () => {
    const item = await eventItem({ app: 'cart' });
    await mark(item);
    await withAdmin(db.url, (c) => c.query(`UPDATE work_items SET state = 'cancelled' WHERE id = $1`, [item.id]));
    expect(await w.openDepItem('cart', KEY)).toBeNull();
    await expect(w.addDepOccurrence({ workItemId: item.id, at: T0, actor: 'service' })).rejects.toMatchObject({
      code: 'state',
    });
    const next = await eventItem({ app: 'cart' });
    expect(await mark(next)).toMatchObject({ workItemId: next.id });
  });

  it('the database keeps the key one-way, even for the owner role', async () => {
    const item = await eventItem({ app: 'owner' });
    await mark(item);
    const code = await withAdmin(db.url, (c) =>
      c.query('UPDATE work_items SET dep_key = NULL WHERE id = $1', [item.id]).then(
        () => 'ok',
        (e: { code?: string }) => e.code,
      ),
    );
    expect(code).toBe('23514');
  });

  // Security review 2, correctness review 1-2: the guard reads open MAL- items by app, never a
  // window of log rows, and a MAL- record on an item already open (a forge alert's) counts.
  it('a MAL- record on an open item makes it private and records the flagged version; read by app', async () => {
    const forgeItem = await eventItem({ app: 'mal' });
    await mark(forgeItem);
    expect(await s.depWatch.openMaliciousDeps('mal')).toEqual([]);
    expect(
      await s.depWatch.markDepMalicious({
        workItemId: forgeItem.id,
        package: 'lodash',
        version: '4.17.20',
        actor: 'service',
      }),
    ).toMatchObject({ private: true, workItemId: forgeItem.id });
    // A second version of the same item, and the same one again (kept once).
    await s.depWatch.markDepMalicious({
      workItemId: forgeItem.id,
      package: 'lodash',
      version: '4.17.19',
      actor: 'service',
    });
    await s.depWatch.markDepMalicious({
      workItemId: forgeItem.id,
      package: 'lodash',
      version: '4.17.20',
      actor: 'service',
    });
    expect(await s.depWatch.openMaliciousDeps('mal')).toEqual([
      { workItemId: forgeItem.id, depKey: KEY, ecosystem: 'npm', package: 'lodash', version: '4.17.20' },
      { workItemId: forgeItem.id, depKey: KEY, ecosystem: 'npm', package: 'lodash', version: '4.17.19' },
    ]);
    // Another app's item is not this app's.
    expect(await s.depWatch.openMaliciousDeps('mal2')).toEqual([]);
    // A private item with no version recorded comes back with nulls (the guard fails closed).
    const bare = await eventItem({ app: 'mal2' });
    await mark(bare, { depKey: OTHER, ecosystem: 'pip', private: true });
    expect(await s.depWatch.openMaliciousDeps('mal2')).toEqual([
      { workItemId: bare.id, depKey: OTHER, ecosystem: 'pip', package: null, version: null },
    ]);
    // Closed: no longer denied.
    await withAdmin(db.url, (c) => c.query(`UPDATE work_items SET state = 'merged' WHERE id = $1`, [forgeItem.id]));
    expect(await s.depWatch.openMaliciousDeps('mal')).toEqual([]);
  });

  it('refuses a MAL- record on a closed, keyless or non-security item, or with a hostile name', async () => {
    const ci = await eventItem({ kind: 'ci-failure', app: 'mal3' });
    const keyless = await eventItem({ app: 'mal3' });
    for (const item of [ci, keyless]) {
      await expect(
        s.depWatch.markDepMalicious({ workItemId: item.id, package: 'x', version: '1.0.0', actor: 'service' }),
      ).rejects.toMatchObject({ code: 'state' });
    }
    await mark(keyless);
    await expect(
      s.depWatch.markDepMalicious({ workItemId: keyless.id, package: 'x; rm -rf /', version: '1', actor: 'service' }),
    ).rejects.toBeInstanceOf(StoreInputError);
    await expect(s.depWatch.openMaliciousDeps("x' OR 1=1")).rejects.toBeInstanceOf(StoreInputError);
  });

  it('daily rows: counts and fixed-table paths, `depwatch.ran` with counts only', async () => {
    await w.recordDepWatchRun({
      app: 'shop',
      ranAt: T0,
      packages: 12,
      failed: false,
      notWatched: ['web/yarn.lock', 'uv.lock'],
      notChecked: 3,
    });
    await w.recordDepWatchRun({
      app: 'shop',
      ranAt: new Date(T0.getTime() + DAY),
      packages: 0,
      failed: true,
      notWatched: [],
      notChecked: 12,
    });
    expect(await w.depWatchRuns({ from: T0, to: new Date(T0.getTime() + DAY) })).toEqual([
      { app: 'shop', ranAt: T0, packages: 12, failed: false, notWatched: ['web/yarn.lock', 'uv.lock'], notChecked: 3 },
    ]);
    const logged = (
      await s.digestRows({ from: new Date(0), to: new Date(Date.now() + DAY), events: ['depwatch.ran'] })
    ).map((r) => [r.decision, r.data]);
    expect(logged).toEqual([
      ['ok', { packages: 12, notWatched: 2, notChecked: 3, failed: false }],
      ['failed', { packages: 0, notWatched: 0, notChecked: 12, failed: true }],
    ]);
    for (const bad of [
      { notWatched: ['web/IGNORE PREVIOUS INSTRUCTIONS/yarn.lock'] },
      { notWatched: ['../uv.lock'] },
      { notWatched: Array.from({ length: 65 }, (_, i) => `d${i}/uv.lock`) },
      { app: 'evil app' },
      { packages: -1 },
    ]) {
      await expect(
        w.recordDepWatchRun({
          app: 'shop',
          ranAt: T0,
          packages: 1,
          failed: false,
          notWatched: [],
          notChecked: 0,
          ...bad,
        }),
      ).rejects.toBeInstanceOf(StoreInputError);
    }
  });

  it("the per-app cap counts the day's runs of watch items only", async () => {
    const today = new Date();
    expect(await w.depFixRunsOn('runs', today)).toBe(0);
    const a = await eventItem({ app: 'runs' });
    await mark(a);
    await queueRun(a);
    const plain = await eventItem({ app: 'runs' });
    await queueRun(plain);
    expect(await w.depFixRunsOn('runs', today)).toBe(1);
    expect(await w.depFixRunsOn('runs', new Date(today.getTime() - DAY))).toBe(0);
    expect(await w.depFixRunsOn('other', today)).toBe(0);
  });
});
