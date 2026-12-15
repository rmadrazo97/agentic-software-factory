// Masked text, the factory's own state row, and the CI credential check cache.
import {
  type Actor,
  type AppCheck,
  type FactoryFormat,
  type FactoryState,
  type Repo,
  RUN_TEXT_KINDS,
  type RunTextKind,
  StoreConflictError,
  TEXT_TTL_DAYS,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';
import { encodeCheckDetails, encodeRepo, toAppCheck, toFactoryState } from './rows.js';

// ---- text ----

export async function putText(db: Db, kind: RunTextKind, maskedBody: string, expiresAt: Date): Promise<string> {
  if (!RUN_TEXT_KINDS.includes(kind)) throw new StoreInputError('run', 'unknown text kind');
  const rows = await db.query<{ id: string }>(
    'INSERT INTO run_text (kind, body, expires_at) VALUES ($1, $2, $3) RETURNING id',
    [kind, maskedBody, expiresAt],
  );
  return String(rows[0]?.id);
}

export async function getText(db: Db, id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const rows = await db.query<{ body: string }>('SELECT body FROM run_text WHERE id = $1 AND expires_at > now()', [id]);
  return rows[0]?.body ?? null;
}

/**
 * Past `expires_at` at the caller's `now`, or (v0.4 §3.4 step 1, the backstop) created more than
 * `TEXT_TTL_DAYS` before the database's own `now()`, whatever `expires_at` says: no caller clock
 * or call-site expiry can keep text past 30 days (inv-34).
 *
 * v0.6 (plan-v0.6 §6, §13 call 7): the same statement prunes `egress_denials` first seen more than
 * `TEXT_TTL_DAYS` before the database's `now()` (a denied host is run-chosen text). Only the
 * database clock counts for them, so a caller's clock can neither keep nor drop one early. The
 * count returned stays the `run_text` rows (`text.expired { texts }`); `runs.egress_denied` keeps
 * the run's total.
 */
export async function deleteExpiredTexts(db: Db, now: Date): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `WITH gone AS (
       DELETE FROM run_text WHERE expires_at <= $1 OR created_at < now() - make_interval(days => $2) RETURNING 1),
     denials AS (
       DELETE FROM egress_denials WHERE first_at < now() - make_interval(days => $2) RETURNING 1)
     SELECT (SELECT count(*)::int FROM gone) AS n, (SELECT count(*)::int FROM denials) AS d`,
    [now, TEXT_TTL_DAYS],
  );
  return rows[0]?.n ?? 0;
}

// ---- factory state ----

// v0.8 (V8-1): the operations columns of the launch migration.
const FACTORY_COLUMNS =
  'control_repo, applied_commit, last_failed_commit, paused, pause_reason, model_map, ' +
  'restore_checked_at, last_dump_at, last_dump_name, last_dump_counts, last_offered_release, offered_at';
/** Pause reasons are codes (`owner`, `kill-all`, a start-up reason), never free text. */
const PAUSE_REASON = /^[a-z][a-z0-9-]{0,63}$/;

async function lockFactory(db: Db): Promise<FactoryState> {
  const rows = await db.query(`SELECT ${FACTORY_COLUMNS} FROM factory_state WHERE id = 1 FOR UPDATE`);
  if (!rows[0]) throw new StoreConflictError('not-found', 'factory_state row missing');
  return toFactoryState(rows[0]);
}

export async function getFactoryState(db: Db): Promise<FactoryState> {
  const rows = await db.query(`SELECT ${FACTORY_COLUMNS} FROM factory_state WHERE id = 1`);
  if (!rows[0]) throw new StoreConflictError('not-found', 'factory_state row missing');
  return toFactoryState(rows[0]);
}

export async function setPaused(
  db: Db,
  i: { paused: boolean; reason: string | null; killLive: boolean; actor: Actor },
): Promise<FactoryState> {
  const reason = i.paused ? i.reason : null;
  if (reason !== null && !PAUSE_REASON.test(reason))
    throw new StoreInputError('pause-reason', 'pause reason must be a code');
  return db.atomic(async (t) => {
    await lockFactory(t);
    const rows = await t.query(
      `UPDATE factory_state SET paused = $1, pause_reason = $2 WHERE id = 1 RETURNING ${FACTORY_COLUMNS}`,
      [i.paused, reason],
    );
    const base = { workItemId: null, runId: null, stepId: null, decision: 'ok', reason: null, actor: i.actor } as const;
    if (i.paused) await appendLog(t, { ...base, event: 'factory.paused', data: { killLive: i.killLive } });
    else await appendLog(t, { ...base, event: 'factory.resumed', data: {} });
    return toFactoryState(rows[0] ?? {});
  });
}

