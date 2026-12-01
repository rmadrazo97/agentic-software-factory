import { type Actor, type RunStep, type StepEnd, type StepKind, StoreConflictError } from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, lockItem } from './items.js';
import { appendLog, decisionForStep } from './log.js';
import { STEP_COLUMNS, toStep } from './rows.js';

const HASH = /^[0-9a-f]{64}$/;

export async function startStep(
  db: Db,
  i: { runId: string | null; workItemId: string; kind: StepKind; mcpTokenHash: string | null; actor: Actor },
): Promise<RunStep> {
  if ((i.kind === 'triage') !== (i.runId === null)) {
    throw new StoreInputError('step', 'a triage step has no run; every other step has one');
  }
  if (i.mcpTokenHash !== null && !HASH.test(i.mcpTokenHash)) {
    throw new StoreInputError('step', 'mcpTokenHash must be a sha256 hex digest');
  }
  return db.atomic(async (t) => {
    // The item lock serialises seq allocation for the item.
    await lockItem(t, i.workItemId);
    if (i.runId !== null) {
      if (!isUuid(i.runId)) throw new StoreConflictError('not-found', 'run not found');
      const runs = await t.query<{ work_item_id: string; state: string }>(
        'SELECT work_item_id, state FROM runs WHERE id = $1',
        [i.runId],
      );
      const run = runs[0];
      if (!run || run.work_item_id !== i.workItemId) throw new StoreConflictError('not-found', 'run not found');
      if (!['queued', 'running', 'waiting'].includes(run.state)) {
        throw new StoreConflictError('state', `run is ${run.state}, cannot start a step`);
      }
    }
    const rows = await t.query(
      `INSERT INTO run_steps (run_id, work_item_id, seq, kind, mcp_token_hash)
       VALUES ($1, $2, (SELECT coalesce(max(seq), 0) + 1 FROM run_steps WHERE work_item_id = $2), $3, $4)
       RETURNING ${STEP_COLUMNS}`,
      [i.runId, i.workItemId, i.kind, i.mcpTokenHash],
    );
    const step = toStep(rows[0] ?? {});
    await appendLog(t, {
      event: 'step.started',
      data: { kind: step.kind, seq: step.seq },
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
    workItemId: step.workItemId,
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

async function failSteps(db: Db, where: string, params: readonly unknown[], actor: Actor): Promise<RunStep[]> {
  const rows = await db.query<{ id: string; wall_ms: string }>(
    `SELECT id, greatest(0, floor(extract(epoch FROM now() - started_at) * 1000))::bigint AS wall_ms
     FROM run_steps WHERE state = 'running' ${where} FOR UPDATE`,
    params,
  );
  const ended: RunStep[] = [];
  for (const row of rows) {
    ended.push(await finishStepIn(db, row.id, { ...FAILED_END, wallMs: Number(row.wall_ms) }, actor));
  }
  return ended;
}

/** Start-up recovery for steps: every `running` step ends `failed`, its wall time added to its run. */
export function failRunningSteps(db: Db, actor: Actor): Promise<RunStep[]> {
  return failSteps(db, '', [], actor);
}

/** One `running` step whose executor is gone ends `failed`; null when it is not `running`. */
export async function failOrphanStep(db: Db, id: string, actor: Actor): Promise<RunStep | null> {
  if (!isUuid(id)) return null;
  const ended = await db.atomic((t) => failSteps(t, 'AND id = $1', [id], actor));
  return ended[0] ?? null;
}

export async function setStepCommit(db: Db, id: string, commitSha: string): Promise<void> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'step not found');
  const rows = await db.query('UPDATE run_steps SET commit_sha = $2 WHERE id = $1 RETURNING id', [id, commitSha]);
  if (!rows[0]) throw new StoreConflictError('not-found', 'step not found');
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

export async function getRunningStep(db: Db): Promise<RunStep | null> {
  const rows = await db.query(`SELECT ${STEP_COLUMNS} FROM run_steps WHERE state = 'running'`);
  return rows[0] ? toStep(rows[0]) : null;
}

export async function findRunningStepByTokenHash(db: Db, hash: string): Promise<RunStep | null> {
  if (!HASH.test(hash)) return null;
  const rows = await db.query(`SELECT ${STEP_COLUMNS} FROM run_steps WHERE state = 'running' AND mcp_token_hash = $1`, [
    hash,
  ]);
  return rows[0] ? toStep(rows[0]) : null;
}
