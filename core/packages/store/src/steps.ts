import {
  type Actor,
  type AppStepReportText,
  type AppStepStats,
  type RunStep,
  type RunStepKind,
  ShaSchema,
  type StepEnd,
  type StepReportText,
  type StepState,
  StoreConflictError,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, lockItem } from './items.js';
import { appendLog, decisionForStep } from './log.js';
import { STEP_COLUMNS, toStep } from './rows.js';
import { putText } from './state.js';

const HASH = /^[0-9a-f]{64}$/;

export interface StartStepInput {
  runId: string | null;
  /**
   * v0.8 (V8-1): null only for the build step of a replay run (`runs_replay_form`: no item). api's
   * port still types it `string` (request V8-1 §4); the store already takes the replay form.
   */
  workItemId: string | null;
  kind: RunStepKind;
  mcpTokenHash: string | null;
  /** v0.2 §3.3: the head a run-less `verify` step (a session review) reviews; omit otherwise. */
  commitSha?: string;
  /** v0.3 §3.5: the core pack the step runs with, a locked commit or `builtin` (`step.started`). */
  pack?: string;
  /** Decision 93: the sandbox slot the step holds (1 to 4; default 1). */
  slot?: number;
  actor: Actor;
}

/**
 * Which steps may lack a run (the database's `run_steps_runless` and `run_steps_triage_runless`
 * checks, refused here first with a code): triage never has one; a `verify` step may, and then
 * names its head; every other kind always has one. Only a run-less `verify` step names a head at
 * start. An `undo` step has no agent, so it has no run token.
 */
function checkStepShape(i: StartStepInput): void {
  const runless = i.runId === null;
  if (i.kind === 'triage' && !runless) throw new StoreInputError('step', 'a triage step has no run');
  if (runless && i.kind !== 'triage' && i.kind !== 'verify') {
    throw new StoreInputError('step', `a ${i.kind} step needs a run`);
  }
  const sessionVerify = runless && i.kind === 'verify';
  if (sessionVerify && i.commitSha === undefined) {
    throw new StoreInputError('step', 'a verify step with no run names the head it reviews');
  }
  if (!sessionVerify && i.commitSha !== undefined) {
    throw new StoreInputError('step', 'only a verify step with no run names a head at start');
  }
  if (i.commitSha !== undefined && !ShaSchema.safeParse(i.commitSha).success) {
    throw new StoreInputError('step', 'commitSha must be a git object id');
  }
  if (i.kind === 'undo' && i.mcpTokenHash !== null) throw new StoreInputError('step', 'an undo step has no run token');
  if (i.mcpTokenHash !== null && !HASH.test(i.mcpTokenHash)) {
    throw new StoreInputError('step', 'mcpTokenHash must be a sha256 hex digest');
  }
  if (i.pack !== undefined && i.pack !== 'builtin' && !ShaSchema.safeParse(i.pack).success) {
    throw new StoreInputError('step', 'pack must be a git object id or builtin');
  }
  if (i.slot !== undefined && !(Number.isInteger(i.slot) && i.slot >= 1 && i.slot <= 4)) {
    throw new StoreInputError('step', 'slot must be 1 to 4');
  }
}

/**
 * v0.8 (plan-v0.8 3.6, inv-80): a replay run's build step. The run row's lock serialises its seq;
 * only a `running` replay run takes one, and only a build step (no triage, fix or verify: there is
 * no pull request and no item).
 */
/**
 * A step of a run with no item: a replay run's `build` step (v0.8, inv-80), or (v0.8 agentic
 * defence, TRG-4) an `alert` run's one `scan` step, or (v1.x TRG) a `schedule` run's. Any other
 * pairing is refused.
 */
