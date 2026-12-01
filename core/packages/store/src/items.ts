import { type Actor, canMoveItem, type ItemMove, type ItemState, StoreConflictError, type WorkItem } from '@asf/api';
import type { Db } from './db.js';
import { appendLog, decisionForMove, personRef } from './log.js';
import { ITEM_COLUMNS, toWorkItem } from './rows.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lookups by a malformed id find nothing (rather than a Postgres cast error). */
export function isUuid(id: string): boolean {
  return UUID.test(id);
}

export function asList<T>(v: T | readonly T[]): readonly T[] {
  return Array.isArray(v) ? (v as readonly T[]) : [v as T];
}

export async function createWorkItem(
  db: Db,
  i: {
    app: string;
    requesterId: number;
    requesterLogin: string;
    maskedRequestText: string;
    textExpiresAt: Date;
    actor: Actor;
  },
): Promise<WorkItem> {
  return db.atomic(async (t) => {
    const text = await t.query<{ id: string }>(
      `INSERT INTO run_text (kind, body, expires_at) VALUES ('request', $1, $2) RETURNING id`,
      [i.maskedRequestText, i.textExpiresAt],
    );
    const rows = await t.query(
      // v0.8 (V8-1): the opaque requester too, when the person already has a link row (never made here).
      `INSERT INTO work_items (app, requester_id, requester_login, request_text_id, requester)
       VALUES ($1, $2, $3, $4, (SELECT opaque_id FROM person_ids WHERE forge_id = $2)) RETURNING ${ITEM_COLUMNS}`,
      [i.app, i.requesterId, i.requesterLogin, text[0]?.id],
    );
    const item = toWorkItem(rows[0] ?? {});
    await appendLog(t, {
      event: 'item.created',
      data: { key: item.key, app: item.app, requesterId: await personRef(t, i.requesterId) },
      workItemId: item.id,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return item;
  });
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
  f: { states?: readonly ItemState[]; app?: string; limit?: number },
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
  params.push(Math.max(1, Math.min(f.limit ?? 1000, 1000)));
  const rows = await db.query(
    `SELECT ${ITEM_COLUMNS} FROM work_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC, length(key) DESC, key DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toWorkItem);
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
