// v0.8 launch queries (plan-v0.8 §5 `store.ts`, §6; migrations/20261207000000000_launch.sql): the
// tracker door's item refs and poll cursor, replay sets, runs and results, the no-owner rule's
// activity, the opaque person IDs and forgetting, and the install's operations facts. Nothing here
// reads or writes item text (inv-70): an item ref is key, tracker ID, app, gate and event kind.
import {
  AppNameSchema,
  EVENT_KINDS,
  type EventKind,
  type ExportCandidate,
  ITEM_STATES,
  type ItemRef,
  type ItemState,
  isDumpName,
  type LaunchStore,
  type LogEntryInput,
  type NewReplayRun,
  type OpsStatePatch,
  type OwnerActivity,
  PersonIdSchema,
  type PutItemRef,
  REPLAY_END_REASONS,
  REPLAY_OUTCOMES,
  // AU-1
  REQUEST_ORIGINS,
  type ReplayCandidateRow,
  type ReplayEndReason,
  type ReplayPlanRecord,
  RunnerNameSchema,
  type RunState,
  type ServiceExclusion,
  SPEND_NOTES,
  StoreConflictError,
  type StoredReplayResult,
  type StoredReplaySet,
  WorkItemKeySchema,
} from '@asf/api';
import type { Db, Row } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';

/** The launch queries bound to `db`. */
export function launchQueries(db: Db): LaunchStore {
  return {
    mapLegacyItem: (i) => mapLegacyItem(db, i),
    exportCandidates: (states) => exportCandidates(db, states),
    itemRef: (key) => itemRef(db, key),
    itemRefByTrackerId: (trackerId) => itemRefByTrackerId(db, trackerId),
    putItemRef: (i) => putItemRef(db, i),
    trackerCursor: () => trackerCursor(db),
    setTrackerCursor: (cursor) => setTrackerCursor(db, cursor),
    replayCandidates: (i) => replayCandidates(db, i),
    putReplaySet: (plan, excluded) => putReplaySet(db, plan, excluded),
    getReplaySet: (setId) => getReplaySet(db, setId),
    openReplaySets: () => openReplaySets(db),
    endReplaySet: (setId, reason, at) => endReplaySet(db, setId, reason, at),
    createReplayRun: (r) => createReplayRun(db, r),
    replayRunsOf: (setId) => replayRunsOf(db, setId),
    endReplayRun: (runId, state) => endReplayRun(db, runId, state),
    putReplayResult: (r) => putReplayResult(db, r),
    replayResults: (setId) => replayResults(db, setId),
    ownerActivity: (since) => ownerActivity(db, since),
    personId: (forgeId) => personId(db, forgeId),
    forgeIdOf: (opaqueId) => forgeIdOf(db, opaqueId),
    knownPersonId: (forgeId) => knownPersonId(db, forgeId),
    forgetPerson: (opaqueId) => forgetPerson(db, opaqueId),
    setOpsState: (p) => setOpsState(db, p),
  };
}

// ---- value checks (the migration's CHECKs, refused here first with a code) ----

/** `work_items.tracker_id`'s CHECK. */
const TRACKER_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** `tracker_cursor.cursor`'s CHECK: 1 to 512 printable ASCII characters. */
const CURSOR = /^[ -~]{1,512}$/;
const SET_ID = /^[0-9a-f]{64}$/;
/** Decision 63: an offered release is a release name or the offered image's digest (the update bot's pull request). */
const OFFERED = /^(?:[0-9]+\.[0-9]+\.[0-9]+|sha256:[0-9a-f]{64})$/;
/** A table name in a dump's row counts. */
const TABLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const MAX_DUMP_TABLES = 256;

const isKey = (k: unknown): k is string => typeof k === 'string' && WorkItemKeySchema.safeParse(k).success;
const isPerson = (p: unknown): p is string => typeof p === 'string' && PersonIdSchema.safeParse(p).success;
const isDate = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());

// ---- item refs (3.2, inv-70, inv-71) ----

const REF_COLUMNS = 'id, key, tracker_id, tracker_key, app, gated, event_kind, requester';

function toItemRef(r: Row): ItemRef {
  return {
    workItemId: String(r.id),
    key: String(r.key),
    trackerId: r.tracker_id === null || r.tracker_id === undefined ? null : String(r.tracker_id),
    trackerKey: r.tracker_key === null || r.tracker_key === undefined ? null : String(r.tracker_key),
    app: String(r.app),
    gated: r.gated === true,
    eventKind: (r.event_kind ?? null) as EventKind | null,
    requester: r.requester === null || r.requester === undefined ? null : String(r.requester),
  };
}

