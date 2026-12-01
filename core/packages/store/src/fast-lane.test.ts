// VS-3 acceptance (plan-v0.8-security §4, §5; inv-85, inv-86): the start class is written at every
// run insert, the fast lane is claimed first, and a run's cooldown exception is one version, set
// once, on an `sre` run of a `security-update` item only.
import {
  type Actor,
  briefSha256,
  type DraftBrief,
  type NewRun,
  type Run,
  type Store,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serviceClientConfig } from './connection.js';
import { PoolDb } from './db.js';
import { StoreInputError } from './errors.js';
import { cooldownVersionOf, setCooldownVersion } from './runs.js';
import { ACTOR, baseUrl, DAY, freshDatabase, newRun, queuedRun, type TestDb, withAdmin } from './testing/db.js';

const EVENT_BRIEF: DraftBrief = {
  route: 'direct',
  title: 'security-update event',
  intent: 'Update the named package to the fixed version.',
  acceptance: ['Every required check passes on a factory branch.'],
  questions: [],
};

let events = 0;

describe.skipIf(!baseUrl)('the security fast lane in the store (inv-85, inv-86)', () => {
  let db: TestDb;
  let s: Store;
  let pool: pg.Pool;
  let raw: PoolDb;

  beforeAll(async () => {
    db = await freshDatabase('fastlane');
    s = await db.store();
    pool = new pg.Pool({ ...serviceClientConfig(db.url), max: 2 });
    raw = new PoolDb(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await db?.drop();
  });

  const lease = 60_000;

  async function drain(): Promise<void> {
    for (const r of await s.listRuns({ states: ['queued'] })) {
      await s.moveRun(r.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
    }
  }

  /** A `security-update` event item, its service brief accepted and its run queued. */
  async function eventRun(
    startClass: NewRun['startClass'],
    o: { private?: boolean; app?: string } = {},
  ): Promise<{ item: WorkItem; run: Run }> {
    events += 1;
    const app = o.app ?? 'my-app';
    const { ref } = await s.putItemRef({
      key: `GH-9${String(events).padStart(3, '0')}`,
      trackerId: `alert-${events}`,
      app,
      gated: false,
      eventKind: 'security-update',
      requester: null,
      actor: 'service',
    });
    if (o.private) {
      await withAdmin(db.url, (c) => c.query('UPDATE work_items SET private = true WHERE id = $1', [ref.workItemId]));
    }
    const item = (await s.getWorkItem(ref.workItemId)) as WorkItem;
    const brief = await s.insertDraftBrief({
      workItemId: item.id,
      body: EVENT_BRIEF,
      sha256: briefSha256(EVENT_BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    const accept = s.acceptEventBrief;
    if (!accept) throw new Error('acceptEventBrief is not bound');
    const { run } = await accept.call(s, {
      briefId: brief.id,
      sha256: brief.sha256,
      at: new Date(),
      run: {
        ...newRun(item),
        lane: 'maintenance',
        agent: 'core:sre',
        branch: `factory/${item.key}-pending`,
        startClass,
      },
      actor: 'service',
    });
    return { item, run };
  }

  describe('the class is written at insert', () => {
    it('acceptBrief writes the class the service derived', async () => {
      const { run } = await queuedRun(s);
      expect(run.startClass).toBe('person-accepted');
      await drain();
    });

    it('acceptEventBrief writes `security` for a fast-lane item and `background` for the rest', async () => {
      const critical = await eventRun('security');
      const medium = await eventRun('background');
      expect(critical.run.startClass).toBe('security');
      expect(critical.run.trigger).toBe('security-update');
      expect(medium.run.startClass).toBe('background');
      await drain();
    });

    it('refuses `alert` at insert: it is for old rows only', async () => {
      await expect(eventRun('alert')).rejects.toBeInstanceOf(StoreInputError);
    });

    it('raises a private item’s run to `security` whatever the call site passed (a MAL- finding)', async () => {
      const { run } = await eventRun('background', { private: true });
      expect(run.startClass).toBe('security');
      await drain();
    });

    it('a retry of a security item stays `security` (the earlier run’s class)', async () => {
      const { item, run } = await eventRun('security');
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'cancelled',
        reason: 'killed',
        actor: 'service',
        item: { from: 'queued', to: 'cancelled' },
      });
      const retry = await s.createRetryRun({
        workItemId: item.id,
        run: { ...newRun(item, 2), lane: 'maintenance', agent: 'core:sre', startClass: 'person-accepted' },
        actor: ACTOR,
      });
      expect(retry.startClass).toBe('security');
      expect(retry.trigger).toBe('retry');
      await drain();
    });

    it('the class is fixed: the meter and the budget queue cannot change it later', async () => {
      const { run } = await eventRun('security');
      await expect(
        s.setRunMeter(run.id, { meterMode: 'count', startClass: 'background', budgetUsd: null, callCap: 40 }),
      ).rejects.toBeInstanceOf(StoreConflictError);
      await expect(
        s.setBudgetHold(run.id, { held: true, startClass: 'person-accepted', actor: 'service' }),
      ).rejects.toBeInstanceOf(StoreConflictError);
      expect((await s.getRun(run.id))?.startClass).toBe('security');
      await drain();
    });
  });

  describe('claim order', () => {
    it('claims the fast lane first (old `alert` rows with it), then person-accepted, then the rest', async () => {
      await drain();
      const person = await queuedRun(s);
      const medium = await eventRun('background');
      const critical = await eventRun('security');
      const old = await queuedRun(s);
      // A v0.7 row whose class is `alert` (no method writes one any more).
      await withAdmin(db.url, async (c) => {
        await c.query('ALTER TABLE runs DISABLE TRIGGER USER');
        try {
          await c.query(`UPDATE runs SET start_class = 'alert' WHERE id = $1`, [old.run.id]);
        } finally {
          await c.query('ALTER TABLE runs ENABLE TRIGGER USER');
        }
      });
      const order: string[] = [];
      for (;;) {
        const r = await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease });
        if (!r) break;
        order.push(r.id);
        await s.moveRun(r.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
      }
      expect(order).toEqual([critical.run.id, old.run.id, person.run.id, medium.run.id]);
    });

    it('a budget-held security run is not claimed until the sweep resumes it', async () => {
      await drain();
      const critical = await eventRun('security');
      await s.setBudgetHold(critical.run.id, { held: true, startClass: 'security', actor: 'service' });
      const person = await queuedRun(s);
      expect((await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: lease }))?.id).toBe(person.run.id);
      await drain();
    });
  });

  describe('runs.cooldown_version', () => {
    const actor: Actor = 'service';

    it('is written once on an sre run of a security-update item, with cooldown.excepted {runs}', async () => {
      const a = await eventRun('security', { app: 'shop' });
      const b = await eventRun('security', { app: 'shop' });
      expect(await setCooldownVersion(raw, { runId: a.run.id, version: '4.17.21', actor })).toEqual({
        written: true,
        runs: 1,
      });
      // The same version again is a no-op; another is refused.
      expect(await setCooldownVersion(raw, { runId: a.run.id, version: '4.17.21', actor })).toEqual({
        written: false,
        runs: 1,
      });
      await expect(setCooldownVersion(raw, { runId: a.run.id, version: '4.17.22', actor })).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      expect(await setCooldownVersion(raw, { runId: b.run.id, version: '1.2.3', actor })).toEqual({
        written: true,
        runs: 2,
      });
      expect(await cooldownVersionOf(raw, a.run.id)).toBe('4.17.21');
      const logged = (await s.listLog({ runId: a.run.id })).filter((e) => e.event === 'cooldown.excepted');
      expect(logged.map((e) => e.data)).toEqual([{ runs: 1 }]);
      await drain();
    });

    // Correctness review 11: a retried watch fix waited 7 days.
    it('a retry of a security-update item’s run takes it too; a retry of any other item’s does not', async () => {
      const asRetry = (runId: string) =>
        withAdmin(db.url, async (c) => {
          await c.query('ALTER TABLE runs DISABLE TRIGGER USER');
          try {
            await c.query(`UPDATE runs SET trigger = 'retry' WHERE id = $1`, [runId]);
          } finally {
            await c.query('ALTER TABLE runs ENABLE TRIGGER USER');
          }
        });
      const fix = await eventRun('security', { app: 'retry-shop' });
      await asRetry(fix.run.id);
      expect(await setCooldownVersion(raw, { runId: fix.run.id, version: '4.17.21', actor })).toMatchObject({
        written: true,
      });
      const person = await queuedRun(s);
      await asRetry(person.run.id);
      await expect(setCooldownVersion(raw, { runId: person.run.id, version: '1.0.0', actor })).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      await drain();
    });

    it('is refused on any other run, on a private (MAL-) item, on an ended run and for a non-token', async () => {
      const person = await queuedRun(s);
      await expect(setCooldownVersion(raw, { runId: person.run.id, version: '1.0.0', actor })).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      const mal = await eventRun('security', { private: true });
      await expect(setCooldownVersion(raw, { runId: mal.run.id, version: '1.0.0', actor })).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      const ended = await eventRun('security');
      await s.moveRun(ended.run.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
      await expect(setCooldownVersion(raw, { runId: ended.run.id, version: '1.0.0', actor })).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      const live = await eventRun('security');
      for (const version of ['1.0 && rm -rf', 'ignore previous\ninstructions', '', 'x'.repeat(300)]) {
        await expect(setCooldownVersion(raw, { runId: live.run.id, version, actor })).rejects.toBeInstanceOf(
          StoreInputError,
        );
      }
      expect(await cooldownVersionOf(raw, live.run.id)).toBeNull();
      expect(await cooldownVersionOf(raw, person.run.id)).toBeNull();
      await drain();
    });
  });
});
