import {
  type Actor,
  canMoveItem,
  canMoveRun,
  type NewRun,
  PACKAGE_TOKEN_RE,
  RUN_START_FROM,
  type Run,
  type RunMove,
  type RunPatch,
  type RunStart,
  type RunStartFrom,
  type RunState,
  type RunTrigger,
  SPEND_NOTES,
  type StartClass,
  StoreConflictError,
  type WaitKind,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { asList, isUuid, lockItem, moveItemIn } from './items.js';
import { appendLog, decisionForMove } from './log.js';
import { RUN_COLUMNS, toRun } from './rows.js';

export const WORKER_ID = /^[A-Za-z0-9-]{1,64}$/;

async function selectRun(db: Db, where: string, params: readonly unknown[]): Promise<Run | null> {
  const rows = await db.query(`SELECT ${RUN_COLUMNS} FROM runs r WHERE ${where}`, params);
  return rows[0] ? toRun(rows[0]) : null;
}

/**
 * The classes a new run may be inserted with. `alert` stays for v0.7's rows only (`startClassOf` no
 * longer returns it, and it is claimed as `security`), so an insert naming it is refused.
 */
const INSERT_CLASSES: readonly StartClass[] = ['person-accepted', 'background', 'security'];

/**
 * v0.8 agentic defence (plan-v0.8-security §4, review B4; inv-85): the start class written with the
 * row, never later. The service derives it (`startClassOf`); the store then applies the fast lane's
 * floors from facts it holds under the insert, so a call site that missed one cannot demote a
 * security run: the `alert` trigger, a `private` item (an accepted private raise, or a `MAL-`
 * finding), and an item an earlier run of which was claimed as `security` or `alert` (its retry)
 * are all `security`. A floor only raises a class to `security`, which starts past 80% as
 * `person-accepted` does: it changes no gate, level or tier.
 */
async function insertClass(db: Db, n: Omit<NewRun, 'trigger'>, trigger: RunTrigger): Promise<StartClass> {
  if (!INSERT_CLASSES.includes(n.startClass)) {
    throw new StoreInputError('run', 'a new run is person-accepted, background or security');
  }
  if (n.startClass === 'security' || trigger === 'alert') return 'security';
  const rows = await db.query<{ private: boolean; earlier: boolean }>(
    `SELECT w.private, EXISTS (
       SELECT 1 FROM runs r WHERE r.work_item_id = w.id AND r.start_class IN ('security', 'alert')
     ) AS earlier
     FROM work_items w WHERE w.id = $1`,
    [n.workItemId],
  );
  const item = rows[0];
  return item?.private === true || item?.earlier === true ? 'security' : n.startClass;
}

/** Inserts a `queued` run, its start class with it (inv-85). */
export async function insertRun(db: Db, n: Omit<NewRun, 'trigger'>, trigger: RunTrigger): Promise<Run> {
  if (!isUuid(n.workItemId)) throw new StoreConflictError('not-found', 'work item not found');
  const startClass = await insertClass(db, n, trigger);
  const rows = await db.query<{ id: string }>(
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch,
       start_class)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [
      n.workItemId,
      n.briefId,
      n.app,
      n.lane,
      n.agent,
      trigger,
      n.route,
      // v0.7: the note is `seat`'s only (CHECK `runs_spend_note_seat`); a key route counts instead.
      n.route === 'seat' ? (n.spendNote ?? SPEND_NOTES[0]) : null,
      n.isolationDelivered,
      n.egressDelivered,
      n.harnessType,
      n.harnessVersion,
      n.modelTier,
      n.modelId,
      n.factoryCommit,
      n.appCommit,
      n.branch,
      startClass,
    ],
  );
  const run = await selectRun(db, 'r.id = $1', [rows[0]?.id]);
  if (!run) throw new StoreConflictError('not-found', 'run not found after insert');
  return run;
}

/**
 * The v0.2 `run.created` start fields (§3.5), with the v0.1 defaults (`base`, no pull request).
 * Refused before any write: `session-head` must name its pull request and `base` must not.
 */