/**
 * The export's read (Ring 0's migration). It names no column V8-14's `request_text_out` drops: the
 * request text is joined through the row's JSON (`request_text_id` is there before that migration
 * and absent after), so one query serves the export on either schema.
 */
export async function exportCandidates(db: Db, states: readonly ItemState[]): Promise<ExportCandidate[]> {
  const wanted = states.filter((s) => (ITEM_STATES as readonly string[]).includes(s));
  if (wanted.length === 0) return [];
  const rows = await db.query(
    `SELECT w.id, w.key, w.app, w.origin, w.requester_id, w.private, w.tracker_id, t.body AS request_text
       FROM work_items w
       LEFT JOIN run_text t ON t.id::text = (to_jsonb(w) ->> 'request_text_id') AND t.expires_at > now()
      WHERE w.state = ANY($1::text[])
      ORDER BY w.created_at, length(w.key), w.key`,
    [wanted],
  );
  return rows.map((r) => ({
    workItemId: String(r.id),
    key: String(r.key),
    app: String(r.app),
    origin: r.origin === 'agent' ? 'agent' : 'person',
    requesterId: r.requester_id === null || r.requester_id === undefined ? null : Number(r.requester_id),
    private: r.private === true,
    trackerId: r.tracker_id === null || r.tracker_id === undefined ? null : String(r.tracker_id),
    requestText: typeof r.request_text === 'string' ? r.request_text : null,
  }));
}

/**
 * By key, or by the tracker key of a Ring 0 item (`tracker_key`): an exported item keeps its
 * `ASF-n` key, which is the ref's `key` either way (its branches and log rows name it).
 */
export async function itemRef(db: Db, key: string): Promise<ItemRef | null> {
  if (!isKey(key)) return null;
  const rows = await db.query(
    `SELECT ${REF_COLUMNS} FROM work_items WHERE key = $1 OR tracker_key = $1 ORDER BY key = $1 DESC LIMIT 1`,
    [key],
  );
  return rows[0] ? toItemRef(rows[0]) : null;
}

/**
 * Sets an open Ring 0 item's tracker ID and tracker key, once. Idempotent for the same mapping;
 * any other (the item moved, already mapped elsewhere, the tracker key taken as an item key, the
 * tracker ID held) is a conflict and writes nothing.
 */
export async function mapLegacyItem(
  db: Db,
  i: { workItemId: string; legacyKey: string; key: string; trackerId: string },
): Promise<void> {
  if (!isKey(i.legacyKey) || !isKey(i.key)) throw new StoreInputError('item', 'an item key is <prefix>-<n>');
  if (typeof i.trackerId !== 'string' || !TRACKER_ID.test(i.trackerId)) {
    throw new StoreInputError('item', 'a tracker ID is 1 to 64 of [A-Za-z0-9_-]');
  }
  if (!isUuid(i.workItemId)) throw new StoreConflictError('not-found', 'work item not found');
  await db.atomic(async (t) => {
    const rows = await t.query<{ key: string; tracker_id: string | null; tracker_key: string | null }>(
      'SELECT key, tracker_id, tracker_key FROM work_items WHERE id = $1 FOR UPDATE',
      [i.workItemId],
    );
    const row = rows[0];
    if (!row) throw new StoreConflictError('not-found', 'work item not found');
    if (row.key !== i.legacyKey) throw new StoreConflictError('state', 'the item has another key');
    const trackerKey = i.key === row.key ? null : i.key;
    if (row.tracker_id !== null) {
      if (row.tracker_id === i.trackerId && row.tracker_key === trackerKey) return;
      throw new StoreConflictError('state', 'the item is already mapped');
    }
    if (trackerKey !== null) {
      const taken = await t.query('SELECT 1 FROM work_items WHERE key = $1', [trackerKey]);
      if (taken[0]) throw new StoreConflictError('state', 'the tracker key is another item’s key');
    }
    await t.query('UPDATE work_items SET tracker_id = $2, tracker_key = $3, updated_at = now() WHERE id = $1', [
      i.workItemId,
      i.trackerId,
      trackerKey,
    ]);
  });
}

export async function itemRefByTrackerId(db: Db, trackerId: string): Promise<ItemRef | null> {
  if (typeof trackerId !== 'string' || !TRACKER_ID.test(trackerId)) return null;
  const rows = await db.query(`SELECT ${REF_COLUMNS} FROM work_items WHERE tracker_id = $1`, [trackerId]);
  return rows[0] ? toItemRef(rows[0]) : null;
}

