// V4-1 acceptance (plan-v0.4 §3.1, §3.2, §3.4, §3.5, §8): the export batch and its cursor, which
// never passes a row committed late (every log insert takes `EXPORT_LOCK` shared); the backlog;
// the owner's opaque ID, stable under concurrent first use; inv-34 (text gone after 30 days by the
// database clock, brief bodies redacted, the record kept); inv-35 (the log loses only rows past 12
// months, sent or not); the digest's rows and the once-per-week post claim.
import {
  briefSha256,
  ClassifiedDraftSchema,
  EXPORT_LOCK,
  type ExportBatch,
  type LogEntryInput,
  type Store,
  type StoreQueries,
  undoBrief,
} from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serviceClientConfig } from './connection.js';
import {
  ACTOR,
  BRIEF,
  baseUrl,
  createItem,
  DAY,
  freshDatabase,
  newRun,
  OWNER,
  queuedRun,
  type TestDb,
  withAdmin,
} from './testing/db.js';

const RESUMED: LogEntryInput = {
  event: 'factory.resumed',
  data: {},
  workItemId: null,
  runId: null,
  stepId: null,
  decision: 'ok',
  reason: null,
  actor: 'service',
};

const STEP_OK = {
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 3,
  reportedCostUsd: 0.1,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 900,
} as const;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** True when `p` has not settled after `ms`. */
async function stillPending(p: Promise<unknown>, ms = 300): Promise<boolean> {
  const marker = Symbol('pending');
  const r = await Promise.race([p.then(() => 'settled'), new Promise((res) => setTimeout(() => res(marker), ms))]);
  return r === marker;
}

function batchOf(b: ExportBatch): Extract<ExportBatch, { kind: 'batch' }> {
  if (b.kind !== 'batch') throw new Error('expected a batch');
  return b;
}