export function runStartFields(i: RunStart): { startFrom: RunStartFrom; sessionPr: number | null } {
  const startFrom = i.startFrom ?? 'base';
  const sessionPr = i.sessionPr ?? null;
  if (!RUN_START_FROM.includes(startFrom)) throw new StoreInputError('run', 'unknown startFrom');
  if (sessionPr !== null && !(Number.isSafeInteger(sessionPr) && sessionPr > 0)) {
    throw new StoreInputError('run', 'sessionPr must be a pull request number');
  }
  if (startFrom === 'session-head' && sessionPr === null) {
    throw new StoreInputError('run', 'a session-head start names its pull request');
  }
  if (startFrom === 'base' && sessionPr !== null) throw new StoreInputError('run', 'a base start has no pull request');
  return { startFrom, sessionPr };
}

/**
 * A retry builds the same accepted brief, so it keeps what the owner answered: the new run points to
 * the question and answer texts of the newest earlier run of that brief. Only a pair that still can be
 * read counts (both texts, none expired); otherwise null and the run starts without answers.
 */
async function keepAnswers(db: Db, run: Run): Promise<Run | null> {
  const rows = await db.query<{ id: string }>(
    `UPDATE runs n SET question_text_id = e.question_text_id, answer_text_id = e.answer_text_id
     FROM (
       SELECT r.question_text_id, r.answer_text_id FROM runs r
       JOIN run_text q ON q.id = r.question_text_id AND q.expires_at > now()
       JOIN run_text a ON a.id = r.answer_text_id AND a.expires_at > now()
       WHERE r.work_item_id = $2 AND r.brief_id = $3 AND r.id <> $1
       ORDER BY r.created_at DESC, r.id DESC LIMIT 1
     ) e
     WHERE n.id = $1 RETURNING n.id`,
    [run.id, run.workItemId, run.briefId],
  );
  return rows.length === 0 ? null : selectRun(db, 'r.id = $1', [run.id]);
}

/**
 * `retry`: item `failed` or (v0.2) `cancelled` → `queued` with a new run from the accepted brief.
 * Needs an accepted brief and an earlier run, so a declined or expired draft stays `cancelled`.
 */
