// v0.4 observation queries (plan-v0.4 §3.1, §3.2, §3.4, §3.5): the export batch and cursor, the
// owner's opaque ID, brief redaction, run-log pruning, the digest's rows and the digest-post claim.
// The export bound relies on `appendLog` taking `EXPORT_LOCK` shared before every insert (log.ts).
import {
  type Actor,
  BRIEF_HOLDING_RUN_STATES,
  DIGEST_REFUSAL_EVENTS,
  EXPORT_BATCH_MAX,
  EXPORT_LOCK,
  type ExportBatch,
  type ExportRow,
  type IsoWeek,
  isoWeekRange,
  LOG_EVENT_NAMES,
  LOG_RETENTION_MONTHS,
  type LogEventName,
  type RunLogEntry,
  TEXT_TTL_DAYS,
} from '@asf/api';
import type { Db, Row } from './db.js';
import { StoreInputError } from './errors.js';
import { appendLog } from './log.js';
import { toLogEntry } from './rows.js';

/** `pg_advisory_xact_lock(int, int)` namespace of the digest-post claim ('ASF\3'; export is 'ASF\2'). */
const DIGEST_NAMESPACE = 0x41534603;
const DIGEST_POST_KEY = 1;
/** `digestRows`' default and largest page (api `StoreQueries.digestRows`). */
export const DIGEST_ROWS_MAX = 50_000;

function cursorValue(n: number, what: string): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new StoreInputError('export', `${what} must be a non-negative integer`);
  return n;
}

function validDate(d: Date, what: string): Date {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new StoreInputError('export', `${what} must be a date`);
  return d;
}

// ---- export (3.1 step 2) ----

/**
 * The bound is read in its own short transaction: `pg_try_advisory_xact_lock` (exclusive) succeeds
 * only when no log writer is between its `nextval` and its commit, because every writer takes the
 * lock shared before its insert. So every ID at or below the `max(id)` read under the lock is
 * committed or rolled back for good: a row committed later always gets a higher ID. The lock is
 * released at once (the transaction ends), so writers wait for one `max(id)` at most.
 */
async function readBound(db: Db): Promise<{ cursor: number; bound: number } | null> {
  return db.atomic(async (t) => {
    const got = await t.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1, $2) AS ok', [
      EXPORT_LOCK.namespace,
      EXPORT_LOCK.key,
    ]);
    if (got[0]?.ok !== true) return null;
    const rows = await t.query<{ cursor: string; bound: string | null }>(
      `SELECT f.export_cursor AS cursor, (SELECT max(id) FROM run_log) AS bound FROM factory_state f WHERE f.id = 1`,
    );
    const row = rows[0];
    if (!row) throw new StoreInputError('export', 'factory_state row missing');
    const cursor = Number(row.cursor);
    // An empty log (or one pruned bare) leaves the cursor where it is.
    return { cursor, bound: Math.max(cursor, row.bound === null ? 0 : Number(row.bound)) };
  });
}

const EXPORT_COLUMNS = `l.id, l.at, l.work_item_id, l.run_id, l.step_id, l.event, l.decision, l.reason, l.actor, l.data,
  coalesce(wi.key, rwi.key) AS item_key,
  r.id AS r_id, rwi.key AS r_item_key, r.app AS r_app, r.agent AS r_agent, r.lane AS r_lane,
  r.trigger AS r_trigger, r.harness_type AS r_harness_type, r.route AS r_route, r.model_id AS r_model_id,
  r.app_commit AS r_app_commit, r.factory_commit AS r_factory_commit, rwi.requester_id AS r_requester_id,
  r.meter_mode AS r_meter_mode,
  s.id AS s_id, s.kind AS s_kind, s.started_at AS s_started_at, s.ended_at AS s_ended_at, s.commit_sha AS s_commit_sha`;