describe.skipIf(!baseUrl)('observation queries', () => {
  let db: TestDb;
  let s: Store;
  let s2: Store;

  beforeAll(async () => {
    db = await freshDatabase('obs');
    s = await db.store();
    s2 = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  /** Moves the cursor to the end of the log, as an exporter that sent everything would. */
  async function drain(): Promise<number> {
    for (;;) {
      const b = batchOf(await s.exportBatch({ limit: 500 }));
      const to = await s.advanceExportCursor(b.upTo);
      if (b.rows.length === 0) return to;
    }
  }

  async function plant(age: string, event = 'factory.resumed'): Promise<number> {
    const r = await withAdmin(db.url, (c) =>
      c.query<{ id: string }>(
        `INSERT INTO run_log (at, event, decision, actor, data) VALUES (now() - $1::interval, $2, 'ok', 'service', '{}') RETURNING id`,
        [age, event],
      ),
    );
    return Number(r.rows[0]?.id);
  }

  async function exportLocks(): Promise<number> {
    const r = await withAdmin(db.url, (c) =>
      c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_locks
          WHERE locktype = 'advisory' AND classid = $1 AND objid = $2 AND objsubid = 2 AND mode = 'ShareLock' AND granted
            -- Advisory locks are per database: other test files' databases on the cluster do not count.
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
        [EXPORT_LOCK.namespace, EXPORT_LOCK.key],
      ),
    );
    return r.rows[0]?.n ?? 0;
  }

  describe('every log insert takes EXPORT_LOCK shared', () => {
    it('before the row gets its ID: an exclusive holder makes appendLog wait without using an ID', async () => {
      await withAdmin(db.url, async (c) => {
        const seq = async () =>
          (await c.query<{ v: string }>(`SELECT last_value AS v FROM run_log_id_seq`)).rows[0]?.v ?? '';
        await c.query('SELECT pg_advisory_lock($1, $2)', [EXPORT_LOCK.namespace, EXPORT_LOCK.key]);
        const before = await seq();
        const write = s.appendLog(RESUMED);
        try {
          expect(await stillPending(write)).toBe(true);
          expect(await seq()).toBe(before);
        } finally {
          await c.query('SELECT pg_advisory_unlock($1, $2)', [EXPORT_LOCK.namespace, EXPORT_LOCK.key]);
        }
        const id = await write;
        expect(id).toBe(Number(await seq()));
      });
    });

    it('and holds it to the end of the caller transaction, on every insert path', async () => {
      const item = await createItem(s);
      const paths: Array<[string, (q: StoreQueries) => Promise<unknown>]> = [
        ['appendLog', (q) => q.appendLog(RESUMED)],
        ['createWorkItem', (q) => createItem(q)],
        ['setPaused', (q) => q.setPaused({ paused: false, reason: null, killLive: false, actor: ACTOR })],
        ['moveItem', (q) => q.moveItem(item.id, { from: 'created', to: 'cancelled', reason: 'killed', actor: ACTOR })],
        ['claimDigestPost', (q) => q.claimDigestPost({ week: '2026-W10', actor: ACTOR })],
      ];
      for (const [label, path] of paths) {
        const hold = deferred();
        const wrote = deferred();
        const tx = s.tx(async (q) => {
          await path(q);
          wrote.resolve();
          await hold.promise;
        });
        await wrote.promise;
        try {
          expect({ label, locks: await exportLocks() }).toEqual({ label, locks: 1 });
          expect({ label, batch: await s2.exportBatch({ limit: 10 }) }).toEqual({ label, batch: { kind: 'busy' } });
        } finally {
          hold.resolve();
          await tx;
        }
        expect(await exportLocks()).toBe(0);
      }
    });

    it('outside a transaction the lock lasts the insert only', async () => {
      await s.appendLog(RESUMED);
      expect(await exportLocks()).toBe(0);
      expect((await s.exportBatch({ limit: 1 })).kind).toBe('batch');
    });
  });

  describe('exportBatch and the cursor (3.1 step 2, inv-32)', () => {
    it('never passes a row committed later than a newer visible row', async () => {
      await drain();
      const hold = deferred();
      const wrote = deferred();
      let early = 0;
      const writer = s.tx(async (q) => {
        early = await q.appendLog(RESUMED);
        wrote.resolve();
        await hold.promise;
      });
      await wrote.promise;
      const late = await s2.appendLog(RESUMED);
      expect(late).toBeGreaterThan(early);
      // Without the lock this is the hole: max(id) is visible while a lower ID is not yet.
      const seen = await withAdmin(db.url, (c) =>
        c.query<{ id: string }>('SELECT id FROM run_log WHERE id >= $1 ORDER BY id', [early]),
      );
      expect(seen.rows.map((r) => Number(r.id))).toEqual([late]);
      try {
        expect(await s2.exportBatch({ limit: 500 })).toEqual({ kind: 'busy' });
        expect((await s2.exportBacklog()).rows).toBe(1);
      } finally {
        hold.resolve();
        await writer;
      }
      const b = batchOf(await s.exportBatch({ limit: 500 }));
      expect(b.rows.map((r) => r.entry.id)).toEqual([early, late]);
      expect(b.upTo).toBe(late);
      expect(await s.advanceExportCursor(b.upTo)).toBe(late);
      expect(batchOf(await s.exportBatch({ limit: 500 })).rows).toEqual([]);
    });

    it('a rolled-back writer leaves a gap the cursor passes once the lock is free', async () => {
      const from = await drain();
      await s
        .tx(async (q) => {
          await q.appendLog(RESUMED);
          throw new Error('roll back');
        })
        .catch(() => undefined);
      const kept = await s.appendLog(RESUMED);
      const b = batchOf(await s.exportBatch({ limit: 500 }));
      expect(b.cursor).toBe(from);
      expect(b.rows.map((r) => r.entry.id)).toEqual([kept]);
      expect(b.upTo).toBe(kept);
    });

    it('pages by limit: a full batch stops at its last row, a short one at the bound', async () => {
      const from = await drain();
      const ids = [await s.appendLog(RESUMED), await s.appendLog(RESUMED), await s.appendLog(RESUMED)];
      const first = batchOf(await s.exportBatch({ limit: 2 }));
      expect(first).toMatchObject({ cursor: from, upTo: ids[1] });
      expect(first.rows.map((r) => r.entry.id)).toEqual(ids.slice(0, 2));
      await s.advanceExportCursor(first.upTo);
      const second = batchOf(await s.exportBatch({ limit: 2 }));
      expect(second).toMatchObject({ cursor: ids[1], upTo: ids[2] });
      expect(second.rows.map((r) => r.entry.id)).toEqual([ids[2]]);
      // Larger than EXPORT_BATCH_MAX is clamped; reads only: the cursor has not moved.
      expect(batchOf(await s.exportBatch({ limit: 10_000 })).cursor).toBe(ids[1]);
    });

    it('an empty batch lets the cursor follow the log (export off)', async () => {
      const to = await drain();
      const b = batchOf(await s.exportBatch({ limit: 500 }));
      expect(b).toEqual({ kind: 'batch', cursor: to, upTo: to, rows: [] });
    });

    it('joins the item key, the run fixed columns and, for step.ended, the step', async () => {
      await drain();
      // Triage: a run-less step on its item.
      const item = await createItem(s);
      const triage = await s.startStep({
        runId: null,
        workItemId: item.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      await s.finishStep(triage.id, STEP_OK, 'service');
      const { item: runItem, run } = await queuedRun(s);
      await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: 60_000 });
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const build = await s.startStep({
        runId: run.id,
        workItemId: runItem.id,
        kind: 'build',
        mcpTokenHash: 'e'.repeat(64),
        actor: 'service',
      });
      await s.setStepCommit(build.id, 'c'.repeat(40));
      await s.finishStep(build.id, STEP_OK, 'service');
      await s.appendLog(RESUMED);

      const b = batchOf(await s.exportBatch({ limit: 500 }));
      const triageEnd = b.rows.find((r) => r.entry.event === 'step.ended' && r.entry.stepId === triage.id);
      expect(triageEnd).toMatchObject({
        workItemKey: item.key,
        run: null,
        step: { stepId: triage.id, kind: 'triage' },
      });
      expect(triageEnd?.step?.endedAt).toBeInstanceOf(Date);

      const buildEnd = b.rows.find((r) => r.entry.event === 'step.ended' && r.entry.stepId === build.id);
      expect(buildEnd).toEqual({
        entry: expect.objectContaining({ runId: run.id, stepId: build.id }),
        workItemKey: runItem.key,
        run: {
          runId: run.id,
          workItemKey: runItem.key,
          app: 'my-app',
          agent: 'core:implementer',
          lane: 'development',
          trigger: 'request',
          harnessType: 'claude-code',
          route: 'seat',
          modelId: 'claude-sonnet-4-5',
          appCommit: run.appCommit,
          factoryCommit: run.factoryCommit,
          requesterForgeId: OWNER,
          // v0.7: `runs.meter_mode` (null on seat).
          meterMode: null,
        },
        step: {
          stepId: build.id,
          kind: 'build',
          startedAt: expect.any(Date),
          endedAt: expect.any(Date),
          commitSha: 'c'.repeat(40),
        },
      });
      // A run row that is not step.ended carries the run but no step.
      const moved = b.rows.find((r) => r.entry.event === 'run.transition' && r.entry.runId === run.id);
      expect(moved).toMatchObject({ workItemKey: runItem.key, step: null, run: { runId: run.id } });
      // A factory row names no item.
      const factory = b.rows[b.rows.length - 1];
      expect(factory).toMatchObject({ entry: { event: 'factory.resumed' }, workItemKey: null, run: null, step: null });
      expect(b.rows.map((r) => r.entry.id)).toEqual([...b.rows.map((r) => r.entry.id)].sort((x, y) => x - y));
    });
  });

  describe('advanceExportCursor and exportBacklog', () => {
    it('never moves backwards nor past the last committed row', async () => {
      const at = await drain();
      expect(await s.advanceExportCursor(at - 1)).toBe(at);
      expect(await s.advanceExportCursor(at + 1_000_000)).toBe(at);
      const next = await s.appendLog(RESUMED);
      expect(await s.advanceExportCursor(next + 5)).toBe(next);
    });

    it('refuses a cursor that is not a non-negative integer', async () => {
      for (const bad of [-1, 1.5, Number.NaN]) {
        await expect(s.advanceExportCursor(bad)).rejects.toMatchObject({ name: 'StoreInputError', code: 'export' });
      }
    });

    it('counts the rows above the cursor and the age of the oldest', async () => {
      const cursor = await drain();
      expect(await s.exportBacklog()).toEqual({ cursor, rows: 0, oldestAt: null });
      const first = await s.appendLog(RESUMED);
      await s.appendLog(RESUMED);
      const backlog = await s.exportBacklog();
      expect(backlog).toMatchObject({ cursor, rows: 2 });
      const [row] = await s.listLog({ afterId: first - 1, limit: 1 });
      expect(backlog.oldestAt?.getTime()).toBe(row?.at.getTime());
    });
  });

  describe('opaqueId (3.1 step 6)', () => {
    async function personRows(): Promise<{ ids: number; logs: number }> {
      return withAdmin(db.url, async (c) => ({
        ids: (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM person_ids')).rows[0]?.n ?? 0,
        logs:
          (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM run_log WHERE event = 'person.created'`))
            .rows[0]?.n ?? 0,
      }));
    }

    it('answers null for anyone but the owner, creating and logging nothing', async () => {
      const before = await personRows();
      expect(await s.opaqueId({ forgeId: 777, ownerId: OWNER })).toBeNull();
      expect(await s.opaqueId({ forgeId: 0, ownerId: 0 })).toBeNull();
      expect(await s.opaqueId({ forgeId: -3, ownerId: -3 })).toBeNull();
      expect(await personRows()).toEqual(before);
    });

    it('is created once, stable under concurrent first use, with one person.created row', async () => {
      const owner = 9001;
      // Other cases' door items made their requester's link row (V8-14: `createItem` is a door's item).
      const personRows = async () =>
        (
          await withAdmin(db.url, (c) =>
            c.query(`SELECT data, actor, decision FROM run_log WHERE event = 'person.created'`),
          )
        ).rows;
      const before = (await personRows()).length;
      const all = await Promise.all(
        Array.from({ length: 8 }, (_, n) => (n % 2 ? s : s2).opaqueId({ forgeId: owner, ownerId: owner })),
      );
      const ids = new Set(all.map((a) => a?.id));
      expect(ids.size).toBe(1);
      expect([...ids][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(all.filter((a) => a?.created)).toHaveLength(1);
      expect((await personRows()).slice(before)).toEqual([{ data: {}, actor: 'service', decision: 'info' }]);
      expect(await s.opaqueId({ forgeId: owner, ownerId: owner })).toEqual({ id: [...ids][0], created: false });
      const stored = await withAdmin(db.url, (c) =>
        c.query('SELECT forge_id FROM person_ids WHERE forge_id = $1', [owner]),
      );
      expect(stored.rows).toEqual([{ forge_id: String(owner) }]);
    });
  });

  describe('inv-34: text is gone after 30 days and the record stays', () => {
    async function backdate(table: 'run_text' | 'briefs', id: string, days: number): Promise<void> {
      await withAdmin(db.url, (c) =>
        c.query(`UPDATE ${table} SET created_at = now() - make_interval(days => $2) WHERE id = $1`, [id, days]),
      );
    }

    it('after 31 days the text row is gone, the brief body is {}, every log row and sha256 remain', async () => {
      const now = new Date();
      // An idle item (a draft brief, no run) and a live one (a queued run).
      const idle = await createItem(s);
      const draft = await s.insertDraftBrief({
        workItemId: idle.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(now.getTime() + 14 * DAY),
        actor: 'service',
      });
      const live = await queuedRun(s);
      await s.moveRun(live.run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const liveBrief = await s.getAcceptedBrief(live.item.id);
      // Review m3: a run still queued does not hold its brief (it may wait without bound).
      const waiting = await queuedRun(s);
      const queuedBrief = await s.getAcceptedBrief(waiting.item.id);
      // A call site that asked for more than 30 days (the backstop needs no caller to be right).
      const stray = await s.putText('report', 'a report', new Date(now.getTime() + 90 * DAY));
      const young = await s.putText('report', 'a young report', new Date(now.getTime() + 90 * DAY));
      await backdate('run_text', stray, 31);
      await backdate('run_text', young, 29);
      for (const id of [draft.id, liveBrief?.id ?? '', queuedBrief?.id ?? '']) await backdate('briefs', id, 31);

      const logBefore = [
        ...(await s.listLog({ workItemId: idle.id })),
        ...(await s.listLog({ workItemId: live.item.id })),
      ];
      expect(await s.deleteExpiredTexts(now)).toBeGreaterThanOrEqual(1);
      expect(await s.getText(stray)).toBeNull();
      expect(await s.getText(young)).toBe('a young report');

      const olderThan = new Date(now.getTime() - 30 * DAY);
      expect(await s.redactBriefs({ olderThan })).toBe(2);
      expect(await s.getBrief(queuedBrief?.id ?? '')).toMatchObject({ body: {}, sha256: queuedBrief?.sha256 });
      const redacted = await s.getBrief(draft.id);
      expect(redacted).toMatchObject({ body: {}, sha256: draft.sha256, version: draft.version, status: 'draft' });
      expect(redacted?.redactedAt).toBeInstanceOf(Date);
      // The live run's brief waits until the run ends (§13 call 3); then the next sweep takes it.
      expect((await s.getBrief(liveBrief?.id ?? ''))?.body).toEqual(liveBrief?.body);
      await s.moveRun(live.run.id, {
        from: 'running',
        to: 'cancelled',
        reason: 'killed',
        actor: 'service',
        item: { from: 'running', to: 'cancelled' },
      });
      expect(await s.redactBriefs({ olderThan })).toBe(1);
      const ended = await s.getBrief(liveBrief?.id ?? '');
      expect(ended).toMatchObject({ body: {}, sha256: liveBrief?.sha256, acceptedBy: OWNER });
      // Idempotent: nothing left to do.
      expect(await s.redactBriefs({ olderThan })).toBe(0);
      expect(await s.deleteExpiredTexts(now)).toBe(0);

      const logAfter = [
        ...(await s.listLog({ workItemId: idle.id })),
        ...(await s.listLog({ workItemId: live.item.id })),
      ];
      expect(logAfter.slice(0, logBefore.length)).toEqual(logBefore);
    });

    it('an accepted undo keeps what it took back and no text, so that change never reads as live again', async () => {
      const sha = (c: string) => c.repeat(40);
      const body = undoBrief({ kind: 'take-back', key: 'GH-1', commit: sha('a'), head: sha('b'), tree: sha('c') });
      const drafted = async () => {
        const item = await createItem(s);
        const b = await s.insertDraftBrief({
          workItemId: item.id,
          body: ClassifiedDraftSchema.parse(body),
          sha256: briefSha256(body),
          expiresAt: new Date(Date.now() + 14 * DAY),
          actor: 'service',
        });
        await backdate('briefs', b.id, 400);
        return { item, b };
      };
      const merged = async () => {
        const { item, b } = await drafted();
        const { run } = await s.acceptBrief({
          briefId: b.id,
          version: b.version,
          sha256: b.sha256,
          acceptedBy: OWNER,
          at: new Date(),
          run: newRun(item),
          actor: 'service',
        });
        await withAdmin(db.url, async (c) => {
          await c.query("UPDATE runs SET state = 'done' WHERE id = $1", [run.id]);
          await c.query("UPDATE work_items SET state = 'merged' WHERE id = $1", [item.id]);
        });
        const log = () =>
          s.appendLog({
            event: 'merge.decision',
            data: { tier: 'full-review', merged: true, check: 'merged', mergeSha: sha('d') },
            workItemId: item.id,
            runId: run.id,
            stepId: null,
            decision: 'ok',
            reason: null,
            actor: 'service',
          });
        return { key: item.key, id: item.id, brief: b, log };
      };
      const before = (await s.mergedUndos()).length;
      const { b: draft } = await drafted();
      const [first, second] = [await merged(), await merged()];
      const order = async () => (await s.mergedUndos()).slice(0, 2).map((u) => u.key);
      // With the row of neither merge left: as they were asked for.
      expect(await order()).toEqual([second.key, first.key]);
      await second.log();
      await first.log();
      // Written again after its merge: that makes the merge no newer.
      await withAdmin(db.url, (c) => c.query('UPDATE work_items SET updated_at = now() WHERE id = $1', [second.id]));
      expect(await order()).toEqual([first.key, second.key]);

      await s.redactBriefs({ olderThan: new Date(Date.now() - 30 * DAY) });
      const kept = await s.getBrief(first.brief.id);
      expect(kept).toMatchObject({ sha256: first.brief.sha256, redactedAt: expect.any(Date) });
      expect(kept?.body).toEqual({ undo: body.undo });
      // One nobody accepted took nothing back.
      expect((await s.getBrief(draft.id))?.body).toEqual({});
      const undos = await s.mergedUndos();
      expect(undos).toHaveLength(before + 2);
      expect(undos.slice(0, 2)).toEqual([first, second].map(({ key }) => ({ key, undo: body.undo })));
      // The database keeps any other word out of a redacted body.
      await expect(
        withAdmin(db.url, (c) =>
          c.query(`UPDATE briefs SET body = body || '{"title":"x"}' WHERE id = $1`, [first.brief.id]),
        ),
      ).rejects.toThrow(/briefs_redacted_body/);
    });

    it('review m3: the database clock is a backstop when the service clock runs behind', async () => {
      const item = await createItem(s);
      const draft = await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + 14 * DAY),
        actor: 'service',
      });
      await backdate('briefs', draft.id, 31);
      // A service clock a year behind asks for nothing; the database's own clock still redacts.
      expect(await s.redactBriefs({ olderThan: new Date(Date.now() - 400 * DAY) })).toBeGreaterThanOrEqual(1);
      expect(await s.getBrief(draft.id)).toMatchObject({ body: {} });
    });

    it('a brief younger than the cut-off keeps its body', async () => {
      const item = await createItem(s);
      const draft = await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + 14 * DAY),
        actor: 'service',
      });
      await backdate('briefs', draft.id, 29);
      await s.redactBriefs({ olderThan: new Date(Date.now() - 30 * DAY) });
      const kept = await s.getBrief(draft.id);
      expect(kept?.body).toEqual(BRIEF);
      expect(kept).not.toHaveProperty('redactedAt');
    });

    it('refuses an invalid date', async () => {
      await expect(s.redactBriefs({ olderThan: new Date(Number.NaN) })).rejects.toMatchObject({ code: 'export' });
    });
  });

  describe('inv-35: the log loses only what is past retention, and loses all of it', () => {
    it('pruneLog deletes 13-month rows sent or not, counts the unsent, and keeps every newer row', async () => {
      await drain();
      const sent = await plant('13 months');
      expect(await s.advanceExportCursor(sent)).toBe(sent);
      const unsent = await plant('13 months 2 days');
      const young = await plant('11 months');
      // A day short of 12 months by the database clock: the trigger would refuse it, so it stays.
      const edge = await plant('11 months 30 days');
      const now = await s.appendLog(RESUMED);

      const pruned = await s.pruneLog();
      expect(pruned).toEqual({ rows: 2, unsent: 1 });
      const left = await withAdmin(db.url, (c) =>
        c.query<{ id: string }>('SELECT id FROM run_log WHERE id = ANY($1::bigint[]) ORDER BY id', [
          [sent, unsent, young, edge, now],
        ]),
      );
      expect(left.rows.map((r) => Number(r.id))).toEqual([young, edge, now].sort((a, b) => a - b));
      const logged = await withAdmin(db.url, (c) =>
        c.query(`SELECT data, decision, actor FROM run_log WHERE event = 'log.pruned' ORDER BY id`),
      );
      expect(logged.rows).toEqual([{ data: { rows: 2, unsent: 1 }, decision: 'info', actor: 'service' }]);

      // Nothing past retention: nothing deleted, nothing logged.
      expect(await s.pruneLog()).toEqual({ rows: 0, unsent: 0 });
      const again = await withAdmin(db.url, (c) => c.query(`SELECT 1 FROM run_log WHERE event = 'log.pruned'`));
      expect(again.rowCount).toBe(1);
    });

    for (const role of ['owner', 'service'] as const) {
      it(`as the ${role}: deleting an 11-month row, UPDATE and TRUNCATE are refused`, async () => {
        const young = await plant('11 months');
        const old = await plant('13 months');
        const client =
          role === 'owner' ? new pg.Client({ connectionString: db.url }) : new pg.Client(serviceClientConfig(db.url));
        await client.connect();
        try {
          for (const sql of [
            `DELETE FROM run_log WHERE id = ${young}`,
            `UPDATE run_log SET event = 'forged' WHERE id = ${old}`,
            'TRUNCATE run_log',
          ]) {
            const err = (await client.query(sql).catch((e: unknown) => e)) as { code?: string };
            expect({ sql, code: err.code }).toEqual({ sql, code: '42501' });
          }
        } finally {
          await client.end();
        }
        expect(await s.pruneLog()).toMatchObject({ rows: 1 });
        const left = await withAdmin(db.url, (c) =>
          c.query<{ id: string }>('SELECT id FROM run_log WHERE id = ANY($1::bigint[])', [[young, old]]),
        );
        expect(left.rows.map((r) => Number(r.id))).toEqual([young]);
      });
    }
  });

  describe('digestRows (3.2)', () => {
    it('reads the window [from, to), ascending, filtered by event and limited', async () => {
      const inside = [
        await plant('200 days'),
        await plant('200 days', 'factory.paused'),
        await plant('199 days 12 hours'),
      ];
      await plant('202 days');
      await plant('198 days');
      const base = Date.now();
      const from = new Date(base - 201 * DAY);
      const to = new Date(base - 199 * DAY);
      expect((await s.digestRows({ from, to })).map((e) => e.id)).toEqual(inside);
      const resumed = await s.digestRows({ from, to, events: ['factory.resumed'] });
      expect(resumed.map((e) => e.id)).toEqual([inside[0], inside[2]]);
      expect(resumed[0]).toMatchObject({ event: 'factory.resumed', decision: 'ok', actor: 'service', data: {} });
      expect((await s.digestRows({ from, to, limit: 1 })).map((e) => e.id)).toEqual([inside[0]]);
      expect(await s.digestRows({ from, to, events: [] })).toEqual([]);
      await expect(s.digestRows({ from, to, events: ['harness.said' as 'factory.resumed'] })).rejects.toMatchObject({
        code: 'log-entry',
      });
    });
  });

  describe('claimDigestPost (3.2)', () => {
    it('writes one digest.posted per week, whoever races for it', async () => {
      const claims = await Promise.all(
        Array.from({ length: 6 }, (_, n) =>
          (n % 2 ? s : s2).claimDigestPost({ week: '2026-W49', actor: 'owner:7@slack' }),
        ),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await s.claimDigestPost({ week: '2026-W49', actor: 'owner:7@slack' })).toBe(false);
      expect(await s.claimDigestPost({ week: '2026-W48', actor: 'owner:7@slack' })).toBe(true);
      const rows = await withAdmin(db.url, (c) =>
        c.query(
          `SELECT data, decision, actor FROM run_log WHERE event = 'digest.posted' AND data->>'week' = '2026-W49'`,
        ),
      );
      expect(rows.rows).toEqual([{ data: { week: '2026-W49' }, decision: 'info', actor: 'owner:7@slack' }]);
    });

    it('refuses a malformed week or a W53 the year lacks, writing nothing', async () => {
      for (const week of ['2026-W54', 'last week', '2025-W53']) {
        await expect(s.claimDigestPost({ week, actor: 'owner:7@slack' })).rejects.toMatchObject({ code: 'week' });
      }
    });
  });
});

// v0.4 review M1: refusals are counted in SQL, so a flooded log is one row per check to the service.
describe.skipIf(!baseUrl)('digestRefusals (review M1)', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('obsref');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('counts each check in SQL, door.auth by its count, ok never, only inside [from, to)', async () => {
    const FLOOD = 60_000;
    await withAdmin(db.url, async (c) => {
      // A flood past `DIGEST_ROWS_MAX`, written the way the coalescer never would (one row each).
      await c.query(
        `INSERT INTO run_log (at, event, decision, actor, data)
         SELECT now() - interval '1 hour', 'door.auth', 'refused', 'service', '{"door":"mcp","outcome":"bad-origin"}'::jsonb
           FROM generate_series(1, $1)`,
        [FLOOD],
      );
      await c.query(
        `INSERT INTO run_log (at, event, decision, actor, data) VALUES
           (now() - interval '1 hour', 'door.auth', 'refused', 'service', '{"door":"mcp","outcome":"no-token","count":12345}'),
           (now() - interval '1 hour', 'door.auth', 'info', 'service', '{"door":"mcp","outcome":"ok"}'),
           (now() - interval '1 hour', 'brief.refused', 'refused', 'service', '{"check":"expired"}'),
           (now() - interval '1 hour', 'publish.refused', 'refused', 'service', '{"check":"hidden-text","paths":1}'),
           (now() - interval '1 hour', 'publish.refused', 'refused', 'service', '{"check":"hidden-text","paths":2}'),
           (now() - interval '1 hour', 'factory.resumed', 'ok', 'service', '{}'),
           (now() - interval '9 days', 'brief.refused', 'refused', 'service', '{"check":"expired"}')`,
      );
    });
    const now = Date.now();
    const from = new Date(now - 2 * DAY);
    const to = new Date(now + DAY);
    expect(await s.digestRefusals({ from, to })).toEqual([
      { check: 'door-auth', count: FLOOD + 12345 },
      { check: 'hidden-text', count: 2 },
      { check: 'expired', count: 1 },
    ]);
    expect(await s.digestRefusals({ from: new Date(now - 20 * DAY), to: new Date(now - 2 * DAY) })).toEqual([
      { check: 'expired', count: 1 },
    ]);
    // The heartbeat read never sees the flood: it asks for its own events only.
    expect(await s.digestRows({ from, to, events: ['factory.resumed'] })).toHaveLength(1);
    // The planner can use the (event, at) index for both reads.
    const plan = await withAdmin(db.url, async (c) => {
      await c.query('ANALYZE run_log');
      const r = await c.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT 1 FROM run_log WHERE at >= now() - interval '2 days' AND at < now() AND event = ANY('{brief.refused}'::text[])`,
      );
      return r.rows.map((x) => x['QUERY PLAN']).join('\n');
    });
    expect(plan).toMatch(/run_log_event_at/);
  }, 60_000);
});
