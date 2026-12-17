import {
  canMoveItem,
  type ItemMove,
  type ItemState,
  type RunLogEntry,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { Db } from './db.js';
import { appendLog, decisionForMove } from './log.js';
import { ITEM_COLUMNS, LOG_COLUMNS, toLogEntry, toWorkItem } from './rows.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lookups by a malformed id find nothing (rather than a Postgres cast error). */
export function isUuid(id: string): boolean {
  return UUID.test(id);
}

/**
 * GH-136: the item's newest log row of `event` (of `stepId`, and whose `data` holds `data`, when
 * given); null when none. The index `(work_item_id, id)` is read backwards from the newest row, so
 * the answer does not depend on how many older rows the item has.
 */
export async function latestItemLog(
  db: Db,
  f: { workItemId: string; event: string; stepId?: string; data?: Readonly<Record<string, string>> },
): Promise<RunLogEntry | null> {
  if (!isUuid(f.workItemId) || (f.stepId !== undefined && !isUuid(f.stepId))) return null;
  const params: unknown[] = [f.workItemId, f.event];
  const where = ['work_item_id = $1', 'event = $2'];
  if (f.stepId !== undefined) {
    params.push(f.stepId);
    where.push(`step_id = $${params.length}`);
  }
  if (f.data !== undefined) {
    params.push(JSON.stringify(f.data));
    where.push(`data @> $${params.length}::jsonb`);
  }
  const rows = await db.query(
    `SELECT ${LOG_COLUMNS} FROM run_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 1`,
    params,
  );
  return rows[0] ? toLogEntry(rows[0]) : null;
}

/**
 * GH-144: the run's newest log row of `event` (whose `data` has the field `has`, when given); null when none. The index `(run_id, id)` is read
 * backwards from the newest row, so the answer does not depend on how long the run's log is.
 */
export async function latestRunLog(
  db: Db,
  f: { runId: string; event: string; has?: string },
): Promise<RunLogEntry | null> {
  if (!isUuid(f.runId)) return null;
  const rows = await db.query(
    `SELECT ${LOG_COLUMNS} FROM run_log WHERE run_id = $1 AND event = $2${f.has === undefined ? '' : ' AND data ? $3'} ORDER BY id DESC LIMIT 1`,
    [f.runId, f.event, ...(f.has === undefined ? [] : [f.has])],
  );
  return rows[0] ? toLogEntry(rows[0]) : null;
}

export function asList<T>(v: T | readonly T[]): readonly T[] {
  return Array.isArray(v) ? (v as readonly T[]) : [v as T];
}

export async function getWorkItem(db: Db, id: string): Promise<WorkItem | null> {
  if (!isUuid(id)) return null;
  const rows = await db.query(`SELECT ${ITEM_COLUMNS} FROM work_items WHERE id = $1`, [id]);
  return rows[0] ? toWorkItem(rows[0]) : null;
}

export async function getWorkItemByKey(db: Db, key: string): Promise<WorkItem | null> {
  const rows = await db.query(`SELECT ${ITEM_COLUMNS} FROM work_items WHERE key = $1`, [key]);
  return rows[0] ? toWorkItem(rows[0]) : null;
}

export async function listWorkItems(
  db: Db,
  f: { states?: readonly ItemState[]; app?: string; requester?: string; limit?: number },
): Promise<WorkItem[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.states !== undefined) {
    params.push(f.states);
    where.push(`state = ANY($${params.length}::text[])`);
  }
  if (f.app !== undefined) {
    params.push(f.app);
    where.push(`app = $${params.length}`);
  }
  // v1.x fix-cht-shd (correctness w23 #7): a team member's own items, filtered in the query.
  if (f.requester !== undefined) {
    params.push(f.requester);
    where.push(`requester = $${params.length}`);
  }
  params.push(Math.max(1, Math.min(f.limit ?? 1000, 1000)));
  const rows = await db.query(
    `SELECT ${ITEM_COLUMNS} FROM work_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC, length(key) DESC, key DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toWorkItem);
}

/**
 * A `listFinishedItems` cursor: the row's `updated_at` in microseconds since the epoch, and its id.
 * At most 16 digits (dates up to the year 2286), so the number always fits Postgres' bigint.
 */
const FINISHED_CURSOR = /^([0-9]{1,16})_([0-9a-f-]{36})$/;

/**
 * Inbox `history`: items in `states`, the most recently moved first (then by id), after `before`.
 * The cursor holds `updated_at` in whole microseconds, read and compared in SQL, so a `Date`'s
 * milliseconds never cut it. A cursor that does not parse reads as no cursor.
 */
export async function listFinishedItems(
  db: Db,
  f: { states: readonly ItemState[]; app?: string; before?: string; limit: number },
): Promise<{ item: WorkItem; cursor: string }[]> {
  const params: unknown[] = [f.states];
  const where = ['state = ANY($1::text[])'];
  if (f.app !== undefined) {
    params.push(f.app);
    where.push(`app = $${params.length}`);
  }
  const m = f.before === undefined ? null : FINISHED_CURSOR.exec(f.before);
  if (m?.[1] && m[2] && isUuid(m[2])) {
    params.push(m[1], m[2]);
    where.push(
      `(updated_at, id) < (timestamptz 'epoch' + $${params.length - 1}::bigint * interval '1 microsecond', $${params.length}::uuid)`,
    );
  }
  params.push(Math.max(1, Math.min(f.limit, 1000)));
  const rows = await db.query(
    `SELECT ${ITEM_COLUMNS}, (round(extract(epoch FROM updated_at) * 1000000))::bigint::text AS finished_cursor_us
     FROM work_items WHERE ${where.join(' AND ')}
     ORDER BY updated_at DESC, id DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => {
    const item = toWorkItem(r);
    return { item, cursor: `${String(r.finished_cursor_us)}_${item.id}` };
  });
}