function toExportRow(r: Row): ExportRow {
  const entry: RunLogEntry = toLogEntry(r);
  const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
  return {
    entry,
    workItemKey: r.item_key === null || r.item_key === undefined ? null : String(r.item_key),
    run:
      r.r_id === null || r.r_id === undefined
        ? null
        : {
            runId: String(r.r_id),
            workItemKey: String(r.r_item_key),
            app: String(r.r_app),
            agent: String(r.r_agent),
            lane: r.r_lane as NonNullable<ExportRow['run']>['lane'],
            trigger: r.r_trigger as NonNullable<ExportRow['run']>['trigger'],
            harnessType: String(r.r_harness_type),
            route: r.r_route as NonNullable<ExportRow['run']>['route'],
            modelId: String(r.r_model_id),
            appCommit: String(r.r_app_commit),
            factoryCommit: String(r.r_factory_commit),
            requesterForgeId: Number(r.r_requester_id),
            meterMode:
              r.r_meter_mode === 'count' || r.r_meter_mode === 'usage'
                ? (r.r_meter_mode as NonNullable<ExportRow['run']>['meterMode'])
                : null,
          },
    step:
      r.s_id === null || r.s_id === undefined
        ? null
        : {
            stepId: String(r.s_id),
            kind: r.s_kind as NonNullable<ExportRow['step']>['kind'],
            startedAt: date(r.s_started_at),
            endedAt: r.s_ended_at === null || r.s_ended_at === undefined ? null : date(r.s_ended_at),
            commitSha: r.s_commit_sha === null || r.s_commit_sha === undefined ? null : String(r.s_commit_sha),
          },
  };
}

export async function exportBatch(db: Db, i: { limit: number }): Promise<ExportBatch> {
  const limit = Math.max(1, Math.min(Math.trunc(cursorValue(i.limit, 'limit')), EXPORT_BATCH_MAX));
  const b = await readBound(db);
  if (b === null) return { kind: 'busy' };
  if (b.bound <= b.cursor) return { kind: 'batch', cursor: b.cursor, upTo: b.cursor, rows: [] };
  const rows = await db.query(
    `SELECT ${EXPORT_COLUMNS}
       FROM run_log l
       LEFT JOIN work_items wi ON wi.id = l.work_item_id
       LEFT JOIN runs r ON r.id = l.run_id
       LEFT JOIN work_items rwi ON rwi.id = r.work_item_id
       LEFT JOIN run_steps s ON s.id = l.step_id AND l.event = 'step.ended'
      WHERE l.id > $1 AND l.id <= $2
      ORDER BY l.id ASC
      LIMIT $3`,
    [b.cursor, b.bound, limit],
  );
  const out = rows.map(toExportRow);
  const last = out[out.length - 1];
  // A full batch stops at its last row; a short one has read everything up to the bound.
  const upTo = out.length === limit && last ? last.entry.id : b.bound;
  return { kind: 'batch', cursor: b.cursor, upTo, rows: out };
}

/**
 * Never backwards (`GREATEST`), and never past the highest ID the log has handed out and
 * committed: a cursor beyond it would skip rows not yet written.
 */
export async function advanceExportCursor(db: Db, to: number): Promise<number> {
  cursorValue(to, 'cursor');
  const rows = await db.query<{ cursor: string }>(
    `UPDATE factory_state
        SET export_cursor = GREATEST(export_cursor, LEAST($1::bigint, coalesce((SELECT max(id) FROM run_log), export_cursor)))
      WHERE id = 1 RETURNING export_cursor AS cursor`,
    [to],
  );
  if (!rows[0]) throw new StoreInputError('export', 'factory_state row missing');
  return Number(rows[0].cursor);
}

export async function exportBacklog(db: Db): Promise<{ cursor: number; rows: number; oldestAt: Date | null }> {
  const rows = await db.query<{ cursor: string; n: number; oldest: Date | null }>(
    `SELECT f.export_cursor AS cursor, count(l.id)::int AS n, min(l.at) AS oldest
       FROM factory_state f LEFT JOIN run_log l ON l.id > f.export_cursor
      WHERE f.id = 1 GROUP BY f.export_cursor`,
  );
  const row = rows[0];
  if (!row) throw new StoreInputError('export', 'factory_state row missing');
  return { cursor: Number(row.cursor), rows: row.n, oldestAt: row.oldest === null ? null : new Date(row.oldest) };
}