function checkPutItemRef(i: PutItemRef): void {
  if (!isKey(i.key)) throw new StoreInputError('item', 'an item key is <prefix>-<n>');
  if (typeof i.trackerId !== 'string' || !TRACKER_ID.test(i.trackerId)) {
    throw new StoreInputError('item', 'a tracker ID is 1 to 64 of [A-Za-z0-9_-]');
  }
  if (!AppNameSchema.safeParse(i.app).success) throw new StoreInputError('item', 'app name refused');
  if (typeof i.gated !== 'boolean') throw new StoreInputError('item', 'gated is a boolean');
  if (i.eventKind !== null && !(EVENT_KINDS as readonly string[]).includes(i.eventKind)) {
    throw new StoreInputError('item', 'unknown event kind');
  }
  if (i.requester !== null && !isPerson(i.requester)) {
    throw new StoreInputError('item', 'a requester is an opaque person ID');
  }
  // `work_items_event_plain`: an event item is the service's, from fixed fields (decision 50).
  if (i.eventKind !== null && (i.requester !== null || i.gated)) {
    throw new StoreInputError('item', 'an event item has no requester and is not gated');
  }
  const forgeId = i.requesterId ?? null;
  if (forgeId !== null && !(Number.isSafeInteger(forgeId) && forgeId > 0)) {
    throw new StoreInputError('item', 'a requester forge ID is a positive integer');
  }
  // A door's item names its person; a polled (gated) or event item has none until a member accepts.
  if (forgeId !== null && (i.gated || i.eventKind !== null || i.requester === null)) {
    throw new StoreInputError('item', "only a door's item, with its opaque requester, has a forge requester");
  }
  // AU-1: a known code, and never an owner's origin on a gated or event item (fail closed).
  const origin = i.requestOrigin ?? null;
  if (origin !== null && !(REQUEST_ORIGINS as readonly string[]).includes(origin)) {
    throw new StoreInputError('item', 'unknown request origin');
  }
  if (origin !== null && origin !== 'other' && (i.gated || i.eventKind !== null)) {
    throw new StoreInputError('item', 'a gated or event item has the origin other');
  }
}

/**
 * Inserts the ref (state `created`, `item.created` in the same transaction) or, when the key is
 * already recorded with this tracker ID, returns it, raising `gated` if asked (never lowering it).
 * Concurrent calls for one item insert one row (`ON CONFLICT DO NOTHING`, then a read). A key held
 * by another tracker ID or by an untracked item, or a tracker ID held under another key, is a
 * conflict: nothing is written.
 */
export async function putItemRef(db: Db, i: PutItemRef): Promise<{ ref: ItemRef; created: boolean }> {
  checkPutItemRef(i);
  return db.atomic(async (t) => {
    // A Ring 0 item already answers to this key through its mapping: never a second item for it.
    const mapped = await t.query<{ tracker_id: string }>('SELECT tracker_id FROM work_items WHERE tracker_key = $1', [
      i.key,
    ]);
    if (mapped[0] && mapped[0].tracker_id !== i.trackerId) {
      throw new StoreConflictError('state', 'the key or the tracker ID is held by another item');
    }
    const inserted = await t.query(
      `INSERT INTO work_items (key, app, tracker_id, gated, event_kind, requester, requester_id, requester_kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING ${REF_COLUMNS}`,
      // AU-1: `requester_kind` on a new row only (an existing row keeps what it has).
      [i.key, i.app, i.trackerId, i.gated, i.eventKind, i.requester, i.requesterId ?? null, i.requestOrigin ?? null],
    );
    if (inserted[0]) {
      const ref = toItemRef(inserted[0]);
      // The requester is opaque, or null: a bot's issue, an event item.
      await appendLog(t, {
        event: 'item.created',
        data: { key: ref.key, app: ref.app, requesterId: ref.requester },
        workItemId: ref.workItemId,
        runId: null,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: i.actor,
      });
      return { ref, created: true };
    }
    const rows = await t.query(
      `SELECT ${REF_COLUMNS} FROM work_items WHERE key = $1 OR tracker_key = $1 ORDER BY key = $1 DESC LIMIT 1 FOR UPDATE`,
      [i.key],
    );
    const held = rows[0] ? toItemRef(rows[0]) : null;
    if (!held || held.trackerId !== i.trackerId) {
      throw new StoreConflictError('state', 'the key or the tracker ID is held by another item');
    }
    if (i.gated && !held.gated) {
      await t.query('UPDATE work_items SET gated = true, updated_at = now() WHERE id = $1', [held.workItemId]);
      return { ref: { ...held, gated: true }, created: false };
    }
    return { ref: held, created: false };
  });
}

