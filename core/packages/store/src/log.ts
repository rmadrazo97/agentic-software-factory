// The append-only run log. Every entry is validated against its event shape before insert; the
// service role holds INSERT and SELECT (and, from v0.4, DELETE), and a trigger refuses UPDATE,
// TRUNCATE, and DELETE of any row younger than 12 months (observation.ts `pruneLog`).
import {
  DECISIONS,
  type Decision,
  EXPORT_LOCK,
  type ItemState,
  LOG_EVENT_NAMES,
  type LogEntryInput,
  type LogEventName,
  parseLogEntry,
  RUN_REASONS,
  type RunLogEntry,
  type RunState,
  type StepState,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { LOG_COLUMNS, toLogEntry } from './rows.js';

function validate(entry: LogEntryInput): LogEntryInput {
  if (!(DECISIONS as readonly string[]).includes(entry.decision)) {
    throw new StoreInputError('log-entry', `log entry ${String(entry.event)}: unknown decision`);
  }
  if (entry.reason !== null && !(RUN_REASONS as readonly string[]).includes(entry.reason)) {
    throw new StoreInputError('log-entry', `log entry ${String(entry.event)}: unknown reason`);
  }
  try {
    return parseLogEntry(entry);
  } catch (e) {
    // The Zod error may quote the refused value; keep it as the cause, never in the message.
    throw new StoreInputError('log-entry', `log entry ${String(entry.event)}: data or actor refused`, { cause: e });
  }
}

/**
 * v0.4 (plan-v0.4 3.1 step 2, commit order): the insert's transaction first takes `EXPORT_LOCK`
 * shared, before the identity hands out the row's ID, and holds it until commit. `exportBatch`
 * reads its bound only while it can hold the lock exclusively, so no ID at or below that bound can
 * still be uncommitted. This is the one insert path into `run_log`: every other query calls it,
 * inside its own transaction or the caller's (the lock then lasts until that transaction ends; if
 * a savepoint around the insert rolls back, the lock goes with the row). Outside a transaction,
 * the lock and the insert get one of their own.
 */
export async function appendLog(db: Db, entry: LogEntryInput): Promise<number> {
  const e = validate(entry);
  return db.inTransaction() ? insertLocked(db, e) : db.atomic((t) => insertLocked(t, e));
}

async function insertLocked(db: Db, e: LogEntryInput): Promise<number> {
  await db.query('SELECT pg_advisory_xact_lock_shared($1, $2)', [EXPORT_LOCK.namespace, EXPORT_LOCK.key]);
  const rows = await db.query<{ id: string }>(
    `INSERT INTO run_log (work_item_id, run_id, step_id, event, decision, reason, actor, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [e.workItemId, e.runId, e.stepId, e.event, e.decision, e.reason, e.actor, JSON.stringify(e.data)],
  );
  return Number(rows[0]?.id);
}

const MAX_LOG_PAGE = 1000;

export async function listLog(
  db: Db,
  f: { workItemId?: string; runId?: string; afterId?: number; limit?: number },
): Promise<RunLogEntry[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.workItemId !== undefined) {
    params.push(f.workItemId);
    where.push(`work_item_id = $${params.length}`);
  }
  if (f.runId !== undefined) {
    params.push(f.runId);
    where.push(`run_id = $${params.length}`);
  }
  if (f.afterId !== undefined) {
    params.push(f.afterId);
    where.push(`id > $${params.length}`);
  }
  params.push(Math.max(1, Math.min(f.limit ?? MAX_LOG_PAGE, MAX_LOG_PAGE)));
  const rows = await db.query(
    `SELECT ${LOG_COLUMNS} FROM run_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY id ASC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toLogEntry);
}

/** `recentLog`'s default and largest window: how many of the newest rows it looks at. */
export const RECENT_LOG_WINDOW_MAX = 20_000;
/** `recentLog`'s default and largest answer. */
export const RECENT_LOG_LIMIT_MAX = 1000;

function count(n: number, what: string, max: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new StoreInputError('log-entry', `${what} must be a number`);
  return Math.max(1, Math.min(Math.trunc(n), max));
}

/**
 * SA-4 (api `StoreQueries.recentLog`): the newest `window` rows by primary key first (a backward
 * scan of the key's index, so no index of its own), then the event filter, newest first. The window
 * is applied before the filter on purpose: the read costs at most `window` rows however rare the
 * events are.
 */
export async function recentLog(
  db: Db,
  f: { events: readonly LogEventName[]; window?: number; limit?: number },
): Promise<RunLogEntry[]> {
  for (const e of f.events) {
    if (!(LOG_EVENT_NAMES as readonly string[]).includes(e)) throw new StoreInputError('log-entry', 'unknown event');
  }
  const window = count(f.window ?? RECENT_LOG_WINDOW_MAX, 'window', RECENT_LOG_WINDOW_MAX);
  const limit = count(f.limit ?? RECENT_LOG_LIMIT_MAX, 'limit', RECENT_LOG_LIMIT_MAX);
  if (f.events.length === 0) return [];
  const rows = await db.query(
    `SELECT ${LOG_COLUMNS} FROM (SELECT ${LOG_COLUMNS} FROM run_log ORDER BY id DESC LIMIT $1) w
      WHERE event = ANY($2::text[])
      ORDER BY id DESC LIMIT $3`,
    [window, [...new Set(f.events)], limit],
  );
  return rows.map(toLogEntry);
}

// ---- decisions for state moves ----

export function decisionForMove(to: ItemState | RunState): Decision {
  if (to === 'failed') return 'failed';
  if (to === 'cancelled') return 'cancelled';
  return 'ok';
}

export function decisionForStep(state: Exclude<StepState, 'running'>): Decision {
  if (state === 'ok') return 'ok';
  if (state === 'killed') return 'cancelled';
  return 'failed';
}

/**
 * v0.8 (plan-v0.8 3.5, call 4; request V8-1 §1): the person field a new log row stores for `forgeId`:
 * the opaque ID when the person has a link row (the service makes one for every level-holder it lets
 * act, and for the configured owner at start), else the forge ID (a row about someone the service
 * never linked). `factory-admin forget` then unlinks the person from every row that names them.
 */
export async function personRef(db: Db, forgeId: number): Promise<string | number> {
  const rows = await db.query<{ opaque_id: string }>('SELECT opaque_id FROM person_ids WHERE forge_id = $1', [forgeId]);
  return rows[0]?.opaque_id ?? forgeId;
}
