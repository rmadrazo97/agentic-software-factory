// The takeover marker (v0.2 review M1 kept under OAuth; request V3-7, coordinator note): a
// `session.takeover` run-log row written when `factory start`'s takeover check passed. The run
// log is append-only, so a marker is never changed or removed: it ends by its `expiresAt`, and
// the `/session` reader checks v0.2's conditions again at read time.
import {
  ForgeUserIdSchema,
  personActor,
  StoreConflictError,
  TAKEOVER_MARKER_MAX_MS,
  TAKEOVER_STATES,
  type TakeoverMarker,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, lockItem } from './items.js';
import { personId } from './launch.js';
import { appendLog } from './log.js';
import { RUN_COLUMNS, toRun } from './rows.js';

const EVENT = 'session.takeover';

function isTakeoverState(s: string): boolean {
  return (TAKEOVER_STATES as readonly string[]).includes(s);
}

function checkOwner(ownerId: number): void {
  if (!ForgeUserIdSchema.safeParse(ownerId).success) throw new StoreInputError('run', 'owner ID invalid');
}

export async function recordTakeover(
  db: Db,
  i: { workItemId: string; runId: string; ownerId: number; now: Date; expiresAt: Date },
): Promise<TakeoverMarker> {
  checkOwner(i.ownerId);
  const ttl = i.expiresAt.getTime() - i.now.getTime();
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > TAKEOVER_MARKER_MAX_MS) {
    throw new StoreInputError('run', 'a takeover marker expires within the hour');
  }
  if (!isUuid(i.runId)) throw new StoreConflictError('not-found', 'run not found');
  return db.atomic(async (t) => {
    // The item's row lock orders this against a retry (a new run) or any move of the item.
    const item = await lockItem(t, i.workItemId);
    const rows = await t.query(
      `SELECT ${RUN_COLUMNS} FROM runs r WHERE r.work_item_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
      [item.id],
    );
    const latest = rows[0] ? toRun(rows[0]) : null;
    if (!latest) throw new StoreConflictError('not-found', 'the item has no run');
    if (latest.id !== i.runId) {
      const own = await t.query('SELECT 1 FROM runs WHERE id = $1 AND work_item_id = $2', [i.runId, item.id]);
      throw own[0]
        ? new StoreConflictError('state', 'the run is no longer the item’s latest')
        : new StoreConflictError('not-found', 'run not found');
    }
    if (!isTakeoverState(item.state) || !isTakeoverState(latest.state)) {
      throw new StoreConflictError('state', 'only a failed or cancelled run is taken over');
    }
    const expiresAt = new Date(i.expiresAt.getTime());
    // v0.8 (correctness review 6): the actor is the owner's opaque ID; the row holds no forge ID.
    const owner = await personId(t, i.ownerId);
    await appendLog(t, {
      event: EVENT,
      data: { expiresAt: expiresAt.toISOString() },
      workItemId: item.id,
      runId: latest.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: personActor(owner.id, 'cli'),
    });
    const at = await t.query<{ now: Date }>('SELECT now() AS now');
    return { workItemId: item.id, runId: latest.id, ownerId: i.ownerId, expiresAt, recordedAt: at[0]?.now ?? i.now };
  });
}

export async function findTakeover(
  db: Db,
  i: { workItemId: string; ownerId: number; now: Date },
): Promise<TakeoverMarker | null> {
  if (!isUuid(i.workItemId) || !ForgeUserIdSchema.safeParse(i.ownerId).success) return null;
  // The owner's opaque ID; a forgotten (or never seen) owner has recorded no marker.
  const person = await db.query<{ id: string }>('SELECT opaque_id AS id FROM person_ids WHERE forge_id = $1', [
    i.ownerId,
  ]);
  if (!person[0]) return null;
  // The newest marker the owner recorded for the item; an older one never stands in for it.
  const rows = await db.query<{ run_id: string | null; data: Record<string, unknown>; at: Date }>(
    `SELECT run_id, data, at FROM run_log
      WHERE work_item_id = $1 AND event = $2 AND actor = $3
      ORDER BY id DESC LIMIT 1`,
    [i.workItemId, EVENT, personActor(String(person[0].id), 'cli')],
  );
  const row = rows[0];
  if (!row || row.run_id === null) return null;
  const expires = typeof row.data.expiresAt === 'string' ? new Date(row.data.expiresAt) : null;
  if (expires === null || Number.isNaN(expires.getTime())) return null;
  if (expires.getTime() <= i.now.getTime()) return null;
  return { workItemId: i.workItemId, runId: row.run_id, ownerId: i.ownerId, expiresAt: expires, recordedAt: row.at };
}