// ---- the owner's opaque ID (3.1 step 6) ----

/**
 * `ON CONFLICT DO NOTHING` makes concurrent first use safe: a second inserter waits for the
 * first's commit, inserts nothing, and the following read (a new snapshot) sees the one row.
 */
export async function opaqueId(
  db: Db,
  i: { forgeId: number; ownerId: number },
): Promise<{ id: string; created: boolean } | null> {
  if (!Number.isSafeInteger(i.forgeId) || i.forgeId <= 0 || i.forgeId !== i.ownerId) return null;
  return db.atomic(async (t) => {
    const ins = await t.query<{ id: string }>(
      'INSERT INTO person_ids (forge_id) VALUES ($1) ON CONFLICT (forge_id) DO NOTHING RETURNING opaque_id AS id',
      [i.forgeId],
    );
    const made = ins[0];
    if (made) {
      await appendLog(t, {
        event: 'person.created',
        data: {},
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
      });
      return { id: String(made.id), created: true };
    }
    const rows = await t.query<{ id: string }>('SELECT opaque_id AS id FROM person_ids WHERE forge_id = $1', [
      i.forgeId,
    ]);
    const row = rows[0];
    if (!row) throw new StoreInputError('export', 'person_ids row vanished');
    return { id: String(row.id), created: false };
  });
}

// ---- retention (3.4 step 2, 3.5) ----

/**
 * Plan §13 call 3, made explicit by review m3: only a run in `BRIEF_HOLDING_RUN_STATES`
 * (`running`, `waiting`) holds its brief body past `TEXT_TTL_DAYS`; it is the snapshot that run is
 * executing or will resume or fix from. A `queued` run does not: it may wait without bound (a
 * paused factory, a backlog), so its brief is redacted on time and the start check then refuses it
 * `text-expired` (fatal). Besides the caller's `olderThan`, the database's own clock is a backstop
 * (as for `run_text`), so a service clock running behind cannot delay redaction. Of an accepted
 * undo only `undo` is kept: it is keys, commits and a date, no text, and `mergedUndos` reads it for as
 * long as the change is gone.
 */
export async function redactBriefs(db: Db, i: { olderThan: Date }): Promise<number> {
  const olderThan = validDate(i.olderThan, 'olderThan');
  const rows = await db.query<{ n: number }>(
    `WITH gone AS (
       UPDATE briefs b SET redacted_at = now(),
              body = CASE WHEN b.status = 'accepted' AND jsonb_exists(b.body, 'undo')
                          THEN jsonb_build_object('undo', b.body -> 'undo') ELSE '{}'::jsonb END
        WHERE b.redacted_at IS NULL
          AND (b.created_at < $1 OR b.created_at < now() - make_interval(days => $3))
          AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.work_item_id = b.work_item_id AND r.state = ANY($2::text[]))
       RETURNING 1)
     SELECT count(*)::int AS n FROM gone`,
    [olderThan, BRIEF_HOLDING_RUN_STATES, TEXT_TTL_DAYS],
  );
  return rows[0]?.n ?? 0;
}

/**
 * The same clock and comparison as the trigger (`at < now() - 12 months`), so the trigger never
 * refuses a row this selects. `unsent` counts the deleted rows above the export cursor.
 */
export async function pruneLog(db: Db): Promise<{ rows: number; unsent: number }> {
  return db.atomic(async (t) => {
    const counted = await t.query<{ n: number; unsent: number }>(
      `WITH gone AS (DELETE FROM run_log WHERE at < now() - make_interval(months => $1) RETURNING id)
       SELECT count(*)::int AS n,
              count(*) FILTER (WHERE gone.id > (SELECT export_cursor FROM factory_state WHERE id = 1))::int AS unsent
         FROM gone`,
      [LOG_RETENTION_MONTHS],
    );
    const rows = counted[0]?.n ?? 0;
    const unsent = counted[0]?.unsent ?? 0;
    if (rows > 0) {
      await appendLog(t, {
        event: 'log.pruned',
        data: { rows, unsent },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
      });
    }
    return { rows, unsent };
  });
}