// ---- the poll's cursor ----

export async function trackerCursor(db: Db): Promise<string | null> {
  const rows = await db.query<{ cursor: string }>('SELECT cursor FROM tracker_cursor WHERE id = 1');
  return rows[0]?.cursor ?? null;
}

export async function setTrackerCursor(db: Db, cursor: string): Promise<void> {
  if (typeof cursor !== 'string' || !CURSOR.test(cursor)) {
    throw new StoreInputError('tracker', 'a cursor is 1 to 512 printable ASCII characters');
  }
  await db.query(
    `INSERT INTO tracker_cursor (id, cursor) VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now()`,
    [cursor],
  );
}

// ---- replay (3.6, inv-80) ----

const MAX_CANDIDATES = 1000;

/**
 * The merged items of the window: one row per item, at its `merge.decision {merged: true}` row
 * (the service's merge or one found by hand), with the merging run's agent, start commit and brief
 * (null unless that brief is the accepted one), newest first. `mergedFiles` is empty: the store
 * holds no changed-path list (a path list is not kept at merge; the merge commit is), so the replay
 * module reads them from the mirror at `mergeCommit` (notes/V8-1.md, request V8-1 §3).
 */
export async function replayCandidates(db: Db, i: { since: Date; limit: number }): Promise<ReplayCandidateRow[]> {
  if (!isDate(i.since)) throw new StoreInputError('replay', 'since must be a valid date');
  const limit = Number.isSafeInteger(i.limit) ? Math.max(1, Math.min(i.limit, MAX_CANDIDATES)) : MAX_CANDIDATES;
  const rows = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (w.id) w.key, w.app, r.agent, m.at AS merged_at, coalesce(w.private, false) AS private,
              w.state = 'cancelled' AS cancelled,
              CASE WHEN b.status = 'accepted' THEN r.brief_id END AS brief_id,
              r.app_commit, m.data ->> 'mergeSha' AS merge_commit, m.id AS log_id
         FROM run_log m
         JOIN runs r ON r.id = m.run_id
         JOIN work_items w ON w.id = r.work_item_id
         LEFT JOIN briefs b ON b.id = r.brief_id
        WHERE m.event = 'merge.decision' AND m.data ->> 'merged' = 'true' AND m.at >= $1
        ORDER BY w.id, m.at DESC, m.id DESC
     ) c
     ORDER BY c.merged_at DESC, c.log_id DESC
     LIMIT $2`,
    [i.since, limit],
  );
  return rows.map((r) => ({
    key: String(r.key),
    app: String(r.app),
    agent: String(r.agent),
    mergedAt: r.merged_at instanceof Date ? r.merged_at : new Date(String(r.merged_at)),
    private: r.private === true,
    cancelled: r.cancelled === true,
    briefId: r.brief_id === null || r.brief_id === undefined ? null : String(r.brief_id),
    appCommit: r.app_commit === null || r.app_commit === undefined ? null : String(r.app_commit),
    mergeCommit: r.merge_commit === null || r.merge_commit === undefined ? null : String(r.merge_commit),
    mergedFiles: [],
  }));
}

function checkExclusions(excluded: readonly ServiceExclusion[]): ServiceExclusion[] {
  if (!Array.isArray(excluded)) throw new StoreInputError('replay', 'serviceExcluded is a list');
  return excluded.map((e) => {
    if (!isKey(e?.key) || (e.reason !== 'unknown-app' && e.reason !== 'no-build-brief')) {
      throw new StoreInputError('replay', 'a service exclusion is a key and a known reason');
    }
    return { key: e.key, reason: e.reason };
  });
}

function checkPlan(plan: ReplayPlanRecord): void {
  if (plan === null || typeof plan !== 'object') throw new StoreInputError('replay', 'a plan is an object');
  if (typeof plan.setId !== 'string' || !SET_ID.test(plan.setId)) {
    throw new StoreInputError('replay', 'a set ID is 64 hex digits');
  }
  if (!RunnerNameSchema.safeParse(plan.runner).success || !RunnerNameSchema.safeParse(plan.incumbent).success) {
    throw new StoreInputError('replay', 'runner names refused');
  }
  if (typeof plan.fixedAt !== 'string' || Number.isNaN(Date.parse(plan.fixedAt))) {
    throw new StoreInputError('replay', 'fixedAt is an ISO time');
  }
}

/**
 * Stores the whole plan once (`replay_sets.plan`). jsonb keeps the values, not the key order; the
 * replay module re-hashes the plan with `canonicalJson` on every read, so a read is exact.
 */
export async function putReplaySet(
  db: Db,
  plan: ReplayPlanRecord,
  serviceExcluded: readonly ServiceExclusion[],
): Promise<{ created: boolean }> {
  checkPlan(plan);
  const excluded = checkExclusions(serviceExcluded);
  const rows = await db.query(
    `INSERT INTO replay_sets (id, runner, incumbent, fixed_at, plan, service_excluded)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [plan.setId, plan.runner, plan.incumbent, new Date(plan.fixedAt), JSON.stringify(plan), JSON.stringify(excluded)],
  );
  return { created: rows.length === 1 };
}

