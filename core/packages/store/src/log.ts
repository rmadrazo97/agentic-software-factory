// The append-only run log. Every entry is validated against its event shape before insert; the
// service role holds INSERT and SELECT only, and a trigger refuses UPDATE, DELETE and TRUNCATE.
import {
  type Decision,
  DECISIONS,
  type ItemState,
  type LogEntryInput,
  parseLogEntry,
  RUN_REASONS,
  type RunLogEntry,
  type RunState,
  type StepState,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { encodeActor, LOG_COLUMNS, toLogEntry } from './rows.js';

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

export async function appendLog(db: Db, entry: LogEntryInput): Promise<number> {
  const e = validate(entry);
  const rows = await db.query<{ id: string }>(
    `INSERT INTO run_log (work_item_id, run_id, step_id, event, decision, reason, actor, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [e.workItemId, e.runId, e.stepId, e.event, e.decision, e.reason, encodeActor(e.actor), JSON.stringify(e.data)],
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
