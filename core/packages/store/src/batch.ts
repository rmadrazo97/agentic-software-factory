// AU-12 (#22): batched reads. The digest read the store once per item and run (`getRun`,
// `getWorkItem`, `listLog` in a loop); these answer a whole list in one query, so the number of
// queries one digest makes no longer grows with the items it covers.
import type { Run, RunLogEntry, WorkItem } from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { ITEM_COLUMNS, LOG_COLUMNS, RUN_COLUMNS, toLogEntry, toRun, toWorkItem } from './rows.js';

/** The most IDs one batched read takes (the digest's lists are far smaller). */
export const BATCH_IDS_MAX = 1000;
const LOG_PAGE_MAX = 1000;

function idsOf(ids: readonly string[], what: 'run' | 'item'): string[] {
  if (ids.length > BATCH_IDS_MAX) throw new StoreInputError(what, `more than ${BATCH_IDS_MAX} IDs in one read`);
  // A malformed ID finds nothing, as `getRun`/`getWorkItem` (never a cast error).
  return [...new Set(ids.filter(isUuid))];
}

export async function getRuns(db: Db, ids: readonly string[]): Promise<Run[]> {
  const list = idsOf(ids, 'run');
  if (list.length === 0) return [];
  const rows = await db.query(`SELECT ${RUN_COLUMNS} FROM runs r WHERE r.id = ANY($1::uuid[])`, [list]);
  return rows.map(toRun);
}

export async function getWorkItems(db: Db, ids: readonly string[]): Promise<WorkItem[]> {
  const list = idsOf(ids, 'item');
  if (list.length === 0) return [];
  const rows = await db.query(`SELECT ${ITEM_COLUMNS} FROM work_items WHERE id = ANY($1::uuid[])`, [list]);
  return rows.map(toWorkItem);
}

/** Each ID's first `limit` rows, ascending by id: `listLog` per ID, in one query. */
export async function listLogMany(
  db: Db,
  f: { workItemIds?: readonly string[]; runIds?: readonly string[]; limit?: number },
): Promise<RunLogEntry[]> {
  if ((f.workItemIds === undefined) === (f.runIds === undefined)) {
    throw new StoreInputError('log-entry', 'listLogMany takes exactly one of workItemIds and runIds');
  }
  const column = f.workItemIds !== undefined ? 'work_item_id' : 'run_id';
  const list = idsOf(f.workItemIds ?? f.runIds ?? [], f.workItemIds !== undefined ? 'item' : 'run');
  if (list.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.trunc(f.limit ?? LOG_PAGE_MAX), LOG_PAGE_MAX));
  // Per ID, the index `(work_item_id, id)` (or `(run_id, id)`) is read in order and stops at `limit`.
  const rows = await db.query(
    `SELECT l.* FROM unnest($1::uuid[]) AS k(id)
       CROSS JOIN LATERAL (
         SELECT ${LOG_COLUMNS} FROM run_log WHERE ${column} = k.id ORDER BY id ASC LIMIT $2
       ) l
      ORDER BY l.id ASC`,
    [list, limit],
  );
  return rows.map(toLogEntry);
}