const SET_COLUMNS = 'plan, service_excluded, ended_at, ended';

function toStoredSet(r: Row): StoredReplaySet {
  return {
    plan: r.plan as ReplayPlanRecord,
    serviceExcluded: (Array.isArray(r.service_excluded) ? r.service_excluded : []) as ServiceExclusion[],
    endedAt: r.ended_at === null || r.ended_at === undefined ? null : new Date(r.ended_at as Date),
    ended: (r.ended ?? null) as ReplayEndReason | null,
  };
}

export async function getReplaySet(db: Db, setId: string): Promise<StoredReplaySet | null> {
  if (typeof setId !== 'string' || !SET_ID.test(setId)) return null;
  const rows = await db.query(`SELECT ${SET_COLUMNS} FROM replay_sets WHERE id = $1`, [setId]);
  return rows[0] ? toStoredSet(rows[0]) : null;
}

export async function openReplaySets(db: Db): Promise<StoredReplaySet[]> {
  const rows = await db.query(`SELECT ${SET_COLUMNS} FROM replay_sets WHERE ended IS NULL ORDER BY fixed_at, id`);
  return rows.map(toStoredSet);
}

/** The first end is kept (the trigger `replay_sets_fixed` refuses a second); an unknown set is a no-op. */
export async function endReplaySet(db: Db, setId: string, reason: ReplayEndReason, at: Date): Promise<void> {
  if (!(REPLAY_END_REASONS as readonly string[]).includes(reason)) {
    throw new StoreInputError('replay', 'unknown end reason');
  }
  if (!isDate(at)) throw new StoreInputError('replay', 'at must be a valid date');
  if (typeof setId !== 'string' || !SET_ID.test(setId)) return;
  await db.query('UPDATE replay_sets SET ended = $2, ended_at = $3 WHERE id = $1 AND ended IS NULL', [
    setId,
    reason,
    at,
  ]);
}

/**
 * What a replay run's row records beyond `NewReplayRun` (request V8-1 §2): until api's shape names
 * them, the factory commit is the applied one (`factory_state.applied_commit`; none applied: refused)
 * and the delivered isolation and egress the weakest values, so a row never claims more than it
 * knows. The executor fixes the run's meter facts at its step start (`setRunMeter`), as for live runs.
 */
type NewReplayRunRow = Omit<NewReplayRun, 'factoryCommit' | 'isolationDelivered' | 'egressDelivered'> &
  Partial<Pick<NewReplayRun, 'factoryCommit' | 'isolationDelivered' | 'egressDelivered'>>;

/**
 * The replay run's row: trigger `replay`, state `running` (no claim ever takes it), no item, brief
 * or branch (`runs_replay_form`), start class `background` (inv-80: it waits behind live work and
 * is the first held at 80% of the month), the runner's route, tier, model and harness, and on
 * `seat` its spend note (`runs_spend_note_seat`). One row per (set, plan run): a repeat is null.
 */