/** Locks the item row and returns it, or throws `not-found`. Call inside `atomic`. */
export async function lockItem(db: Db, id: string): Promise<WorkItem> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'work item not found');
  const rows = await db.query(`SELECT ${ITEM_COLUMNS} FROM work_items WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new StoreConflictError('not-found', 'work item not found');
  return toWorkItem(rows[0]);
}

/**
 * Moves an item and writes its `item.transition` row. Refuses a move from an unexpected state or
 * one ITEM_TRANSITIONS does not allow. A `reason` is required on `failed` and allowed only on
 * `failed` or `cancelled` (the same rule the runs table enforces). Call inside `atomic`.
 */
export async function moveItemIn(
  db: Db,
  id: string,
  m: ItemMove,
  ids: { runId: string | null; stepId: string | null } = { runId: null, stepId: null },
): Promise<WorkItem> {
  const reason = m.reason ?? null;
  if (m.to === 'failed' && reason === null) throw new StoreConflictError('state', 'a failed item needs a reason');
  if (reason !== null && m.to !== 'failed' && m.to !== 'cancelled') {
    throw new StoreConflictError('state', `no reason allowed moving to ${m.to}`);
  }
  const item = await lockItem(db, id);
  if (!asList(m.from).includes(item.state) || !canMoveItem(item.state, m.to)) {
    throw new StoreConflictError('state', `item is ${item.state}, cannot move to ${m.to}`);
  }
  // v0.5 review F1: `failed -> cancelled` closes or expires an agent item whose triage failed
  // (no requester), nothing else; a person's failed item still only goes back to `queued`.
  if (item.state === 'failed' && m.to === 'cancelled' && !(item.origin === 'agent' && item.requesterId === null)) {
    throw new StoreConflictError('state', 'only an unaccepted agent item moves from failed to cancelled');
  }
  // GH-118: `failed -> created` re-triages an item whose triage failed; an item with a run never.
  // GH-136: nor one with a brief (a failed triage wrote none).
  if (item.state === 'failed' && m.to === 'created') {
    const done = await db.query(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM runs WHERE work_item_id = $1)
          OR EXISTS (SELECT 1 FROM briefs WHERE work_item_id = $1)`,
      [id],
    );
    if (done[0]) throw new StoreConflictError('state', 'only an item whose triage failed moves back to created');
  }
  // The item keeps the reason of the move that ended it; any other move (a retry) clears it.
  const rows = await db.query(
    `UPDATE work_items SET state = $2, reason = $3, updated_at = now() WHERE id = $1 RETURNING ${ITEM_COLUMNS}`,
    [id, m.to, reason],
  );
  await appendLog(db, {
    event: 'item.transition',
    data: { from: item.state, to: m.to },
    workItemId: id,
    runId: ids.runId,
    stepId: ids.stepId,
    decision: decisionForMove(m.to),
    reason,
    actor: m.actor,
  });
  return toWorkItem(rows[0] ?? {});
}

export async function setItemRoute(db: Db, id: string, route: WorkItem['route']): Promise<void> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'work item not found');
  const rows = await db.query('UPDATE work_items SET route = $2, updated_at = now() WHERE id = $1 RETURNING id', [
    id,
    route,
  ]);
  if (!rows[0]) throw new StoreConflictError('not-found', 'work item not found');
}