export async function createRetryRun(
  db: Db,
  i: { workItemId: string; run: Omit<NewRun, 'briefId' | 'trigger'>; actor: Actor } & RunStart,
): Promise<Run> {
  if (i.run.workItemId !== i.workItemId) throw new StoreInputError('run', 'run.workItemId differs from workItemId');
  const start = runStartFields(i);
  return db.atomic(async (t) => {
    const item = await lockItem(t, i.workItemId);
    if (item.state !== 'failed' && item.state !== 'cancelled') {
      throw new StoreConflictError('state', `item is ${item.state}, cannot retry`);
    }
    const briefs = await t.query<{ id: string }>(
      `SELECT id FROM briefs WHERE work_item_id = $1 AND status = 'accepted'`,
      [i.workItemId],
    );
    const briefId = briefs[0]?.id;
    if (!briefId) throw new StoreConflictError('state', 'item has no accepted brief');
    const earlier = await t.query<{ state: RunState }>('SELECT state FROM runs WHERE work_item_id = $1', [
      i.workItemId,
    ]);
    if (earlier.length === 0) throw new StoreConflictError('state', 'item has no earlier run');
    if (earlier.some((r) => ['queued', 'running', 'waiting'].includes(r.state))) {
      throw new StoreConflictError('state', 'item has a live run');
    }
    const inserted = await insertRun(t, { ...i.run, briefId }, 'retry');
    const run = (await keepAnswers(t, inserted)) ?? inserted;
    await appendLog(t, {
      event: 'run.created',
      data: { trigger: 'retry', briefId, ...start },
      workItemId: i.workItemId,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    await moveItemIn(
      t,
      i.workItemId,
      { from: item.state, to: 'queued', actor: i.actor },
      { runId: run.id, stepId: null },
    );
    return run;
  });
}

export async function getRun(db: Db, id: string): Promise<Run | null> {
  if (!isUuid(id)) return null;
  return selectRun(db, 'r.id = $1', [id]);
}

export async function getActiveRun(db: Db, workItemId: string): Promise<Run | null> {
  if (!isUuid(workItemId)) return null;
  return selectRun(db, `r.work_item_id = $1 AND r.state IN ('queued', 'running', 'waiting')`, [workItemId]);
}

export async function listRuns(
  db: Db,
  f: { states?: readonly RunState[]; workItemId?: string; app?: string; waitKind?: WaitKind; limit?: number },
): Promise<Run[]> {
  if (f.workItemId !== undefined && !isUuid(f.workItemId)) return [];
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.states !== undefined) add('r.state = ANY(?::text[])', f.states);
  if (f.workItemId !== undefined) add('r.work_item_id = ?', f.workItemId);
  if (f.app !== undefined) add('r.app = ?', f.app);
  if (f.waitKind !== undefined) add('r.wait_kind = ?', f.waitKind);
  params.push(Math.max(1, Math.min(f.limit ?? 1000, 1000)));
  const rows = await db.query(
    `SELECT ${RUN_COLUMNS} FROM runs r ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.created_at DESC, r.id DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toRun);
}

/**
 * The queue claim. One statement picks the first claimable `queued` row with
 * `FOR UPDATE SKIP LOCKED` and stamps the claim; a row another worker is claiming is skipped,
 * and a row it already claimed fails the re-check of the WHERE clause on the new version.
 * v0.7 (3.3): a run in the budget queue (`budget_queued_at` set) is not claimable until the sweep
 * takes it out (`setBudgetHold(held: false)`), so a held run never blocks the runs behind it.
 * Order (plan-v0.8-security §4; inv-85): the fast lane first, class `security` and v0.7's `alert`
 * rows, oldest first; then `person-accepted` by its brief's accept time (review fix C1); then every
 * other run by creation. The class is the one written at insert, never a later one. Nothing is
 * preempted: a running run keeps running.
 */
export async function claimNextRun(db: Db, i: { workerId: string; now: Date; leaseMs: number }): Promise<Run | null> {
  if (!WORKER_ID.test(i.workerId)) throw new StoreInputError('worker-id', 'worker id must match [A-Za-z0-9-]{1,64}');
  if (!Number.isFinite(i.leaseMs) || i.leaseMs <= 0) throw new StoreInputError('run', 'leaseMs must be positive');
  return db.atomic(async (t) => {
    const claimed = await t.query<{ id: string; work_item_id: string }>(
      `UPDATE runs SET claimed_by = $1, claimed_at = $2,
         expires_at = $2::timestamptz + make_interval(secs => $3::double precision / 1000)
       WHERE id = (
         SELECT r.id FROM runs r LEFT JOIN briefs b ON b.id = r.brief_id
         WHERE r.state = 'queued' AND r.budget_queued_at IS NULL
           AND (r.claimed_by IS NULL OR r.expires_at IS NULL OR r.expires_at <= $2)
         ORDER BY (r.start_class IS NOT NULL AND r.start_class IN ('security', 'alert')) DESC,
           (r.start_class IS DISTINCT FROM 'person-accepted'),
           CASE WHEN r.start_class = 'person-accepted' THEN b.accepted_at END NULLS LAST,
           r.created_at, r.id
         LIMIT 1
         FOR UPDATE OF r SKIP LOCKED
       ) AND state = 'queued' AND budget_queued_at IS NULL
         AND (claimed_by IS NULL OR expires_at IS NULL OR expires_at <= $2)
       RETURNING id, work_item_id`,
      [i.workerId, i.now, i.leaseMs],
    );
    const row = claimed[0];
    if (!row) return null;
    await appendLog(t, {
      event: 'run.claimed',
      data: { workerId: i.workerId },
      workItemId: row.work_item_id,
      runId: row.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    });
    return selectRun(t, 'r.id = $1', [row.id]);
  });
}

/** Clears the claim, or with `holdUntil` keeps it as a hold that ends then (`claimNextRun` skips the run until). */
export async function releaseClaim(db: Db, runId: string, workerId: string, holdUntil?: Date): Promise<void> {
  if (!isUuid(runId)) return;
  if (holdUntil) {
    await db.query(`UPDATE runs SET expires_at = $3 WHERE id = $1 AND claimed_by = $2 AND state = 'queued'`, [
      runId,
      workerId,
      holdUntil,
    ]);
    return;
  }
  await db.query(
    `UPDATE runs SET claimed_by = NULL, claimed_at = NULL, expires_at = NULL
     WHERE id = $1 AND claimed_by = $2 AND state = 'queued'`,
    [runId, workerId],
  );
}

export async function releaseClaims(db: Db, workerId: string): Promise<number> {
  if (!WORKER_ID.test(workerId)) throw new StoreInputError('worker-id', 'worker id must match [A-Za-z0-9-]{1,64}');
  const rows = await db.query<{ n: number }>(
    `WITH released AS (
       UPDATE runs SET claimed_by = NULL, claimed_at = NULL, expires_at = NULL
       WHERE claimed_by = $1 AND state = 'queued' RETURNING 1
     ) SELECT count(*)::int AS n FROM released`,
    [workerId],
  );
  return rows[0]?.n ?? 0;
}

/** Reads the run with a row lock held to the end of the caller's transaction. */
export async function lockRunRow(db: Db, id: string): Promise<Run | null> {
  if (!isUuid(id)) return null;
  const rows = await db.query(`SELECT ${RUN_COLUMNS} FROM runs r WHERE r.id = $1 FOR UPDATE`, [id]);
  return rows[0] ? toRun(rows[0]) : null;
}

async function lockRun(db: Db, id: string): Promise<{ state: RunState; workItemId: string }> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'run not found');
  const rows = await db.query<{ state: RunState; work_item_id: string }>(
    'SELECT state, work_item_id FROM runs WHERE id = $1 FOR UPDATE',
    [id],
  );
  const row = rows[0];
  if (!row) throw new StoreConflictError('not-found', 'run not found');
  return { state: row.state, workItemId: row.work_item_id };
}

/** Moves a run (and optionally its item) with their log rows. Call inside `atomic`. */
export async function moveRunIn(db: Db, id: string, m: RunMove): Promise<Run> {
  const reason = m.reason ?? null;
  const waitKind = m.to === 'waiting' ? (m.waitKind ?? null) : null;
  if (m.to === 'waiting' && waitKind === null) throw new StoreConflictError('state', 'a waiting run needs a wait kind');
  const ends = m.to === 'failed' || m.to === 'cancelled';
  if (ends && reason === null) throw new StoreConflictError('state', `a ${m.to} run needs a reason`);
  if (!ends && reason !== null) throw new StoreConflictError('state', `no reason allowed moving to ${m.to}`);
  // Issue #12: a failure's check, on the move to `failed` only.
  if (m.check !== undefined && m.to !== 'failed') throw new StoreConflictError('state', 'a check names a failure only');
  const expiresAt = m.expiresAt ?? null;
  if (waitKind !== null && expiresAt === null) {
    throw new StoreConflictError('state', `a run waiting on ${waitKind} needs an expiry`);
  }
  if (m.unlessPaused) {
    // Share lock: `setPaused` (FOR UPDATE) orders strictly before or after this move.
    // plan-ofs WP7a (§7.4): the effective pause, the flag OR (only when the applied tree is OFS) the
    // applied code's `operations.paused`; `setAppliedOfs` takes the same row lock. A legacy row (format
    // NULL, or no `format` column yet) reads the flag alone, as before.
    const st = await db.query<{ paused: boolean }>(
      `SELECT (f.paused OR coalesce(to_jsonb(f) ->> 'format' = 'ofs'
         AND coalesce(to_jsonb(f) #> '{applied_settings,operations,paused}', 'false'::jsonb) <> 'false'::jsonb, false))
         AS paused FROM factory_state f WHERE f.id = 1 FOR SHARE`,
    );
    if (st[0]?.paused !== false) throw new StoreConflictError('state', 'the factory is paused');
  }
  const run = await lockRun(db, id);
  if (!asList(m.from).includes(run.state) || !canMoveRun(run.state, m.to)) {
    throw new StoreConflictError('state', `run is ${run.state}, cannot move to ${m.to}`);
  }
  // expires_at is rewritten on every move: a claim lease never survives as a review deadline.
  // v0.7: leaving `queued` takes the run out of the budget queue (CHECK `runs_budget_queued_while_queued`).
  await db.query(
    `UPDATE runs SET state = $2, wait_kind = $3, reason = $4, expires_at = $5,
       budget_queued_at = CASE WHEN $2 = 'queued' THEN budget_queued_at END WHERE id = $1`,
    [id, m.to, waitKind, reason, expiresAt],
  );
  await appendLog(db, {
    event: 'run.transition',
    data: { from: run.state, to: m.to, waitKind, ...(m.check !== undefined ? { check: m.check } : {}) },
    workItemId: run.workItemId,
    runId: id,
    stepId: null,
    decision: decisionForMove(m.to),
    reason,
    actor: m.actor,
  });
  if (m.item) {
    const itemEnds = m.item.to === 'failed' || m.item.to === 'cancelled';
    await moveItemIn(
      db,
      run.workItemId,
      { from: m.item.from, to: m.item.to, reason: itemEnds ? reason : null, actor: m.actor },
      { runId: id, stepId: null },
    );
  }
  const moved = await selectRun(db, 'r.id = $1', [id]);
  if (!moved) throw new StoreConflictError('not-found', 'run not found');
  return moved;
}

const PATCH_COLUMNS: Record<keyof RunPatch, string> = {
  harnessVersion: 'harness_version',
  appCommit: 'app_commit',
  branch: 'branch',
  headSha: 'head_sha',
  prNumber: 'pr_number',
  controlPrNumber: 'control_pr_number',
  specsTextId: 'specs_text_id',
  onboardReportTextId: 'onboard_report_text_id',
  // v0.6 (V6-0): set at the run's first sandboxed step (migration 20261205000000000_sandbox).
  containment: 'containment',
  turns: 'turns',
  wallMs: 'wall_ms',
  tier: 'tier',
  fixSteps: 'fix_steps',
  // GH-104 (migration 20261212000000000_verify_incomplete).
  verifyIncomplete: 'verify_incomplete',
  budgetFromMs: 'budget_from_ms',
};

export async function updateRun(db: Db, id: string, patch: RunPatch): Promise<Run> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'run not found');
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [key, column] of Object.entries(PATCH_COLUMNS) as [keyof RunPatch, string][]) {
    if (!(key in patch) || patch[key] === undefined) continue;
    params.push(patch[key]);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length > 0) {
    const rows = await db.query(`UPDATE runs SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, params);
    if (!rows[0]) throw new StoreConflictError('not-found', 'run not found');
  }
  const run = await selectRun(db, 'r.id = $1', [id]);
  if (!run) throw new StoreConflictError('not-found', 'run not found');
  return run;
}

export async function countRunsStartedSince(db: Db, since: Date): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM runs r
     WHERE (SELECT min(s.started_at) FROM run_steps s WHERE s.run_id = r.id) >= $1
       -- A question is no request: it has its own cap (20 a person a day) and takes none of these.
       AND r.trigger <> 'ask'`,
    [since],
  );
  return rows[0]?.n ?? 0;
}

export async function countOpenRunPrs(db: Db, lane: string): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM runs
     WHERE lane = $1 AND pr_number IS NOT NULL AND state IN ('running', 'waiting')`,
    [lane],
  );
  return rows[0]?.n ?? 0;
}

/** Start-up recovery for runs: `running` → `failed (interrupted)`, item → `failed` where allowed. */
export async function failRunningRuns(db: Db, actor: Actor): Promise<Run[]> {
  const rows = await db.query<{ id: string; item_state: Parameters<typeof canMoveItem>[0] }>(
    `SELECT r.id, w.state AS item_state FROM runs r JOIN work_items w ON w.id = r.work_item_id
     WHERE r.state = 'running' ORDER BY r.created_at, r.id FOR UPDATE OF r`,
  );
  const moved: Run[] = [];
  for (const row of rows) {
    const moveItem = canMoveItem(row.item_state, 'failed');
    moved.push(
      await moveRunIn(db, row.id, {
        from: 'running',
        to: 'failed',
        reason: 'interrupted',
        actor,
        ...(moveItem ? { item: { from: row.item_state, to: 'failed' as const } } : {}),
      }),
    );
  }
  return moved;
}

// ---- v0.8 agentic defence: the cooldown exception (plan-v0.8-security §4, VS-3; inv-86) ----

/**
 * Writes the one version a run's sandbox package-manager files except from the release age
 * (`runs.cooldown_version`), before any file naming it is written. Set once: the same version again
 * is a no-op, another is refused (the trigger `runs_cooldown_once` holds it too). Refused unless the
 * run is a live (`queued` or `running`) `maintenance` run of trigger `security-update` whose item is
 * not `private`: a `MAL-` finding's item is private, and it never gets an exception (decision 76).
 * The first write logs `cooldown.excepted {runs}`, the app's excepted runs that UTC day. The
 * auto-merge blocker `cooldown-exception` follows from the column (`gates/automerge.ts`).
 */
export async function setCooldownVersion(
  db: Db,
  i: { runId: string; version: string; actor: Actor },
): Promise<{ written: boolean; runs: number }> {
  if (typeof i.version !== 'string' || !PACKAGE_TOKEN_RE.test(i.version)) {
    throw new StoreInputError('run', 'the excepted version is a package version token');
  }
  if (!isUuid(i.runId)) throw new StoreConflictError('not-found', 'run not found');
  return db.atomic(async (t) => {
    const rows = await t.query<{
      state: RunState;
      trigger: string;
      lane: string;
      app: string;
      work_item_id: string;
      cooldown_version: string | null;
      private: boolean;
      event_kind: string | null;
    }>(
      `SELECT r.state, r.trigger, r.lane, r.app, r.work_item_id, r.cooldown_version, w.private, w.event_kind
       FROM runs r JOIN work_items w ON w.id = r.work_item_id WHERE r.id = $1 FOR UPDATE OF r`,
      [i.runId],
    );
    const run = rows[0];
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    const excepted = async () =>
      (
        await t.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM run_log l JOIN runs r ON r.id = l.run_id
           WHERE l.event = 'cooldown.excepted' AND r.app = $1
             AND l.at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
          [run.app],
        )
      )[0]?.n ?? 0;
    if (run.cooldown_version !== null) {
      if (run.cooldown_version !== i.version) {
        throw new StoreConflictError('state', "the run's excepted version is already set");
      }
      return { written: false, runs: await excepted() };
    }
    // A retry of a security-update item's run is that item's fix too (correctness review 11).
    const securityRun =
      run.trigger === 'security-update' || (run.trigger === 'retry' && run.event_kind === 'security-update');
    if (!securityRun || run.lane !== 'maintenance') {
      throw new StoreConflictError('state', 'only an sre run of a security-update item takes a cooldown exception');
    }
    if (run.private) throw new StoreConflictError('state', 'a private (malicious-package) item takes no exception');
    if (run.state !== 'queued' && run.state !== 'running') {
      throw new StoreConflictError('state', `run is ${run.state}, cannot take a cooldown exception`);
    }
    await t.query('UPDATE runs SET cooldown_version = $2 WHERE id = $1', [i.runId, i.version]);
    const runs = (await excepted()) + 1;
    await appendLog(t, {
      event: 'cooldown.excepted',
      data: { runs },
      workItemId: run.work_item_id,
      runId: i.runId,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return { written: true, runs };
  });
}

/** The run's excepted version (`runs.cooldown_version`); null: none written, or no such run. */
export async function cooldownVersionOf(db: Db, runId: string): Promise<string | null> {
  if (!isUuid(runId)) return null;
  const rows = await db.query<{ cooldown_version: string | null }>('SELECT cooldown_version FROM runs WHERE id = $1', [
    runId,
  ]);
  return rows[0]?.cooldown_version ?? null;
}