export async function createReplayRun(db: Db, r: NewReplayRunRow): Promise<{ runId: string } | null> {
  if (typeof r.setId !== 'string' || !SET_ID.test(r.setId)) throw new StoreInputError('replay', 'set ID refused');
  if (typeof r.planRunId !== 'string' || !r.planRunId.startsWith(`${r.setId.slice(0, 16)}:`)) {
    throw new StoreInputError('replay', 'a plan run ID starts with its set');
  }
  const runner = r.runner;
  if (runner === null || typeof runner !== 'object')
    throw new StoreInputError('replay', 'a replay run names its runner');
  return db.atomic(async (t) => {
    const state = await t.query<{ applied_commit: string | null }>(
      'SELECT applied_commit FROM factory_state WHERE id = 1',
    );
    const factoryCommit = r.factoryCommit ?? state[0]?.applied_commit ?? null;
    if (factoryCommit === null) throw new StoreConflictError('state', 'no applied configuration to replay under');
    const rows = await t.query<{ id: string }>(
      `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
         harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class,
         replay_set_id, replay_plan_run_id)
       VALUES ($1, $2, $3, 'replay', 'running', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'background', $14, $15)
       ON CONFLICT (replay_set_id, replay_plan_run_id) WHERE trigger = 'replay' DO NOTHING
       RETURNING id`,
      [
        r.app,
        r.lane,
        r.agent,
        runner.route,
        runner.route === 'seat' ? SPEND_NOTES[0] : null,
        r.isolationDelivered ?? 'poc-vm',
        r.egressDelivered ?? 'open',
        runner.harness?.type,
        runner.harness?.version,
        runner.modelTier,
        runner.modelId,
        factoryCommit,
        r.appCommit,
        r.setId,
        r.planRunId,
      ],
    );
    return rows[0] ? { runId: String(rows[0].id) } : null;
  });
}

export async function replayRunsOf(
  db: Db,
  setId: string,
): Promise<{ planRunId: string; runId: string; state: RunState }[]> {
  if (typeof setId !== 'string' || !SET_ID.test(setId)) return [];
  const rows = await db.query<{ replay_plan_run_id: string; id: string; state: RunState }>(
    `SELECT replay_plan_run_id, id, state FROM runs
     WHERE trigger = 'replay' AND replay_set_id = $1 ORDER BY created_at, id`,
    [setId],
  );
  return rows.map((r) => ({ planRunId: r.replay_plan_run_id, runId: String(r.id), state: r.state }));
}

/**
 * Ends a `running` replay run (a no-op for any other row). A failed replay run is one that never
 * reached the grader (a start refusal, a kill, a crash: its result is `infra`), so its reason is
 * `interrupted`; the outcome itself is in `replay_results`. No `run.transition` row: a replay run
 * is never a live run, and v0.4's counts over that event stay live work only.
 */
export async function endReplayRun(db: Db, runId: string, state: 'done' | 'failed'): Promise<void> {
  if (state !== 'done' && state !== 'failed') throw new StoreInputError('replay', 'a replay run ends done or failed');
  if (!isUuid(runId)) return;
  await db.query(
    `UPDATE runs SET state = $2, reason = CASE WHEN $2 = 'failed' THEN 'interrupted' END
     WHERE id = $1 AND trigger = 'replay' AND state = 'running'`,
    [runId, state],
  );
}

function checkResult(r: StoredReplayResult): void {
  if (typeof r.setId !== 'string' || !SET_ID.test(r.setId)) throw new StoreInputError('replay', 'set ID refused');
  if (typeof r.planRunId !== 'string' || !r.planRunId.startsWith(`${r.setId.slice(0, 16)}:`)) {
    throw new StoreInputError('replay', 'a plan run ID starts with its set');
  }
  if (!isUuid(r.runId)) throw new StoreInputError('replay', 'run ID refused');
  if (!isKey(r.key) || !RunnerNameSchema.safeParse(r.runner).success) {
    throw new StoreInputError('replay', 'key or runner refused');
  }
  if (r.n !== 1 && r.n !== 2 && r.n !== 3) throw new StoreInputError('replay', 'n is 1, 2 or 3');
  if (!(REPLAY_OUTCOMES as readonly string[]).includes(r.outcome))
    throw new StoreInputError('replay', 'unknown outcome');
  if (typeof r.usd !== 'number' || !Number.isFinite(r.usd) || r.usd < 0 || r.usd >= 1e6) {
    throw new StoreInputError('replay', 'usd is a non-negative amount');
  }
}

/**
 * Adds a graded run once (agents 4: only the grader writes these). The row must name its own
 * replay run: the `runs` row of this set and plan run ID, or nothing is written (not-found).
 */