async function startReplayStep(db: Db, i: StartStepInput & { runId: string }): Promise<RunStep> {
  if (i.kind !== 'build' && i.kind !== 'scan' && i.kind !== 'ask') {
    throw new StoreInputError('step', 'a run with no item has build (replay), scan (alert) or ask (ask) steps only');
  }
  if (!isUuid(i.runId)) throw new StoreConflictError('not-found', 'run not found');
  // v1.x: a `schedule` run's scan step (TRG), an `ask` run's ask step (ASK).
  const triggers = i.kind === 'build' ? ['replay'] : i.kind === 'scan' ? ['alert', 'schedule'] : ['ask'];
  return db.atomic(async (t) => {
    const runs = await t.query<{ trigger: string; state: string }>(
      'SELECT trigger, state FROM runs WHERE id = $1 FOR UPDATE',
      [i.runId],
    );
    const run = runs[0];
    if (!run || !triggers.includes(run.trigger)) throw new StoreConflictError('not-found', 'run not found');
    if (run.state !== 'running') throw new StoreConflictError('state', `run is ${run.state}, cannot start a step`);
    const rows = await t.query(
      `INSERT INTO run_steps (run_id, work_item_id, seq, kind, mcp_token_hash, slot)
       VALUES ($1, NULL, (SELECT coalesce(max(seq), 0) + 1 FROM run_steps WHERE run_id = $1), $2, $3, $4)
       RETURNING ${STEP_COLUMNS}`,
      [i.runId, i.kind, i.mcpTokenHash, i.slot ?? 1],
    );
    const step = toStep(rows[0] ?? {});
    await appendLog(t, {
      event: 'step.started',
      data: { kind: step.kind, seq: step.seq, ...(i.pack !== undefined ? { pack: i.pack } : {}) },
      workItemId: null,
      runId: step.runId,
      stepId: step.id,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return step;
  });
}

export async function startStep(db: Db, i: StartStepInput): Promise<RunStep> {
  checkStepShape(i);
  if (i.workItemId === null) {
    if (i.runId === null) throw new StoreInputError('step', 'a step with no item belongs to a replay or alert run');
    return startReplayStep(db, { ...i, runId: i.runId });
  }
  const workItemId = i.workItemId;
  return db.atomic(async (t) => {
    // The item lock serialises seq allocation for the item.
    await lockItem(t, workItemId);
    if (i.runId !== null) {
      if (!isUuid(i.runId)) throw new StoreConflictError('not-found', 'run not found');
      const runs = await t.query<{ work_item_id: string; state: string }>(
        'SELECT work_item_id, state FROM runs WHERE id = $1',
        [i.runId],
      );
      const run = runs[0];
      if (!run || run.work_item_id !== workItemId) throw new StoreConflictError('not-found', 'run not found');
      if (!['queued', 'running', 'waiting'].includes(run.state)) {
        throw new StoreConflictError('state', `run is ${run.state}, cannot start a step`);
      }
    } else if (i.kind === 'verify') {
      // A session review reads the item's accepted brief (§3.3: no accepted brief, no step).
      const accepted = await t.query(`SELECT 1 FROM briefs WHERE work_item_id = $1 AND status = 'accepted'`, [
        workItemId,
      ]);
      if (!accepted[0]) throw new StoreConflictError('state', 'item has no accepted brief');
    }
    const rows = await t.query(
      `INSERT INTO run_steps (run_id, work_item_id, seq, kind, mcp_token_hash, commit_sha, slot)
       VALUES ($1, $2, (SELECT coalesce(max(seq), 0) + 1 FROM run_steps WHERE work_item_id = $2), $3, $4, $5, $6)
       RETURNING ${STEP_COLUMNS}`,
      [i.runId, workItemId, i.kind, i.mcpTokenHash, i.commitSha ?? null, i.slot ?? 1],
    );
    const step = toStep(rows[0] ?? {});
    await appendLog(t, {
      event: 'step.started',
      data: { kind: step.kind, seq: step.seq, ...(i.pack !== undefined ? { pack: i.pack } : {}) },
      workItemId: step.workItemId,
      runId: step.runId,
      stepId: step.id,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return step;
  });
}

/** Ends a `running` step and logs `step.ended`. Call inside `atomic`. */
export async function finishStepIn(db: Db, id: string, end: StepEnd, actor: Actor): Promise<RunStep> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'step not found');
  const locked = await db.query<{ state: string }>('SELECT state FROM run_steps WHERE id = $1 FOR UPDATE', [id]);
  if (!locked[0]) throw new StoreConflictError('not-found', 'step not found');
  if (locked[0].state !== 'running') throw new StoreConflictError('state', `step is ${locked[0].state}`);
  const rows = await db.query(
    `UPDATE run_steps SET state = $2, exit_code = $3, turns = $4, reported_cost_usd = $5,
       ended_at = greatest(now(), started_at)
     WHERE id = $1 RETURNING ${STEP_COLUMNS}`,
    [id, end.state, end.exitCode, end.turns, end.reportedCostUsd],
  );
  const step = toStep(rows[0] ?? {});
  // The run's wall clock and turns move with the step's end, so neither is lost to a crash.
  if (step.runId !== null) {
    await db.query('UPDATE runs SET wall_ms = wall_ms + $2, turns = turns + $3 WHERE id = $1', [
      step.runId,
      Math.max(0, Math.round(end.wallMs)),
      end.turns ?? 0,
    ]);
  }
  await appendLog(db, {
    event: 'step.ended',
    data: {
      kind: step.kind,
      state: end.state,
      exitCode: end.exitCode,
      timedOut: end.timedOut,
      turns: end.turns,
      reportedCostUsd: end.reportedCostUsd,
      permissionDenials: end.permissionDenials,
      errorCode: end.errorCode,
      wallMs: end.wallMs,
    },
    // v0.8: a replay run's step has no item (read as '').
    workItemId: step.workItemId === '' ? null : step.workItemId,
    runId: step.runId,
    stepId: step.id,
    decision: decisionForStep(end.state),
    reason: null,
    actor,
  });
  return step;
}

export function finishStep(db: Db, id: string, end: StepEnd, actor: Actor): Promise<RunStep> {
  return db.atomic((t) => finishStepIn(t, id, end, actor));
}

const FAILED_END: Omit<StepEnd, 'wallMs'> = {
  state: 'failed',
  exitCode: null,
  timedOut: false,
  turns: null,
  reportedCostUsd: null,
  permissionDenials: 0,
  errorCode: null,
};

/**
 * The time a lost step is charged (v0.3 §3.3, lifecycle review M1): from its start to its last
 * heartbeat (`seen_at`), in milliseconds. Nothing before the first beat, and never the downtime
 * after a crash: the service saw the step run until `seen_at`, no longer.
 */
export const LOST_STEP_WALL_MS_SQL = `greatest(0, floor(extract(epoch FROM least(coalesce(seen_at, started_at), now()) - started_at) * 1000))::bigint`;

/** The charge of a lost step, capped (`capMs` null: uncapped). */
export function lostStepWallMs(charged: number, capMs: number | null): number {
  const ms = Math.max(0, charged);
  return capMs === null ? ms : Math.min(ms, Math.max(0, Math.floor(capMs)));
}

async function failSteps(
  db: Db,
  where: string,
  params: readonly unknown[],
  actor: Actor,
  capMs: number | null,
): Promise<RunStep[]> {
  const rows = await db.query<{ id: string; wall_ms: string }>(
    `SELECT id, ${LOST_STEP_WALL_MS_SQL} AS wall_ms
     FROM run_steps WHERE state = 'running' ${where} FOR UPDATE`,
    params,
  );
  const ended: RunStep[] = [];
  for (const row of rows) {
    const wallMs = lostStepWallMs(Number(row.wall_ms), capMs);
    ended.push(await finishStepIn(db, row.id, { ...FAILED_END, wallMs }, actor));
  }
  return ended;
}

/** Start-up recovery for steps: every `running` step ends `failed`, its seen time added to its run. */
export function failRunningSteps(db: Db, actor: Actor): Promise<RunStep[]> {
  return failSteps(db, '', [], actor, null);
}

/**
 * One `running` step whose executor is gone ends `failed`, charged up to its last heartbeat and
 * at most `capMs`; null when it is not `running`.
 */
export async function failOrphanStep(db: Db, id: string, actor: Actor, capMs?: number): Promise<RunStep | null> {
  if (!isUuid(id)) return null;
  if (capMs !== undefined && (!Number.isFinite(capMs) || capMs < 0)) {
    throw new StoreInputError('step', 'capMs must be a non-negative number');
  }
  const ended = await db.atomic((t) => failSteps(t, 'AND id = $1', [id], actor, capMs ?? null));
  return ended[0] ?? null;
}

/** The executor's heartbeat: a `running` step was seen now (a no-op for any other step). */
export async function touchStep(db: Db, id: string): Promise<void> {
  if (!isUuid(id)) return;
  await db.query(`UPDATE run_steps SET seen_at = now() WHERE id = $1 AND state = 'running'`, [id]);
}

export async function setStepCommit(db: Db, id: string, commitSha: string): Promise<void> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'step not found');
  const rows = await db.query('UPDATE run_steps SET commit_sha = $2 WHERE id = $1 RETURNING id', [id, commitSha]);
  if (!rows[0]) throw new StoreConflictError('not-found', 'step not found');
}