// ---- the digest (3.2) ----

export async function digestRows(
  db: Db,
  i: { from: Date; to: Date; events?: readonly LogEventName[]; limit?: number },
): Promise<RunLogEntry[]> {
  const from = validDate(i.from, 'from');
  const to = validDate(i.to, 'to');
  const limit = Math.max(1, Math.min(Math.trunc(cursorValue(i.limit ?? DIGEST_ROWS_MAX, 'limit')), DIGEST_ROWS_MAX));
  const params: unknown[] = [from, to];
  let filter = '';
  if (i.events !== undefined) {
    for (const e of i.events) {
      if (!(LOG_EVENT_NAMES as readonly string[]).includes(e)) throw new StoreInputError('log-entry', 'unknown event');
    }
    if (i.events.length === 0) return [];
    params.push([...i.events]);
    filter = `AND event = ANY($${params.length}::text[])`;
  }
  params.push(limit);
  const rows = await db.query(
    `SELECT id, at, work_item_id, run_id, step_id, event, decision, reason, actor, data FROM run_log
      WHERE at >= $1 AND at < $2 ${filter}
      ORDER BY id ASC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toLogEntry);
}

/**
 * Review M1: counted by the database, so the answer is one row per check however many refusal
 * rows the window holds (the `(event, at)` index bounds the scan to refusal events). A `door.auth`
 * row stands for its `count` refusals; a value that is not a positive integer counts as one.
 */
export async function digestRefusals(db: Db, i: { from: Date; to: Date }): Promise<{ check: string; count: number }[]> {
  const from = validDate(i.from, 'from');
  const to = validDate(i.to, 'to');
  const rows = await db.query<{ chk: string; n: string }>(
    `SELECT chk, sum(n)::text AS n FROM (
       SELECT CASE WHEN event = 'door.auth' THEN 'door-auth' ELSE data->>'check' END AS chk,
              CASE WHEN event = 'door.auth' AND jsonb_typeof(data->'count') = 'number'
                        AND (data->>'count') ~ '^[1-9][0-9]{0,14}$'
                   THEN (data->>'count')::bigint ELSE 1 END AS n
         FROM run_log
        WHERE at >= $1 AND at < $2 AND event = ANY($3::text[])
          AND NOT (event = 'door.auth' AND data->>'outcome' = 'ok')
     ) r
     WHERE chk IS NOT NULL
     GROUP BY chk
     ORDER BY sum(n) DESC, chk ASC`,
    [from, to, [...DIGEST_REFUSAL_EVENTS]],
  );
  return rows.map((r) => ({ check: r.chk, count: Number(r.n) }));
}

/**
 * One `digest.posted` row per week. The transaction lock serialises claimants, so the check and
 * the insert cannot interleave. The whole log is searched, not only from the week's Monday on: a
 * service clock ahead of the database's must not hide an earlier claim. Weekly, so the scan is cheap.
 */
export async function claimDigestPost(db: Db, i: { week: IsoWeek; actor: Actor }): Promise<boolean> {
  if (isoWeekRange(i.week) === null) throw new StoreInputError('week', 'not an ISO week');
  return db.atomic(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock($1, $2)', [DIGEST_NAMESPACE, DIGEST_POST_KEY]);
    const seen = await t.query(`SELECT 1 FROM run_log WHERE event = 'digest.posted' AND data->>'week' = $1 LIMIT 1`, [
      i.week,
    ]);
    if (seen.length > 0) return false;
    await appendLog(t, {
      event: 'digest.posted',
      data: { week: i.week },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: i.actor,
    });
    return true;
  });
}
