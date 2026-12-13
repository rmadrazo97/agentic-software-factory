// WP-1 acceptance: two workers never claim one row (plan §8 "FOR UPDATE SKIP LOCKED", §14).
import type { Run, Store } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serviceClientConfig } from './connection.js';
import { baseUrl, freshDatabase, queuedRun, type TestDb } from './testing/db.js';

describe.skipIf(!baseUrl)('claimNextRun', () => {
  let db: TestDb;
  let stores: Store[] = [];

  beforeAll(async () => {
    db = await freshDatabase('claim');
    // Four stores = four worker processes, each with its own pool.
    stores = await Promise.all([db.store(), db.store(), db.store(), db.store()]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  const lease = 60_000;

  async function drainQueue(): Promise<void> {
    // Leaves no claimable run behind for the next case: claim everything, then cancel it.
    const s = stores[0] as Store;
    for (const r of await s.listRuns({ states: ['queued'] })) {
      await s.moveRun(r.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
    }
  }

  it('hands each queued run to exactly one of many concurrent workers', async () => {
    const s = stores[0] as Store;
    const seeded: Run[] = [];
    for (let i = 0; i < 24; i++) seeded.push((await queuedRun(s)).run);

    const claims = new Map<string, string[]>();
    const worker = async (store: Store, workerId: string): Promise<void> => {
      for (;;) {
        const run = await store.claimNextRun({ workerId, now: new Date(), leaseMs: lease });
        if (!run) return;
        claims.set(run.id, [...(claims.get(run.id) ?? []), workerId]);
        expect(run.claimedBy).toBe(workerId);
      }
    };
    // Two workers per store, eight in all, racing on the same rows.
    await Promise.all(stores.flatMap((store, i) => [worker(store, `w${i}a`), worker(store, `w${i}b`)]));

    expect([...claims.keys()].sort()).toEqual(seeded.map((r) => r.id).sort());
    for (const holders of claims.values()) expect(holders).toHaveLength(1);
    const logged = (await s.listLog({})).filter((e) => e.event === 'run.claimed');
    expect(logged).toHaveLength(seeded.length);
    await drainQueue();
  }, 60_000);

  it('gives one run to one claimer when ten race for it', async () => {
    const s = stores[0] as Store;
    const { run } = await queuedRun(s);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (stores[i % stores.length] as Store).claimNextRun({ workerId: `r${i}`, now: new Date(), leaseMs: lease }),
      ),
    );
    const won = results.filter((r): r is Run => r !== null);
    expect(won).toHaveLength(1);
    expect(won[0]?.id).toBe(run.id);
    expect((await s.getRun(run.id))?.claimedBy).toBe(won[0]?.claimedBy);
    await drainQueue();
  });

  it('claims the oldest first and leaves the run queued', async () => {
    const s = stores[0] as Store;
    const first = await queuedRun(s);
    const second = await queuedRun(s);
    const a = await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease });
    const b = await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease });
    expect([a?.id, b?.id]).toEqual([first.run.id, second.run.id]);
    expect(a?.state).toBe('queued');
    expect(a?.expiresAt?.getTime()).toBe((a?.claimedAt?.getTime() ?? 0) + lease);
    expect(await s.claimNextRun({ workerId: 'w2', now: new Date(), leaseMs: lease })).toBeNull();
    await drainQueue();
  });

  it('skips a row another transaction holds locked', async () => {
    const s = stores[0] as Store;
    const locked = await queuedRun(s);
    const free = await queuedRun(s);
    const client = new pg.Client(serviceClientConfig(db.url));
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM runs WHERE id = $1 FOR UPDATE', [locked.run.id]);
      const got = await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease });
      expect(got?.id).toBe(free.run.id);
      expect(await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease })).toBeNull();
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
    expect((await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease }))?.id).toBe(locked.run.id);
    await drainQueue();
  });

  it('lets another worker take a run only after its lease expires', async () => {
    const s = stores[0] as Store;
    const { run } = await queuedRun(s);
    const t0 = new Date();
    expect((await s.claimNextRun({ workerId: 'w1', now: t0, leaseMs: 1000 }))?.id).toBe(run.id);
    expect(await s.claimNextRun({ workerId: 'w2', now: new Date(t0.getTime() + 999), leaseMs: 1000 })).toBeNull();
    const later = await s.claimNextRun({ workerId: 'w2', now: new Date(t0.getTime() + 1000), leaseMs: 1000 });
    expect(later?.id).toBe(run.id);
    expect(later?.claimedBy).toBe('w2');
    await drainQueue();
  });

  it('releases a claim only for the worker that holds it', async () => {
    const s = stores[0] as Store;
    const { run } = await queuedRun(s);
    await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease });
    await s.releaseClaim(run.id, 'w2');
    expect((await s.getRun(run.id))?.claimedBy).toBe('w1');
    await s.releaseClaim(run.id, 'w1');
    const released = await s.getRun(run.id);
    expect([released?.claimedBy, released?.claimedAt, released?.expiresAt]).toEqual([null, null, null]);
    expect((await s.claimNextRun({ workerId: 'w2', now: new Date(), leaseMs: lease }))?.id).toBe(run.id);
    await drainQueue();
  });

  it('a release with a hold keeps the run from every worker until then; releaseClaims clears it', async () => {
    const s = stores[0] as Store;
    const { run } = await queuedRun(s);
    const t0 = new Date();
    const until = new Date(t0.getTime() + 30_000);
    const at = (ms: number) => new Date(t0.getTime() + ms);
    await s.claimNextRun({ workerId: 'w1', now: t0, leaseMs: lease });
    await s.releaseClaim(run.id, 'w2', at(1));
    expect((await s.getRun(run.id))?.expiresAt).toEqual(at(lease));
    await s.releaseClaim(run.id, 'w1', until);
    expect(await s.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: 'w1', expiresAt: until });
    for (const workerId of ['w1', 'w2']) {
      expect(await s.claimNextRun({ workerId, now: at(29_999), leaseMs: lease }), workerId).toBeNull();
    }
    expect((await s.claimNextRun({ workerId: 'w1', now: until, leaseMs: lease }))?.id).toBe(run.id);

    await s.releaseClaim(run.id, 'w1', at(60_000));
    expect(await s.releaseClaims('w1')).toBe(1);
    expect((await s.claimNextRun({ workerId: 'w1', now: at(30_001), leaseMs: lease }))?.id).toBe(run.id);
    await drainQueue();
  });

  it('never claims a run that is not queued', async () => {
    const s = stores[0] as Store;
    const { run } = await queuedRun(s);
    await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: 1 });
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    // The lease is long gone, but the run is running: nothing to claim.
    expect(await s.claimNextRun({ workerId: 'w2', now: new Date(Date.now() + 60_000), leaseMs: lease })).toBeNull();
  });

  it('refuses a worker id that is not a code', async () => {
    const s = stores[0] as Store;
    await expect(s.claimNextRun({ workerId: 'worker one', now: new Date(), leaseMs: lease })).rejects.toMatchObject({
      name: 'StoreInputError',
      code: 'worker-id',
    });
  });
});