/** Run head and step commit, one transaction (lifecycle review L1). */
export async function recordPushedCommit(db: Db, runId: string, stepId: string, commitSha: string): Promise<void> {
  if (!isUuid(runId) || !isUuid(stepId)) throw new StoreConflictError('not-found', 'step not found');
  await db.atomic(async (t) => {
    const steps = await t.query('UPDATE run_steps SET commit_sha = $3 WHERE id = $2 AND run_id = $1 RETURNING id', [
      runId,
      stepId,
      commitSha,
    ]);
    if (!steps[0]) throw new StoreConflictError('not-found', 'step not found');
    const runs = await t.query('UPDATE runs SET head_sha = $2 WHERE id = $1 RETURNING id', [runId, commitSha]);
    if (!runs[0]) throw new StoreConflictError('not-found', 'run not found');
  });
}

/** Text row and pointer, one transaction: a refused step leaves no text behind. */
export async function setStepReport(
  db: Db,
  i: { runId: string; stepId: string; maskedReport: string; expiresAt: Date },
): Promise<void> {
  if (!isUuid(i.runId) || !isUuid(i.stepId)) throw new StoreConflictError('not-found', 'step not found');
  await db.atomic(async (t) => {
    const textId = await putText(t, 'report', i.maskedReport, i.expiresAt);
    const steps = await t.query('UPDATE run_steps SET report_text_id = $3 WHERE id = $2 AND run_id = $1 RETURNING id', [
      i.runId,
      i.stepId,
      textId,
    ]);
    if (!steps[0]) throw new StoreConflictError('not-found', 'step not found');
  });
}

