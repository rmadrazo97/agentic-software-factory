// v0.8 agentic defence (plan-v0.8-security §4, §5 VS-4): the Postgres `DepWatchStore` over
// `depwatch_runs` and the `dep_*` columns of `work_items` (migration `20261208000000002_defence.sql`).
// Counts, fixed-table paths, keys and times only: no package name, advisory ID or text is stored
// here (the wake-up's fixed fields live in the `event.item_opened` row). The database holds the
// rules too: `dep_key` and the times are set once, `private` never goes back, occurrences only grow,
// and one open item per app and key (`work_items_open_dep_key`).
import {
  ADVISORY_ECOSYSTEMS,
  type Actor,
  type AdvisoryEcosystem,
  type DepItem,
  type DepWatchRun,
  type DepWatchStore,
  StoreConflictError,
} from '@asf/api';
import type { Db, Row } from './db.js';
import { StoreInputError } from './errors.js';
import { appendLog } from './log.js';

const DEP_KEY_RE = /^security-update:([a-z]{2,16}):[0-9a-f]{64}$/;
const APP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const PATH_RE = /^[A-Za-z0-9._/-]{1,512}$/;
/** `depwatch_runs.not_watched` holds at most this many paths (the table's CHECK). */
export const NOT_WATCHED_MAX = 64;
const CLOSED = ['merged', 'cancelled'];
const DAY_MS = 24 * 60 * 60 * 1000;

const ITEM_COLUMNS = `id, key, app, dep_key, private, dep_first_seen_at, dep_published_at, occurrences`;

function toItem(r: Row): DepItem {
  return {
    workItemId: String(r.id),
    key: String(r.key),
    app: String(r.app),
    depKey: String(r.dep_key),
    private: r.private === true,
    firstSeenAt: r.dep_first_seen_at as Date,
    publishedAt: (r.dep_published_at as Date | null) ?? null,
    occurrences: Number(r.occurrences),
  };
}

function toRun(r: Row): DepWatchRun {
  return {
    app: String(r.app),
    ranAt: r.ran_at as Date,
    packages: Number(r.packages),
    failed: r.failed === true,
    notWatched: [...(r.not_watched as string[])],
    notChecked: Number(r.not_checked),
  };
}

function count(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0;
}