export async function putReplayResult(db: Db, r: StoredReplayResult): Promise<{ added: boolean }> {
  checkResult(r);
  return db.atomic(async (t) => {
    const run = await t.query(
      `SELECT 1 FROM runs WHERE id = $1 AND trigger = 'replay' AND replay_set_id = $2 AND replay_plan_run_id = $3`,
      [r.runId, r.setId, r.planRunId],
    );
    if (!run[0]) throw new StoreConflictError('not-found', 'no replay run for this result');
    const rows = await t.query(
      `INSERT INTO replay_results (set_id, plan_run_id, run_id, item, runner, n, outcome, usd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::numeric) ON CONFLICT (set_id, plan_run_id) DO NOTHING RETURNING 1`,
      [r.setId, r.planRunId, r.runId, r.key, r.runner, r.n, r.outcome, r.usd.toFixed(6)],
    );
    return { added: rows.length === 1 };
  });
}

export async function replayResults(db: Db, setId: string): Promise<StoredReplayResult[]> {
  if (typeof setId !== 'string' || !SET_ID.test(setId)) return [];
  const rows = await db.query(
    `SELECT set_id, plan_run_id, run_id, item, runner, n, outcome, usd FROM replay_results
     WHERE set_id = $1 ORDER BY at, plan_run_id`,
    [setId],
  );
  return rows.map((r) => ({
    setId: String(r.set_id),
    planRunId: String(r.plan_run_id),
    runId: String(r.run_id),
    key: String(r.item),
    runner: String(r.runner),
    n: Number(r.n) as 1 | 2 | 3,
    outcome: r.outcome as StoredReplayResult['outcome'],
    usd: Number(r.usd),
  }));
}

// ---- the no-owner rule's activity (3.4, inv-75) ----

/**
 * Merges and brief accepts with a person actor since `since`, oldest first, as opaque IDs. A
 * `person:<id>` actor is read as is; the v0.7 forms (`owner:<forge id>@door`, `forge:<forge id>`),
 * still written until V8-8 moves the writers, are mapped through `person_ids`. Only a person who
 * still has a link row counts (a forgotten one names nobody); `service`, bots and anyone without a
 * row never appear.
 */
export async function ownerActivity(db: Db, since: Date): Promise<OwnerActivity[]> {
  if (!isDate(since)) throw new StoreInputError('person', 'since must be a valid date');
  const rows = await db.query<{ person: string; event: string; at: Date }>(
    `SELECT p.opaque_id AS person, l.event, l.at
       FROM run_log l
       JOIN person_ids p ON p.opaque_id::text = substring(l.actor from '^person:([0-9a-f-]{36})')
         OR p.forge_id = CASE WHEN l.actor ~ '^(owner|forge):[1-9][0-9]{0,17}(@|$)'
                              THEN substring(l.actor from '^(?:owner|forge):([0-9]+)')::bigint END
      WHERE l.at >= $1 AND l.actor <> 'service'
        AND ((l.event = 'merge.decision' AND l.data ->> 'merged' = 'true') OR l.event = 'brief.accepted')
      ORDER BY l.at, l.id`,
    [since],
  );
  return rows.map((r) => ({
    person: String(r.person),
    kind: r.event === 'brief.accepted' ? 'brief-accept' : 'merge',
    at: r.at instanceof Date ? r.at : new Date(String(r.at)),
  }));
}

// ---- people (3.5, C7) ----

/** `person.created` or `person.forgotten`: actor `service`, no data, no item, run or step. */
function personRow(event: 'person.created' | 'person.forgotten'): LogEntryInput {
  return {
    event,
    data: {},
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'info',
    reason: null,
    actor: 'service',
  };
}

/**
 * The opaque ID of a level-holder's forge ID, created on first use with `person.created` in the same
 * transaction. `ON CONFLICT DO NOTHING` makes concurrent first use one row: a second inserter waits
 * for the first's commit, inserts nothing, and its read (a new snapshot) sees that row.
 */
export async function personId(db: Db, forgeId: number): Promise<{ id: string; created: boolean }> {
  if (!Number.isSafeInteger(forgeId) || forgeId <= 0)
    throw new StoreInputError('person', 'a forge ID is a positive integer');
  return db.atomic(async (t) => {
    const ins = await t.query<{ id: string }>(
      'INSERT INTO person_ids (forge_id) VALUES ($1) ON CONFLICT (forge_id) DO NOTHING RETURNING opaque_id AS id',
      [forgeId],
    );
    if (ins[0]) {
      await appendLog(t, personRow('person.created'));
      return { id: String(ins[0].id), created: true };
    }
    const rows = await t.query<{ id: string }>('SELECT opaque_id AS id FROM person_ids WHERE forge_id = $1', [forgeId]);
    if (!rows[0]) throw new StoreConflictError('state', 'the person row was forgotten meanwhile');
    return { id: String(rows[0].id), created: false };
  });
}