/** Read through the step's pointer, never by text kind: `report` rows hold other texts too. */
export async function listStepReports(db: Db, runId: string): Promise<StepReportText[]> {
  if (!isUuid(runId)) return [];
  // The pointer outlives the expiry until the next sweep, so the expiry is checked here as `getText` does.
  const rows = await db.query<{ id: string; seq: number; kind: RunStepKind; body: string }>(
    `SELECT s.id, s.seq, s.kind, t.body
     FROM run_steps s JOIN run_text t ON t.id = s.report_text_id AND t.expires_at > now()
     WHERE s.run_id = $1 ORDER BY s.seq`,
    [runId],
  );
  return rows.map((r) => ({ stepId: r.id, seq: Number(r.seq), kind: r.kind, body: r.body }));
}

/**
 * The context browser: `app`'s unexpired step reports, newest first. Read through the step's pointer
 * (the partial `run_steps_report_text` index holds only steps with a report), then the run, which
 * must be the app's: another app's report is never read. No migration: no new index.
 */
export async function listAppStepReports(db: Db, app: string, o: { limit: number }): Promise<AppStepReportText[]> {
  const limit = Math.max(1, Math.min(1000, Math.trunc(o.limit)));
  const rows = await db.query<{
    id: string;
    seq: number;
    kind: RunStepKind;
    body: string;
    run_id: string;
    key: string;
    created_at: Date;
    expires_at: Date;
  }>(
    `SELECT s.id, s.seq, s.kind, t.body, s.run_id, w.key, t.created_at, t.expires_at
     FROM run_steps s
     JOIN run_text t ON t.id = s.report_text_id AND t.expires_at > now()
     JOIN runs r ON r.id = s.run_id AND r.app = $1
     JOIN work_items w ON w.id = r.work_item_id
     WHERE s.report_text_id IS NOT NULL
     ORDER BY t.created_at DESC, s.seq DESC, s.id
     LIMIT $2`,
    [app, limit],
  );
  return rows.map((r) => ({
    runId: r.run_id,
    key: r.key,
    stepId: r.id,
    seq: Number(r.seq),
    kind: r.kind,
    body: r.body,
    createdAt: new Date(r.created_at),
    expiresAt: new Date(r.expires_at),
  }));
}

