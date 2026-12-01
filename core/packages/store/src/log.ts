// The append-only run log. Every entry is validated against its event shape before insert; the
// service role holds INSERT and SELECT (and, from v0.4, DELETE), and a trigger refuses UPDATE,
// TRUNCATE, and DELETE of any row younger than 12 months (observation.ts `pruneLog`).
import {
  DECISIONS,
  type Decision,
  EXPORT_LOCK,
  type ItemState,
  type LogEntryInput,
  PersonIdSchema,
  parseLogEntry,
  RUN_REASONS,
  type RunLogEntry,
  type RunState,
  type StepState,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { LOG_COLUMNS, toLogEntry } from './rows.js';

/**
 * v0.8 (plan-v0.8 3.5, §6; V8-1 stand-in for request V8-1 §1): the person field of these four
 * events may hold an opaque person ID (`person_ids.opaque_id`) where api's shape still says forge
 * ID, and `null` where marked (an item no person asked for: a bot's issue, an event item). The
 * launch migration rewrites old rows to that form and `putItemRef` writes it. Every other key is
 * still checked by api's own shape: the field is swapped for a valid forge ID for that parse only.
 * Delete this once api's shapes take `ForgeUserId | PersonId` (the request).
 */
const OPAQUE_PERSON_FIELDS: Readonly<Record<string, { field: string; nullable: boolean }>> = {
  'item.created': { field: 'requesterId', nullable: true },
  'request.refused': { field: 'requesterId', nullable: true },
  'brief.accepted': { field: 'acceptorId', nullable: false },
  'session.takeover': { field: 'ownerId', nullable: false },
};

/** Parses `entry`; an opaque (or allowed null) person field is checked here and kept as given. */
function parseWithOpaquePerson(entry: LogEntryInput): LogEntryInput {
  const rule = OPAQUE_PERSON_FIELDS[entry.event];
  const data = entry.data as unknown;
  if (!rule || data === null || typeof data !== 'object' || !Object.hasOwn(data, rule.field)) {
    return parseLogEntry(entry);
  }
  const value = (data as Record<string, unknown>)[rule.field];
  const opaque = typeof value === 'string' && PersonIdSchema.safeParse(value).success;
  if (!opaque && !(value === null && rule.nullable)) return parseLogEntry(entry);
  const swapped = { ...(data as Record<string, unknown>), [rule.field]: 1 };
  const parsed = parseLogEntry({ ...entry, data: swapped } as LogEntryInput);
  return { ...parsed, data: { ...(parsed.data as Record<string, unknown>), [rule.field]: value } } as LogEntryInput;
}

function validate(entry: LogEntryInput): LogEntryInput {
  if (!(DECISIONS as readonly string[]).includes(entry.decision)) {
    throw new StoreInputError('log-entry', `log entry ${String(entry.event)}: unknown decision`);
  }
  if (entry.reason !== null && !(RUN_REASONS as readonly string[]).includes(entry.reason)) {
    throw new StoreInputError('log-entry', `log entry ${String(entry.event)}: unknown reason`);
  }
  try {
    return parseWithOpaquePerson(entry);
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