/** The opaque ID of a forge ID that already has one; null otherwise. A plain read: nothing is created. */
export async function knownPersonId(db: Db, forgeId: number): Promise<string | null> {
  if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return null;
  const rows = await db.query<{ id: string }>('SELECT opaque_id AS id FROM person_ids WHERE forge_id = $1', [forgeId]);
  return rows[0] ? String(rows[0].id) : null;
}

export async function forgeIdOf(db: Db, opaqueId: string): Promise<number | null> {
  if (!isPerson(opaqueId)) return null;
  const rows = await db.query<{ forge_id: string }>('SELECT forge_id FROM person_ids WHERE opaque_id = $1', [opaqueId]);
  return rows[0] ? Number(rows[0].forge_id) : null;
}

/**
 * Deletes the link row (an item's `requester` goes NULL by its foreign key), clears that forge ID
 * from `work_items.requester_id` and `briefs.accepted_by` (V8-14; security review v0.8 finding 5:
 * no forge ID of a forgotten person stays in either table, or in a dump), and writes
 * `person.forgotten` (actor `service`, no data), in one transaction. The run log is not touched:
 * its text-free rows keep the opaque ID, which now names nobody, for their 12 months (C7).
 */
export async function forgetPerson(db: Db, opaqueId: string): Promise<boolean> {
  if (!isPerson(opaqueId)) return false;
  return db.atomic(async (t) => {
    const gone = await t.query<{ forge_id: string }>('DELETE FROM person_ids WHERE opaque_id = $1 RETURNING forge_id', [
      opaqueId,
    ]);
    if (!gone[0]) return false;
    const forgeId = gone[0].forge_id;
    await t.query('UPDATE work_items SET requester_id = NULL WHERE requester_id = $1', [forgeId]);
    await t.query('UPDATE briefs SET accepted_by = NULL WHERE accepted_by = $1', [forgeId]);
    await appendLog(t, personRow('person.forgotten'));
    return true;
  });
}

// ---- operations facts (3.1, 3.6) ----

function checkCounts(counts: unknown): Record<string, number> {
  if (counts === null || typeof counts !== 'object' || Array.isArray(counts)) {
    throw new StoreInputError('ops', 'dump counts are an object');
  }
  const entries = Object.entries(counts as Record<string, unknown>);
  if (entries.length > MAX_DUMP_TABLES) throw new StoreInputError('ops', 'too many tables in dump counts');
  const out: Record<string, number> = {};
  for (const [table, n] of entries) {
    if (!TABLE_NAME.test(table) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
      throw new StoreInputError('ops', 'dump counts are table names and row counts');
    }
    out[table] = n;
  }
  return out;
}

/** Sets only the fields given; a dump's three facts together, an offered release with its time. */
export async function setOpsState(db: Db, p: OpsStatePatch): Promise<void> {
  if (p === null || typeof p !== 'object') throw new StoreInputError('ops', 'a patch is an object');
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown, cast = '') => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (p.restoreCheckedAt !== undefined) {
    if (!isDate(p.restoreCheckedAt)) throw new StoreInputError('ops', 'restoreCheckedAt must be a valid date');
    set('restore_checked_at', p.restoreCheckedAt);
  }
  if (p.lastDump !== undefined) {
    const d = p.lastDump;
    if (d === null || typeof d !== 'object' || !isDate(d.at)) throw new StoreInputError('ops', 'a dump has its time');
    if (typeof d.name !== 'string' || !isDumpName(d.name)) throw new StoreInputError('ops', 'dump name refused');
    set('last_dump_at', d.at);
    set('last_dump_name', d.name);
    set('last_dump_counts', JSON.stringify(checkCounts(d.counts)), '::jsonb');
  }
  if ((p.lastOfferedRelease === undefined) !== (p.offeredAt === undefined)) {
    throw new StoreInputError('ops', 'an offered release goes with its time');
  }
  if (p.lastOfferedRelease !== undefined) {
    if (typeof p.lastOfferedRelease !== 'string' || !OFFERED.test(p.lastOfferedRelease)) {
      throw new StoreInputError('ops', 'an offered release is <major>.<minor>.<patch> or an image digest');
    }
    if (!isDate(p.offeredAt)) throw new StoreInputError('ops', 'offeredAt must be a valid date');
    set('last_offered_release', p.lastOfferedRelease);
    set('offered_at', p.offeredAt);
  }
  if (sets.length === 0) return;
  await db.query(`UPDATE factory_state SET ${sets.join(', ')} WHERE id = 1`, params);
}
