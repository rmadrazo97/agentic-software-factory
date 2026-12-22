// V8-1 acceptance (plan-v0.8 §5, §6, §8): the launch queries on Postgres. Item refs hold no text
// and keep `gated` one-way (inv-70, inv-71); the poll's cursor; the replay store queries with the
// semantics `MemoryReplayStore` gives the replay module (one set per ID, the first end reason kept,
// one run row and one result per plan run, replay runs never claimed), run here on Postgres; the
// no-owner rule's activity; opaque person IDs, and `forgetPerson`, which leaves the log rows (C7);
// the operations facts. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { randomUUID } from 'node:crypto';
import {
  briefSha256,
  type NewReplayRun,
  type ReplayRunnerFacts,
  type Store,
  StoreConflictError,
  type StoredReplayResult,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import {
  ACTOR,
  BRIEF,
  baseUrl,
  createItem,
  createLegacyItem,
  DAY,
  freshDatabase,
  newRun,
  OWNER,
  queuedRun,
  SHA,
  type TestDb,
  withAdmin,
} from './testing/db.js';

const RUNNER: ReplayRunnerFacts = {
  name: 'next',
  route: 'seat',
  modelTier: 'tier/coding-mid',
  modelId: 'claude-sonnet-4-5',
  harness: { type: 'claude-code', version: '2.1.3' },
  meterMode: 'count',
  maxBudgetUsd: 2,
  timeoutMs: 600_000,
};

let setSeq = 0;
/** A fresh set ID and a plan record shaped like `release`'s `ReplayPlan` (nested, with floats). */
function plan(runner = 'next', fixedAt = '2026-12-01T00:00:00.000Z') {
  setSeq += 1;
  const setId = setSeq.toString(16).padStart(64, '0');
  return {
    setId,
    runner,
    incumbent: 'default',
    fixedAt,
    deny: ['secrets/**'],
    limitsUsd: { default: 2.5, [runner]: 0.1 + 0.2 },
    items: [{ key: 'GH-7', app: 'my-app', tests: ['test/a.test.ts'] }],
    worstCaseUsd: 15.000001,
    expiresAt: '2026-12-15T00:00:00.000Z',
    advisory: true,
    tooFewItems: true,
    excluded: [],
  };
}
const planRun = (setId: string, n: 1 | 2 | 3, runner = 'next') => `${setId.slice(0, 16)}:GH-7:${runner}:${n}`;
const newReplay = (setId: string, n: 1 | 2 | 3, runner: ReplayRunnerFacts = RUNNER): NewReplayRun => ({
  setId,
  planRunId: planRun(setId, n, runner.name),
  app: 'my-app',
  agent: 'core:implementer',
  lane: 'development',
  runner,
  appCommit: SHA,
  factoryCommit: SHA,
  isolationDelivered: 'vm',
  egressDelivered: 'package-mirrors',
});

describe.skipIf(!baseUrl)('launch queries', () => {
  let db: TestDb;
  let s: Store;
  let other: Store;

  beforeAll(async () => {
    db = await freshDatabase('launch');
    s = await db.store();
    other = await db.store();
    // A replay run records the applied factory commit.
    await s.setApplied({
      controlRepo: { owner: 'acme', name: 'factory' },
      commit: SHA,
      modelMap: {},
      actor: 'service',
    });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function admin<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return withAdmin(db.url, async (c) => (await c.query(sql, params)).rows as T[]);
  }

  // ---- item refs ----

  it('putItemRef records key, tracker ID, app, gate and requester, no text, with item.created', async () => {
    const person = (await s.personId(5001)).id;
    const put = await s.putItemRef({
      key: 'GH-11',
      trackerId: '9011',
      app: 'my-app',
      gated: false,
      eventKind: null,
      requester: person,
      actor: 'service',
    });
    expect(put.created).toBe(true);
    expect(put.ref).toEqual({
      workItemId: expect.any(String),
      key: 'GH-11',
      trackerId: '9011',
      trackerKey: null,
      app: 'my-app',
      gated: false,
      eventKind: null,
      requester: person,
    });
    expect(await s.itemRef('GH-11')).toEqual(put.ref);
    expect(await s.itemRefByTrackerId('9011')).toEqual(put.ref);
    const [row] = await admin<{ state: string; requester_id: string | null }>(
      'SELECT state, requester_id FROM work_items WHERE id = $1',
      [put.ref.workItemId],
    );
    expect(row).toEqual({ state: 'created', requester_id: null });
    const log = await s.listLog({ workItemId: put.ref.workItemId });
    expect(log.map((e) => [e.event, e.data])).toEqual([
      ['item.created', { key: 'GH-11', app: 'my-app', requesterId: person }],
    ]);
    const item = await s.getWorkItem(put.ref.workItemId);
    expect(item).toMatchObject({ key: 'GH-11', trackerId: '9011', requester: person, requesterId: null });
    // A tracker item always reports its gate (the gates read an unreported flag as gated).
    expect(item?.gated).toBe(false);
  });

  it('fix-cht-shd (correctness w23 #7): listWorkItems filters by the opaque requester in the query', async () => {
    const mine = (await s.personId(5002)).id;
    const theirs = (await s.personId(5003)).id;
    const base = { app: 'my-app', gated: false, eventKind: null, actor: 'service' as const };
    await s.putItemRef({ ...base, key: 'GH-21', trackerId: '9021', requester: mine });
    for (let i = 0; i < 3; i += 1) {
      await s.putItemRef({ ...base, key: `GH-3${i}`, trackerId: `903${i}`, requester: theirs });
    }
    // The newest two open items are someone else's; filtered in the query, the limit still finds mine.
    expect((await s.listWorkItems({ states: ['created'], limit: 2 })).map((w) => w.key)).not.toContain('GH-21');
    const filtered = await s.listWorkItems({ states: ['created'], requester: mine, limit: 2 });
    expect(filtered.map((w) => w.key)).toEqual(['GH-21']);
    expect(filtered.every((w) => w.requester === mine)).toBe(true);
  });

  it('a repeat is unchanged; gated is raised, never lowered (inv-71)', async () => {
    const base = { key: 'GH-12', trackerId: '9012', app: 'my-app', eventKind: null, requester: null, actor: ACTOR };
    const first = await s.putItemRef({ ...base, gated: false });
    const again = await s.putItemRef({ ...base, gated: false });
    expect(again).toEqual({ ref: first.ref, created: false });
    const gated = await s.putItemRef({ ...base, gated: true });
    expect(gated).toEqual({ ref: { ...first.ref, gated: true }, created: false });
    const lower = await s.putItemRef({ ...base, gated: false });
    expect(lower.ref.gated).toBe(true);
    expect((await s.getWorkItem(first.ref.workItemId))?.gated).toBe(true);
    // One `item.created`, whatever the repeats.
    const log = await s.listLog({ workItemId: first.ref.workItemId });
    expect(log.map((e) => e.event)).toEqual(['item.created']);
    expect(log[0]?.data).toEqual({ key: 'GH-12', app: 'my-app', requesterId: null });
  });

  it('concurrent first records of one item make one row', async () => {
    const i = {
      key: 'GH-13',
      trackerId: '9013',
      app: 'my-app',
      gated: true,
      eventKind: null,
      requester: null,
      actor: 'service' as const,
    };
    const out = await Promise.all([s.putItemRef(i), other.putItemRef(i), s.putItemRef(i), other.putItemRef(i)]);
    expect(out.filter((o) => o.created)).toHaveLength(1);
    expect(new Set(out.map((o) => o.ref.workItemId)).size).toBe(1);
  });

  it('a key or tracker ID held by another item is a conflict; bad input is refused before any write', async () => {
    const base = { app: 'my-app', gated: false, eventKind: null, requester: null, actor: 'service' as const };
    await s.putItemRef({ ...base, key: 'GH-14', trackerId: '9014' });
    await expect(s.putItemRef({ ...base, key: 'GH-14', trackerId: '9099' })).rejects.toBeInstanceOf(StoreConflictError);
    await expect(s.putItemRef({ ...base, key: 'GH-98', trackerId: '9014' })).rejects.toBeInstanceOf(StoreConflictError);
    // A Ring 0 item (no tracker ID yet) is not taken over by a tracker item of the same key.
    const legacy = await createLegacyItem(db, s);
    await expect(s.putItemRef({ ...base, key: legacy.key, trackerId: '9097' })).rejects.toBeInstanceOf(
      StoreConflictError,
    );
    const legacyRef = await s.itemRef(legacy.key);
    expect(legacyRef).toMatchObject({ key: legacy.key, trackerId: null, gated: false, eventKind: null });
    for (const bad of [
      { ...base, key: '#7', trackerId: '9015' },
      { ...base, key: 'gh-7', trackerId: '9015' },
      { ...base, key: 'GH-15', trackerId: 'a b' },
      { ...base, key: 'GH-15', trackerId: '9015', requester: 'alice' },
      { ...base, key: 'GH-15', trackerId: '9015', eventKind: 'backlog' as never },
      { ...base, key: 'GH-15', trackerId: '9015', eventKind: 'ci-failure' as const, gated: true },
      { ...base, key: 'GH-15', trackerId: '9015', eventKind: 'ci-failure' as const, requester: randomUUID() },
    ]) {
      await expect(s.putItemRef(bad)).rejects.toBeInstanceOf(StoreInputError);
    }
    // V8-14: a forge requester only on a door's item, with its opaque requester.
    for (const bad of [
      { ...base, key: 'GH-15', trackerId: '9015', requesterId: 7 },
      { ...base, key: 'GH-15', trackerId: '9015', requester: randomUUID(), requesterId: 0 },
      { ...base, key: 'GH-15', trackerId: '9015', requester: randomUUID(), requesterId: 7, gated: true },
    ]) {
      await expect(s.putItemRef(bad)).rejects.toBeInstanceOf(StoreInputError);
    }
    expect(await s.itemRef('GH-15')).toBeNull();
    expect(await s.itemRef('#7')).toBeNull();
    expect(await s.itemRefByTrackerId('no such; id')).toBeNull();
  });

  it('Ring 0 mapping: an exported item keeps its key, gains tracker ID and key, and answers to both', async () => {
    const legacy = await createLegacyItem(db, s);
    const q = s;
    const map = { workItemId: legacy.id, legacyKey: legacy.key, key: 'GH-301', trackerId: '9301' };
    await q.mapLegacyItem(map);
    await q.mapLegacyItem(map);
    const ref = await s.itemRef('GH-301');
    // R8 §4: the tracker's own key rides on the ref, so "Merged" lands on GH-301, not ASF-n.
    expect(ref).toMatchObject({ workItemId: legacy.id, key: legacy.key, trackerId: '9301', trackerKey: 'GH-301' });
    expect(await s.itemRef(legacy.key)).toEqual(ref);
    expect(await s.itemRefByTrackerId('9301')).toEqual(ref);
    // The poll finding the same issue gets the mapped item; another issue cannot take its key.
    const base = { app: 'my-app', gated: false, eventKind: null, requester: null, actor: 'service' as const };
    expect(await s.putItemRef({ ...base, key: 'GH-301', trackerId: '9301' })).toEqual({ ref, created: false });
    await expect(s.putItemRef({ ...base, key: 'GH-301', trackerId: '9302' })).rejects.toBeInstanceOf(
      StoreConflictError,
    );
    // Set once; a moved key, another mapping or a taken key is a conflict.
    await expect(q.mapLegacyItem({ ...map, key: 'GH-302', trackerId: '9302' })).rejects.toBeInstanceOf(
      StoreConflictError,
    );
    const second = await createLegacyItem(db, s);
    await expect(q.mapLegacyItem({ ...map, workItemId: second.id })).rejects.toBeInstanceOf(StoreConflictError);
    await expect(
      q.mapLegacyItem({ workItemId: second.id, legacyKey: second.key, key: legacy.key, trackerId: '9303' }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    await expect(
      q.mapLegacyItem({ workItemId: second.id, legacyKey: second.key, key: 'GH-303', trackerId: '9301' }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    await expect(
      admin(`UPDATE work_items SET tracker_key = 'GH-399' WHERE id = $1`, [legacy.id]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('an event item carries its kind, no requester and no gate', async () => {
    const put = await s.putItemRef({
      key: 'GH-16',
      trackerId: '9016',
      app: 'my-app',
      gated: false,
      eventKind: 'security-update',
      requester: null,
      actor: 'service',
    });
    expect(put.ref).toMatchObject({ eventKind: 'security-update', requester: null, gated: false });
    expect((await s.getWorkItem(put.ref.workItemId))?.eventKind).toBe('security-update');
  });

  it('the poll cursor starts null and moves', async () => {
    expect(await s.trackerCursor()).toBeNull();
    await s.setTrackerCursor('2026-12-01T00:00:00Z#1');
    await s.setTrackerCursor('2026-12-01T00:05:00Z#2');
    expect(await s.trackerCursor()).toBe('2026-12-01T00:05:00Z#2');
    for (const bad of ['', 'x'.repeat(513), 'tab\there']) {
      await expect(s.setTrackerCursor(bad)).rejects.toBeInstanceOf(StoreInputError);
    }
  });

  // ---- replay: MemoryReplayStore's cases on Postgres (inv-80) ----

  it('stores a fixed set once and reads the plan back exactly', async () => {
    const p = plan();
    const excluded = [{ key: 'GH-3', reason: 'unknown-app' as const }];
    expect(await s.putReplaySet(p, excluded)).toEqual({ created: true });
    expect(await s.putReplaySet({ ...p, runner: 'other' }, [])).toEqual({ created: false });
    expect(await s.getReplaySet(p.setId)).toEqual({ plan: p, serviceExcluded: excluded, endedAt: null, ended: null });
    expect(await s.getReplaySet('0'.repeat(63))).toBeNull();
    await expect(s.putReplaySet({ ...p, setId: 'nope' }, [])).rejects.toBeInstanceOf(StoreInputError);
    await expect(s.putReplaySet(plan(), [{ key: 'GH-3', reason: 'because' as never }])).rejects.toBeInstanceOf(
      StoreInputError,
    );
  });

  it('open sets are the unended ones, oldest first; the first end reason is kept', async () => {
    const before = (await s.openReplaySets()).map((x) => x.plan.setId);
    const newer = plan('next', '2026-12-02T00:00:00.000Z');
    const older = plan('next', '2026-11-20T00:00:00.000Z');
    await s.putReplaySet(newer, []);
    await s.putReplaySet(older, []);
    const open = (await s.openReplaySets()).map((x) => x.plan.setId).filter((id) => !before.includes(id));
    expect(open).toEqual([older.setId, newer.setId]);
    const at = new Date('2026-12-03T00:00:00Z');
    await s.endReplaySet(older.setId, 'scored', at);
    await s.endReplaySet(older.setId, 'killed', new Date());
    await s.endReplaySet('f'.repeat(64), 'killed', new Date());
    expect(await s.getReplaySet(older.setId)).toMatchObject({ ended: 'scored', endedAt: at });
    expect((await s.openReplaySets()).map((x) => x.plan.setId)).not.toContain(older.setId);
    await expect(s.endReplaySet(newer.setId, 'bored' as never, at)).rejects.toBeInstanceOf(StoreInputError);
  });

  it('one replay run row per plan run: running, no item, brief or branch, never claimed', async () => {
    const p = plan();
    await s.putReplaySet(p, []);
    const made = await s.createReplayRun(newReplay(p.setId, 1));
    expect(made).toEqual({ runId: expect.any(String) });
    expect(await other.createReplayRun(newReplay(p.setId, 1))).toBeNull();
    const runId = made?.runId as string;
    const [row] = await admin<Record<string, unknown>>(
      `SELECT trigger, state, work_item_id, brief_id, branch, route, spend_note, start_class, meter_mode, factory_commit,
              replay_set_id, replay_plan_run_id FROM runs WHERE id = $1`,
      [runId],
    );
    expect(row).toEqual({
      trigger: 'replay',
      state: 'running',
      work_item_id: null,
      brief_id: null,
      branch: null,
      route: 'seat',
      spend_note: 'seat, uncounted',
      start_class: 'background',
      meter_mode: null,
      factory_commit: SHA,
      replay_set_id: p.setId,
      replay_plan_run_id: planRun(p.setId, 1),
    });
    expect(await s.replayRunsOf(p.setId)).toEqual([{ planRunId: planRun(p.setId, 1), runId, state: 'running' }]);
    // The run reads as a run (no item: ''), with its set; the queue never hands it out.
    expect(await s.getRun(runId)).toMatchObject({
      trigger: 'replay',
      workItemId: '',
      briefId: '',
      branch: '',
      replaySetId: p.setId,
    });
    expect(await s.claimNextRun({ workerId: 'w-1', now: new Date(), leaseMs: 60_000 })).toBeNull();
    // A key route has no spend note; the executor fixes its meter at step start, class background.
    const key = await s.createReplayRun(
      newReplay(p.setId, 2, { ...RUNNER, route: 'anthropic-api', meterMode: 'usage' }),
    );
    const [keyRow] = await admin<{ spend_note: string | null }>('SELECT spend_note FROM runs WHERE id = $1', [
      key?.runId,
    ]);
    expect(keyRow?.spend_note).toBeNull();
    await s.setRunMeter(key?.runId as string, {
      meterMode: 'usage',
      startClass: 'background',
      budgetUsd: 2,
      callCap: null,
    });
    await expect(
      s.setRunMeter(key?.runId as string, { meterMode: 'usage', startClass: 'alert', budgetUsd: 2, callCap: null }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    await expect(
      s.createReplayRun({ ...newReplay(p.setId, 3), planRunId: `${'f'.repeat(16)}:GH-7:next:3` }),
    ).rejects.toBeInstanceOf(StoreInputError);
  });

  it('a replay run ends once, done or failed (reason interrupted); another row is never touched', async () => {
    const p = plan();
    await s.putReplaySet(p, []);
    const a = (await s.createReplayRun(newReplay(p.setId, 1)))?.runId as string;
    const b = (await s.createReplayRun(newReplay(p.setId, 2)))?.runId as string;
    await s.endReplayRun(a, 'done');
    await s.endReplayRun(a, 'failed');
    await s.endReplayRun(b, 'failed');
    expect((await s.replayRunsOf(p.setId)).map((r) => r.state)).toEqual(['done', 'failed']);
    expect((await s.getRun(b))?.reason).toBe('interrupted');
    const live = await queuedRun(s);
    await s.endReplayRun(live.run.id, 'done');
    expect((await s.getRun(live.run.id))?.state).toBe('queued');
  });

  it('a replay run takes a build step with no item', async () => {
    const p = plan();
    await s.putReplaySet(p, []);
    const runId = (await s.createReplayRun(newReplay(p.setId, 1)))?.runId as string;
    const start = (kind: 'build' | 'fix') =>
      s.startStep({ runId, workItemId: null as unknown as string, kind, mcpTokenHash: null, actor: 'service' });
    await expect(start('fix')).rejects.toBeInstanceOf(StoreInputError);
    const step = await start('build');
    expect(step).toMatchObject({ runId, workItemId: '', seq: 1, kind: 'build', state: 'running' });
    await s.finishStep(
      step.id,
      {
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 3,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 1000,
      },
      'service',
    );
    expect((await s.listLog({ runId })).map((e) => [e.event, e.workItemId])).toEqual([
      ['step.started', null],
      ['step.ended', null],
    ]);
    await s.endReplayRun(runId, 'done');
    await expect(start('build')).rejects.toBeInstanceOf(StoreConflictError);
  });

  it('one result per plan run, naming its own replay run; read back in order', async () => {
    const p = plan();
    await s.putReplaySet(p, []);
    const runId = (await s.createReplayRun(newReplay(p.setId, 1)))?.runId as string;
    const r: StoredReplayResult = {
      setId: p.setId,
      planRunId: planRun(p.setId, 1),
      runId,
      key: 'GH-7',
      runner: 'next',
      n: 1,
      outcome: 'passed',
      usd: 0.123457,
    };
    expect(await s.putReplayResult(r)).toEqual({ added: true });
    expect(await other.putReplayResult({ ...r, outcome: 'failed' })).toEqual({ added: false });
    expect(await s.replayResults(p.setId)).toEqual([r]);
    // A result for a plan run with no run row of its own is refused.
    await expect(s.putReplayResult({ ...r, planRunId: planRun(p.setId, 2), n: 2 })).rejects.toBeInstanceOf(
      StoreConflictError,
    );
    await expect(s.putReplayResult({ ...r, outcome: 'flaky' as never })).rejects.toBeInstanceOf(StoreInputError);
    await expect(s.putReplayResult({ ...r, usd: -1 })).rejects.toBeInstanceOf(StoreInputError);
    expect(await s.replayResults('nope')).toEqual([]);
  });

  it('replay candidates: the merged items of the window, newest first, with brief, start and merge commit', async () => {
    const merged: { key: string; briefId: string }[] = [];
    for (let k = 0; k < 3; k += 1) {
      const { item, run } = await queuedRun(s);
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      await s.moveRun(run.id, {
        from: 'running',
        to: 'waiting',
        waitKind: 'review',
        expiresAt: new Date(Date.now() + 86_400_000),
        actor: 'service',
        item: { from: 'running', to: 'in_review' },
      });
      await s.tx(async (q) => {
        await q.appendLog({
          event: 'merge.decision',
          data: { tier: 'full-review', merged: true, check: 'merged', mergeSha: 'c'.repeat(40) },
          workItemId: item.id,
          runId: run.id,
          stepId: null,
          decision: 'ok',
          reason: null,
          actor: 'service',
        });
        await q.moveRun(run.id, {
          from: 'waiting',
          to: 'done',
          actor: 'service',
          item: { from: 'in_review', to: 'merged' },
        });
      });
      merged.push({ key: item.key, briefId: run.briefId });
    }
    const rows = await s.replayCandidates({ since: new Date(Date.now() - 86_400_000), limit: 2 });
    expect(rows).toEqual(
      [merged[2], merged[1]].map((m) => ({
        key: m?.key,
        app: 'my-app',
        agent: 'core:implementer',
        mergedAt: expect.any(Date),
        private: false,
        cancelled: false,
        briefId: m?.briefId,
        appCommit: SHA,
        mergeCommit: 'c'.repeat(40),
        mergedFiles: [],
      })),
    );
    expect(await s.replayCandidates({ since: new Date(Date.now() + 86_400_000), limit: 10 })).toEqual([]);
  });

  // ---- the no-owner rule's activity (inv-75) ----

  it('ownerActivity: merges and accepts by persons, opaque, oldest first; service, strangers and the forgotten never', async () => {
    const [{ now: since }] = (await admin<{ now: Date }>('SELECT now() AS now')) as [{ now: Date }];
    const known = (await s.personId(OWNER)).id;
    const person = (await s.personId(6001)).id;
    const gone = (await s.personId(6002)).id;
    const row = (event: 'merge.decision' | 'brief.accepted', actor: string, merged = true) =>
      s.appendLog(
        event === 'merge.decision'
          ? {
              event,
              data: { tier: 'full-review', merged, check: merged ? 'merged' : 'checks-not-green', mergeSha: null },
              workItemId: null,
              runId: null,
              stepId: null,
              decision: 'ok',
              reason: null,
              actor: actor as never,
            }
          : {
              event,
              data: { briefId: randomUUID(), version: 1, sha256: 'b'.repeat(64), acceptorId: OWNER },
              workItemId: null,
              runId: null,
              stepId: null,
              decision: 'ok',
              reason: null,
              actor: actor as never,
            },
      );
    await row('merge.decision', 'service');
    await row('merge.decision', `person:${person}@cli`);
    await row('merge.decision', `person:${person}`, false);
    await row('brief.accepted', `owner:${OWNER}@slack`);
    await row('merge.decision', 'forge:99999');
    await row('brief.accepted', `person:${gone}@mcp`);
    await s.forgetPerson(gone);
    const acts = await s.ownerActivity(since);
    expect(acts.map((a) => [a.person, a.kind])).toEqual([
      [person, 'merge'],
      [known, 'brief-accept'],
    ]);
    expect(acts.every((a) => a.at instanceof Date && a.at >= since)).toBe(true);
    expect(await s.ownerActivity(new Date(Date.now() + 60_000))).toEqual([]);
  });

  // ---- people (3.5, C7) ----

  it('personId: one opaque ID per forge ID under concurrent first use, with one person.created', async () => {
    const before = await admin<{ n: string }>(`SELECT count(*) AS n FROM run_log WHERE event = 'person.created'`);
    const ids = await Promise.all([s.personId(7001), other.personId(7001), s.personId(7001), other.personId(7001)]);
    expect(new Set(ids.map((i) => i.id)).size).toBe(1);
    expect(ids.filter((i) => i.created)).toHaveLength(1);
    const after = await admin<{ n: string }>(`SELECT count(*) AS n FROM run_log WHERE event = 'person.created'`);
    expect(Number(after[0]?.n) - Number(before[0]?.n)).toBe(1);
    expect(await s.forgeIdOf(ids[0]?.id as string)).toBe(7001);
    expect(await s.forgeIdOf(randomUUID())).toBeNull();
    expect(await s.forgeIdOf('alice')).toBeNull();
    for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(s.personId(bad)).rejects.toBeInstanceOf(StoreInputError);
    }
  });

  it('knownPersonId reads an existing opaque ID and never creates one', async () => {
    const count = async () =>
      Number(
        (await admin<{ n: string }>(`SELECT count(*) AS n FROM run_log WHERE event = 'person.created'`))[0]?.n ?? 0,
      );
    const links = async () => Number((await admin<{ n: string }>('SELECT count(*) AS n FROM person_ids'))[0]?.n ?? 0);
    const before = { created: await count(), links: await links() };
    expect(await s.knownPersonId(7101)).toBeNull();
    for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(await s.knownPersonId(bad)).toBeNull();
    expect({ created: await count(), links: await links() }).toEqual(before);
    const { id } = await s.personId(7101);
    expect(await s.knownPersonId(7101)).toBe(id);
    expect(await s.forgetPerson(id)).toBe(true);
    expect(await s.knownPersonId(7101)).toBeNull();
  });

  it('forgetPerson drops the link row and the requester, writes person.forgotten, and leaves every log row', async () => {
    const id = (await s.personId(8001)).id;
    const put = await s.putItemRef({
      key: 'GH-81',
      trackerId: '9081',
      app: 'my-app',
      gated: false,
      eventKind: null,
      requester: id,
      actor: `person:${id}@cli`,
    });
    await s.appendLog({
      event: 'merge.decision',
      data: { tier: 'full-review', merged: true, check: 'merged', mergeSha: null },
      workItemId: put.ref.workItemId,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: `person:${id}`,
    });
    const named = `SELECT id, actor, data FROM run_log WHERE actor LIKE '%' || $1 || '%' OR data::text LIKE '%' || $1 || '%' ORDER BY id`;
    const rowsBefore = await admin<{ id: string }>(named, [id]);
    expect(rowsBefore).toHaveLength(2);
    const total = await admin<{ n: string }>('SELECT count(*) AS n FROM run_log');

    expect(await s.forgetPerson(id)).toBe(true);
    expect(await s.forgeIdOf(id)).toBeNull();
    expect((await s.itemRef('GH-81'))?.requester).toBeNull();
    expect(await admin(named, [id])).toEqual(rowsBefore.map((r) => ({ ...r })));
    const after = await admin<{ n: string }>('SELECT count(*) AS n FROM run_log');
    expect(Number(after[0]?.n)).toBe(Number(total[0]?.n) + 1);
    const last = await admin<{ event: string; actor: string; data: unknown; work_item_id: string | null }>(
      'SELECT event, actor, data, work_item_id FROM run_log ORDER BY id DESC LIMIT 1',
    );
    expect(last).toEqual([{ event: 'person.forgotten', actor: 'service', data: {}, work_item_id: null }]);
    // Forgetting again, or an unknown ID, writes nothing.
    expect(await s.forgetPerson(id)).toBe(false);
    expect(await s.forgetPerson('not-a-uuid')).toBe(false);
    expect(Number((await admin<{ n: string }>('SELECT count(*) AS n FROM run_log'))[0]?.n)).toBe(Number(after[0]?.n));
    // The same forge ID coming back is a new person.
    expect((await s.personId(8001)).id).not.toBe(id);
  });

  it('a v0.7 item gets the opaque requester when its person has a link row', async () => {
    const owner = (await s.personId(OWNER)).id;
    const item = await createLegacyItem(db, s);
    expect(item.requester).toBe(owner);
    expect((await s.itemRef(item.key))?.requester).toBe(owner);
  });

  // ---- operations facts (3.1, 3.6) ----

  it('setOpsState sets only what is given; a dump goes with its name and counts', async () => {
    expect(await s.getFactoryState()).not.toHaveProperty('restoreCheckedAt');
    const checked = new Date('2026-12-01T03:00:00Z');
    await s.setOpsState({ restoreCheckedAt: checked });
    const dumpAt = new Date('2026-12-01T02:30:00Z');
    await s.setOpsState({
      lastDump: { at: dumpAt, name: 'asf-20261201T023000Z.dump.age', counts: { runs: 3, run_log: 40 } },
    });
    await s.setOpsState({ lastOfferedRelease: '0.8.1', offeredAt: dumpAt });
    await s.setOpsState({});
    expect(await s.getFactoryState()).toMatchObject({
      restoreCheckedAt: checked,
      lastDumpAt: dumpAt,
      lastDumpName: 'asf-20261201T023000Z.dump.age',
      lastDumpCounts: { runs: 3, run_log: 40 },
      lastOfferedRelease: '0.8.1',
      offeredAt: dumpAt,
    });
    for (const bad of [
      { lastOfferedRelease: '0.9.0' },
      { offeredAt: dumpAt },
      { lastOfferedRelease: 'latest', offeredAt: dumpAt },
      { lastDump: { at: dumpAt, name: '../x', counts: {} } },
      { lastDump: { at: dumpAt, name: 'ok.age', counts: { runs: -1 } } },
      { lastDump: { at: dumpAt, name: 'ok.age', counts: { 'Bad Table': 1 } } },
      { restoreCheckedAt: new Date('nope') },
    ]) {
      await expect(s.setOpsState(bad as never)).rejects.toBeInstanceOf(StoreInputError);
    }
    expect((await s.getFactoryState()).lastOfferedRelease).toBe('0.8.1');
    // Decision 63: the update bot's pull request offers an image digest.
    const digest = `sha256:${'ab'.repeat(32)}`;
    await s.setOpsState({ lastOfferedRelease: digest, offeredAt: dumpAt });
    expect((await s.getFactoryState()).lastOfferedRelease).toBe(digest);
    await expect(s.setOpsState({ lastOfferedRelease: 'sha256:abc', offeredAt: dumpAt })).rejects.toBeInstanceOf(
      StoreInputError,
    );
  });
});

// Its own database: the queued event run must not be claimed by the replay cases above.
describe.skipIf(!baseUrl)('event items (3.6, decision 50; request V8-4 §1)', () => {
  let db: TestDb;
  let s: Store;
  beforeAll(async () => {
    db = await freshDatabase('launch_event');
    s = await db.store();
  }, 60_000);
  afterAll(async () => {
    await db?.drop();
  });

  it("acceptEventBrief queues an event item's run with no person, on its kind; any other item is refused", async () => {
    const { ref } = await s.putItemRef({
      key: 'GH-91',
      trackerId: '9091',
      app: 'my-app',
      gated: false,
      eventKind: 'ci-failure',
      requester: null,
      actor: 'service',
    });
    const draft = await s.insertDraftBrief({
      workItemId: ref.workItemId,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 7 * DAY),
      actor: 'service',
    });
    const item = await s.getWorkItem(ref.workItemId);
    if (!item) throw new Error('fixture');
    const r = await s.acceptEventBrief({
      briefId: draft.id,
      sha256: draft.sha256,
      at: new Date(),
      run: { ...newRun(item), lane: 'maintenance', agent: 'core:sre' },
      actor: 'service',
    });
    expect(r.run).toMatchObject({ trigger: 'ci-failure', lane: 'maintenance', state: 'queued' });
    expect(r.brief).toMatchObject({ status: 'accepted', acceptedBy: null });
    const rows = await s.listLog({ workItemId: ref.workItemId, limit: 20 });
    expect(rows.find((e) => e.event === 'brief.accepted')?.data).toMatchObject({ acceptorId: null });

    // A person's item is never accepted by no one: refused in the store and by the database.
    const person = await createItem(s);
    const pd = await s.insertDraftBrief({
      workItemId: person.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 7 * DAY),
      actor: ACTOR,
    });
    await expect(
      s.acceptEventBrief({ briefId: pd.id, sha256: pd.sha256, at: new Date(), run: newRun(person), actor: 'service' }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    await withAdmin(db.url, async (c) => {
      await expect(
        c.query("UPDATE briefs SET status = 'accepted', accepted_at = now() WHERE id = $1", [pd.id]),
      ).rejects.toThrow(/accepted by no person/);
    });
  });
});