function validDate(d: unknown): d is Date {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

function checkRun(r: DepWatchRun): void {
  if (
    !APP_RE.test(r.app) ||
    !validDate(r.ranAt) ||
    !count(r.packages) ||
    !count(r.notChecked) ||
    typeof r.failed !== 'boolean' ||
    !Array.isArray(r.notWatched) ||
    r.notWatched.length > NOT_WATCHED_MAX ||
    r.notWatched.some((p) => typeof p !== 'string' || !PATH_RE.test(p) || p.split('/').some((s) => s === '..'))
  ) {
    throw new StoreInputError('item', 'depwatch run refused');
  }
}

function ecosystemOf(depKey: string): AdvisoryEcosystem | null {
  const m = DEP_KEY_RE.exec(depKey);
  const eco = m?.[1];
  return eco !== undefined && (ADVISORY_ECOSYSTEMS as readonly string[]).includes(eco)
    ? (eco as AdvisoryEcosystem)
    : null;
}

export async function recordDepWatchRun(db: Db, r: DepWatchRun): Promise<void> {
  checkRun(r);
  await db.atomic(async (t) => {
    await t.query(
      `INSERT INTO depwatch_runs (app, ran_at, packages, failed, not_watched, not_checked)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [r.app, r.ranAt, r.packages, r.failed, r.notWatched, r.notChecked],
    );
    await appendLog(t, {
      event: 'depwatch.ran',
      data: { packages: r.packages, notWatched: r.notWatched.length, notChecked: r.notChecked, failed: r.failed },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: r.failed ? 'failed' : 'ok',
      reason: null,
      actor: 'service',
    });
  });
}

export async function depWatchRuns(db: Db, i: { from: Date; to: Date }): Promise<DepWatchRun[]> {
  const rows = await db.query(
    `SELECT app, ran_at, packages, failed, not_watched, not_checked FROM depwatch_runs
      WHERE ran_at >= $1 AND ran_at < $2 ORDER BY ran_at ASC, id ASC`,
    [i.from, i.to],
  );
  return rows.map(toRun);
}

export async function openDepItem(db: Db, app: string, depKey: string): Promise<DepItem | null> {
  if (!APP_RE.test(app) || ecosystemOf(depKey) === null) return null;
  const rows = await db.query(
    `SELECT ${ITEM_COLUMNS} FROM work_items
      WHERE app = $1 AND dep_key = $2 AND state <> ALL($3::text[])`,
    [app, depKey, CLOSED],
  );
  return rows[0] ? toItem(rows[0]) : null;
}

export async function markDepItem(
  db: Db,
  i: {
    workItemId: string;
    depKey: string;
    ecosystem: AdvisoryEcosystem;
    firstSeenAt: Date;
    publishedAt: Date | null;
    private: boolean;
    actor: Actor;
  },
): Promise<DepItem> {
  if (
    ecosystemOf(i.depKey) !== i.ecosystem ||
    !validDate(i.firstSeenAt) ||
    (i.publishedAt !== null && !validDate(i.publishedAt)) ||
    typeof i.private !== 'boolean'
  ) {
    throw new StoreInputError('item', 'dep item mark refused');
  }
  let rows: Row[];
  try {
    // Once: `dep_key` NULL -> key (or the same key again, to raise `private`); the times keep their
    // first value; `private` only goes false -> true. Open security-update event items only.
    rows = await db.query(
      `UPDATE work_items
          SET dep_key = $2,
              dep_first_seen_at = COALESCE(dep_first_seen_at, $3),
              dep_published_at = COALESCE(dep_published_at, $4),
              private = private OR $5,
              updated_at = now()
        WHERE id = $1 AND event_kind = 'security-update' AND (dep_key IS NULL OR dep_key = $2)
          AND state <> ALL($6::text[])
        RETURNING ${ITEM_COLUMNS}`,
      [i.workItemId, i.depKey, i.firstSeenAt, i.publishedAt, i.private, CLOSED],
    );
  } catch (e) {
    // A second open item of the same app and key (`work_items_open_dep_key`).
    if (e instanceof StoreConflictError && e.code === 'unique') {
      throw new StoreConflictError('state', 'an open item holds this key already');
    }
    throw e;
  }
  if (!rows[0]) throw new StoreConflictError('state', 'not an open security item of this key');
  return toItem(rows[0]);
}

export async function addDepOccurrence(
  db: Db,
  i: { workItemId: string; at: Date; actor: Actor },
): Promise<DepItem> {
  if (!validDate(i.at)) throw new StoreInputError('item', 'dep occurrence refused');
  const rows = await db.query(
    `UPDATE work_items SET occurrences = occurrences + 1, updated_at = now()
      WHERE id = $1 AND dep_key IS NOT NULL AND state <> ALL($2::text[])
      RETURNING ${ITEM_COLUMNS}`,
    [i.workItemId, CLOSED],
  );
  if (!rows[0]) throw new StoreConflictError('state', 'not an open watch item');
  return toItem(rows[0]);
}

export async function depFixRunsOn(db: Db, app: string, day: Date): Promise<number> {
  if (!validDate(day)) throw new StoreInputError('item', 'day refused');
  const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM runs r JOIN work_items w ON w.id = r.work_item_id
      WHERE w.app = $1 AND w.dep_key IS NOT NULL AND r.created_at >= $2 AND r.created_at < $3`,
    [app, start, new Date(start.getTime() + DAY_MS)],
  );
  return Number(rows[0]?.n ?? 0);
}

export function depWatchStore(db: Db): DepWatchStore {
  return {
    recordDepWatchRun: (r) => recordDepWatchRun(db, r),
    depWatchRuns: (i) => depWatchRuns(db, i),
    openDepItem: (app, depKey) => openDepItem(db, app, depKey),
    markDepItem: (i) => markDepItem(db, i),
    addDepOccurrence: (i) => addDepOccurrence(db, i),
    depFixRunsOn: (app, day) => depFixRunsOn(db, app, day),
  };
}