export async function setApplied(
  db: Db,
  i: { controlRepo: Repo; commit: string; modelMap: Record<string, string>; actor: Actor },
): Promise<FactoryState> {
  return db.atomic(async (t) => {
    const current = await lockFactory(t);
    // Tier IDs are write-once (§9): a tier keeps its model ID, and a tier once mapped stays mapped.
    for (const [tier, model] of Object.entries(i.modelMap)) {
      const was = current.modelMap[tier];
      if (was !== undefined && was !== model) throw new StoreConflictError('version', `model ID of ${tier} changed`);
    }
    const modelMap = { ...current.modelMap, ...i.modelMap };
    // plan-ofs WP6b (review of #204): once an OFS tree has applied, a legacy apply never writes
    // (S13 in the store too, in this transaction). A legacy row (format NULL) updates as before. Read
    // through `to_jsonb`, so a store that has not run `ofs_format` yet (new code, old schema) applies.
    const rows = await t.query(
      `UPDATE factory_state SET control_repo = $1, applied_commit = $2, model_map = $3
       WHERE id = 1 AND (to_jsonb(factory_state) ->> 'format') IS DISTINCT FROM 'ofs'
       RETURNING ${FACTORY_COLUMNS}`,
      [encodeRepo(i.controlRepo), i.commit, JSON.stringify(modelMap)],
    );
    if (rows.length === 0) {
      throw new StoreConflictError('state', 'an OFS tree is applied; a legacy tree cannot be applied over it');
    }
    await appendLog(t, {
      event: 'config.applied',
      data: { commit: i.commit },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return toFactoryState(rows[0] ?? {});
  });
}

/**
 * plan-ofs WP6b (§7.1a, §11.2): `factory_state.format` and `applied_settings`, read through
 * `to_jsonb` so a store that has not run `ofs_format` reads as legacy with no settings (never an
 * error). Unset (every legacy install) is legacy.
 */
export async function getFactoryFormat(db: Db): Promise<{ format: FactoryFormat; appliedSettings: unknown }> {
  const rows = await db.query<{ format: string | null; applied_settings: unknown }>(
    "SELECT to_jsonb(s) ->> 'format' AS format, to_jsonb(s) -> 'applied_settings' AS applied_settings FROM factory_state s WHERE s.id = 1",
  );
  if (!rows[0]) throw new StoreConflictError('not-found', 'factory_state row missing');
  const raw = rows[0].format;
  if (raw !== null && raw !== 'legacy' && raw !== 'ofs') {
    throw new StoreConflictError('state', 'factory_state.format holds a value this release does not know');
  }
  const settings = rows[0].applied_settings;
  return { format: raw === 'ofs' ? 'ofs' : 'legacy', appliedSettings: settings === undefined ? null : settings };
}

/**
 * plan-ofs WP6b: `setApplied` for an OFS tree. In the same transaction it records the commit, the
 * write-once model map (as `setApplied`), `format = 'ofs'` and the validated code half of the
 * service config (`applied_settings`, a JSON object). The legacy `setApplied` never touches either.
 */
export async function setAppliedOfs(
  db: Db,
  i: {
    controlRepo: Repo;
    commit: string;
    modelMap: Record<string, string>;
    appliedSettings: Readonly<Record<string, unknown>>;
    actor: Actor;
  },
): Promise<FactoryState> {
  if (typeof i.appliedSettings !== 'object' || i.appliedSettings === null || Array.isArray(i.appliedSettings)) {
    throw new StoreInputError('applied-settings', 'applied settings must be an object');
  }
  return db.atomic(async (t) => {
    const current = await lockFactory(t);
    for (const [tier, model] of Object.entries(i.modelMap)) {
      const was = current.modelMap[tier];
      if (was !== undefined && was !== model) throw new StoreConflictError('version', `model ID of ${tier} changed`);
    }
    const modelMap = { ...current.modelMap, ...i.modelMap };
    const rows = await t.query(
      `UPDATE factory_state SET control_repo = $1, applied_commit = $2, model_map = $3, format = 'ofs',
       applied_settings = $4 WHERE id = 1 RETURNING ${FACTORY_COLUMNS}`,
      [encodeRepo(i.controlRepo), i.commit, JSON.stringify(modelMap), JSON.stringify(i.appliedSettings)],
    );
    await appendLog(t, {
      event: 'config.applied',
      data: { commit: i.commit },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return toFactoryState(rows[0] ?? {});
  });
}

export async function setLastFailed(
  db: Db,
  i: { commit: string; problems: number; rules: string[]; actor: Actor },
): Promise<FactoryState> {
  return db.atomic(async (t) => {
    await lockFactory(t);
    const rows = await t.query(
      `UPDATE factory_state SET last_failed_commit = $1 WHERE id = 1 RETURNING ${FACTORY_COLUMNS}`,
      [i.commit],
    );
    await appendLog(t, {
      event: 'config.refused',
      // The event keeps at most 20 rule codes; `problems` still counts them all.
      data: { commit: i.commit, problems: i.problems, rules: i.rules.slice(0, 20) },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: i.actor,
    });
    return toFactoryState(rows[0] ?? {});
  });
}

// ---- CI credential check cache ----

export async function getAppCheck(db: Db, app: string, checkName: string, treeSha: string): Promise<AppCheck | null> {
  const rows = await db.query(
    `SELECT app, check_name, tree_sha, result, details, at FROM app_checks
     WHERE app = $1 AND check_name = $2 AND tree_sha = $3`,
    [app, checkName, treeSha],
  );
  return rows[0] ? toAppCheck(rows[0]) : null;
}

export async function putAppCheck(db: Db, c: AppCheck): Promise<void> {
  await db.query(
    `INSERT INTO app_checks (app, check_name, tree_sha, result, details, at) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (app, check_name, tree_sha) DO UPDATE SET result = EXCLUDED.result, details = EXCLUDED.details,
       at = EXCLUDED.at`,
    [c.app, c.checkName, c.treeSha, c.result, JSON.stringify(encodeCheckDetails(c.details)), c.at],
  );
}