/**
 * The pipeline screen: `app`'s steps grouped by kind, run or no run, and the run's agent where it
 * tells a stage apart (`core:sre` on a build or fix, an event run's; a scan's agent), else null. Two
 * branches, so each reads by the app's own rows: a step of a run through `runs.app` (replay runs left
 * out: they are no pipeline's), a step with no run (triage, a session review) through its work item's
 * `app`. Only the window's steps and the running ones are read. `reviewWaits` counts the app's runs
 * waiting on review now, replay runs left out as well. No migration: no new index (as
 * `listAppStepReports`); `runs` has no index on `app`, so its branch reads `runs` whole, which is small.
 */
export async function appStepStats(db: Db, app: string, o: { since: Date; recent: number }): Promise<AppStepStats> {
  const recent = Math.max(1, Math.min(50, Math.trunc(o.recent)));
  const rows = await db.query<{
    kind: RunStepKind;
    in_run: boolean;
    agent: string | null;
    started: number;
    running: number;
    median_ms: number | string | null;
    recent: StepState[];
  }>(
    `WITH s AS (
       SELECT st.id, st.kind, st.state, st.started_at, st.ended_at, true AS in_run,
         CASE WHEN st.kind = 'scan' OR (st.kind IN ('build', 'fix') AND r.agent = 'core:sre') THEN r.agent END AS agent
       FROM runs r
       JOIN run_steps st ON st.run_id = r.id
       WHERE r.app = $1 AND r.trigger <> 'replay' AND (st.started_at >= $2 OR st.state = 'running')
       UNION ALL
       SELECT st.id, st.kind, st.state, st.started_at, st.ended_at, false AS in_run, NULL AS agent
       FROM work_items w
       JOIN run_steps st ON st.work_item_id = w.id AND st.run_id IS NULL
       WHERE w.app = $1 AND (st.started_at >= $2 OR st.state = 'running')
     )
     SELECT kind, in_run, agent,
       count(*) FILTER (WHERE started_at >= $2)::int AS started,
       count(*) FILTER (WHERE state = 'running')::int AS running,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ended_at - started_at) * 1000)
         FILTER (WHERE ended_at IS NOT NULL AND started_at >= $2) AS median_ms,
       (array_agg(state ORDER BY started_at DESC, id DESC))[1:$3] AS recent
     FROM s
     GROUP BY kind, in_run, agent
     ORDER BY kind, in_run, agent NULLS FIRST`,
    [app, o.since, recent],
  );
  const waits = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM runs
      WHERE app = $1 AND trigger <> 'replay' AND state = 'waiting' AND wait_kind = 'review'`,
    [app],
  );
  const groups = rows.map((r) => ({
    kind: r.kind,
    inRun: r.in_run,
    agent: r.agent,
    started: Number(r.started),
    running: Number(r.running),
    medianMs: r.median_ms === null ? null : Math.round(Number(r.median_ms)),
    recent: [...r.recent].reverse(),
  }));
  return { groups, reviewWaits: Number(waits[0]?.n ?? 0) };
}

export async function getStep(db: Db, id: string): Promise<RunStep | null> {
  if (!isUuid(id)) return null;
  const rows = await db.query(`SELECT ${STEP_COLUMNS} FROM run_steps WHERE id = $1`, [id]);
  return rows[0] ? toStep(rows[0]) : null;
}

export async function listSteps(db: Db, f: { runId?: string; workItemId?: string }): Promise<RunStep[]> {
  if ((f.runId !== undefined && !isUuid(f.runId)) || (f.workItemId !== undefined && !isUuid(f.workItemId))) return [];
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.runId !== undefined) {
    params.push(f.runId);
    where.push(`run_id = $${params.length}`);
  }
  if (f.workItemId !== undefined) {
    params.push(f.workItemId);
    where.push(`work_item_id = $${params.length}`);
  }
  const rows = await db.query(
    `SELECT ${STEP_COLUMNS} FROM run_steps ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY work_item_id, seq`,
    params,
  );
  return rows.map(toStep);
}

/**
 * Each item's summed `reported_cost_usd` (the value its `step.ended` logged: harness-reported, list
 * price, not a bill), over all its steps, triage included. Summed in SQL, so exact; an item with no
 * step that reported a cost has no entry.
 */
export async function reportedCostByItem(db: Db, workItemIds: readonly string[]): Promise<Map<string, number>> {
  const ids = [...new Set(workItemIds.filter(isUuid))];
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const rows = await db.query<{ work_item_id: string; usd: string }>(
    `SELECT work_item_id, sum(reported_cost_usd) AS usd FROM run_steps
      WHERE work_item_id = ANY($1::uuid[]) AND reported_cost_usd IS NOT NULL
      GROUP BY work_item_id`,
    [ids],
  );
  for (const r of rows) out.set(String(r.work_item_id), Number(r.usd));
  return out;
}

/** The `running` step of the lowest slot, if any (with one slot, the one running step). */
export async function getRunningStep(db: Db): Promise<RunStep | null> {
  return (await getRunningSteps(db))[0] ?? null;
}

/** Decision 93: every `running` step, one per slot at most, by slot. */
export async function getRunningSteps(db: Db): Promise<RunStep[]> {
  const rows = await db.query(`SELECT ${STEP_COLUMNS} FROM run_steps WHERE state = 'running' ORDER BY slot`);
  return rows.map(toStep);
}

export async function findRunningStepByTokenHash(db: Db, hash: string): Promise<RunStep | null> {
  if (!HASH.test(hash)) return null;
  const rows = await db.query(`SELECT ${STEP_COLUMNS} FROM run_steps WHERE state = 'running' AND mcp_token_hash = $1`, [
    hash,
  ]);
  return rows[0] ? toStep(rows[0]) : null;
}

/** v0.2 §3.3: run-less `verify` steps of an item on one head, any state, oldest first. */
export async function listSessionVerifySteps(db: Db, workItemId: string, commitSha: string): Promise<RunStep[]> {
  if (!isUuid(workItemId) || !ShaSchema.safeParse(commitSha).success) return [];
  const rows = await db.query(
    `SELECT ${STEP_COLUMNS} FROM run_steps
     WHERE run_id IS NULL AND kind = 'verify' AND work_item_id = $1 AND commit_sha = $2
     ORDER BY seq`,
    [workItemId, commitSha],
  );
  return rows.map(toStep);
}

/** v0.2 §3.3: run-less `verify` steps started at or after `since`, any state (the daily run cap). */
export async function countSessionVerifyStepsSince(db: Db, since: Date): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM run_steps WHERE run_id IS NULL AND kind = 'verify' AND started_at >= $1`,
    [since],
  );
  return rows[0]?.n ?? 0;
}
