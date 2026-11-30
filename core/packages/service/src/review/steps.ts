// Shared plumbing for the review module's fix and verify steps: the wall-clock budget, a step
// run that turns start refusals into run reasons, and the run-ending moves.
import {
  type Actor,
  type BriefInput,
  type LogEntryInput,
  type PublishCheck,
  type Run,
  type RunReason,
  StoreConflictError,
  TERMINAL_RUN_STATES,
} from '@asf/api';
import { type RunStepRequest, type RunStepResult, type ServiceContext, StartRefused } from '../context.js';

export const SERVICE: Actor = 'service';

/** How long the review module keeps run text it stores (review briefs, review text, reports). */
export const TEXT_EXPIRY_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** What is left of `timeoutMinutes` for the run, summed over its steps (§12 "Limits"). */
export function budgetLeftMs(run: Run, timeoutMinutes: number): number {
  return timeoutMinutes * 60_000 - run.wallMs;
}

export type StepOutcome =
  | { kind: 'ran'; result: RunStepResult }
  /** A start check refused the step (version, preflight, sandbox) or the executor failed: no output exists. */
  | { kind: 'refused'; reason: RunReason };

export async function runStep(ctx: ServiceContext, req: RunStepRequest): Promise<StepOutcome> {
  try {
    return { kind: 'ran', result: await ctx.steps.runStep(req) };
  } catch (err) {
    if (err instanceof StartRefused) {
      return { kind: 'refused', reason: err.check === 'sandbox-refused' ? 'sandbox' : 'preflight' };
    }
    ctx.log.warn('review.step_error', { runId: req.runId ?? null, kind: req.kind, error: errorName(err) });
    return { kind: 'refused', reason: 'sandbox' };
  }
}

/** Adds a step's wall time and turns to the run (the service owns the wall clock). */
export async function chargeStep(ctx: ServiceContext, runId: string, result: RunStepResult): Promise<void> {
  const run = await ctx.store.getRun(runId);
  if (!run) return;
  await ctx.store.updateRun(runId, {
    wallMs: run.wallMs + Math.max(0, Math.round(result.wallMs)),
    turns: run.turns + Math.max(0, result.result.turns),
  });
}

/**
 * Fails the run (and its item) with `reason`, unless it already ended (a kill raced us).
 * Every move is one transaction with its log rows (the store writes them).
 */
export async function failRun(ctx: ServiceContext, runId: string, reason: RunReason): Promise<void> {
  const run = await ctx.store.getRun(runId);
  if (!run || TERMINAL_RUN_STATES.includes(run.state)) return;
  try {
    await ctx.store.moveRun(runId, {
      from: run.state,
      to: 'failed',
      reason,
      actor: SERVICE,
      item: { from: ['queued', 'running', 'in_review'], to: 'failed' },
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

/** The run reason for a publish refusal. Hostile tars and moved heads have no reason code of their own. */
export function publishReason(check: PublishCheck): RunReason {
  if (check === 'forbidden-path' || check === 'hidden-text') return check;
  return 'harness';
}

export function briefInput(body: { title: string; intent: string; acceptance: string[] }): BriefInput {
  return { title: body.title, intent: body.intent, acceptance: [...body.acceptance] };
}

/** Log columns for a run's row. */
export function runRow(run: Run, stepId: string | null = null) {
  return { workItemId: run.workItemId, runId: run.id, stepId, reason: null, actor: SERVICE } as const;
}

export type LogRow = LogEntryInput;

export function errorName(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? `${err.name}:${code}` : err.name;
  }
  return 'unknown';
}
