// Shared plumbing for the review module's fix and verify steps: the wall-clock budget, a step
// run that turns start refusals into run reasons, and the run-ending moves.
import {
  type Actor,
  type BriefInput,
  briefInputOf,
  CI_WAIT_EXPIRY_DAYS,
  canMoveItem,
  type PublishCheck,
  type Run,
  type RunFailCheck,
  type RunReason,
  type StepBlocker,
  StoreConflictError,
  TERMINAL_RUN_STATES,
} from '@asf/api';
import type { Pr, Repo } from '@asf/seams';
import { type RunStepRequest, type RunStepResult, type ServiceContext, StartRefused, StepPaused } from '../context.js';
import { blockedComment, parkBlocked } from '../run/blocked.js';
import { SandboxStartRefused, StepDeferred } from '../run/places.js';

export const SERVICE: Actor = 'service';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The CI-wait deadline for a run that goes (back) to waiting on CI now (m3). */
export function ciWaitExpiry(now: Date): Date {
  return new Date(now.getTime() + CI_WAIT_EXPIRY_DAYS * DAY_MS);
}

/** Re-read right before a forge side effect: a run a kill or expiry ended meanwhile does nothing more (m1). */
export async function runIs(ctx: ServiceContext, runId: string, state: Run['state']): Promise<boolean> {
  return (await ctx.store.getRun(runId))?.state === state;
}

/**
 * What is left of `timeoutMinutes` for the run, summed over its steps (§12 "Limits"). GH-104: counted
 * from `budgetFromMs`, the `wallMs` at which an owner action restarted the budget (null: from the
 * start of the run, exactly as before).
 */
export function budgetLeftMs(run: Pick<Run, 'wallMs' | 'budgetFromMs'>, timeoutMinutes: number): number {
  return timeoutMinutes * 60_000 - (run.wallMs - (run.budgetFromMs ?? 0));
}

export type StepOutcome =
  | { kind: 'ran'; result: RunStepResult }
  /** A start check refused the step (version, preflight, sandbox) or the executor failed: no output exists. */
  | { kind: 'refused'; reason: RunReason }
  /** The factory was paused before the step began (invariant 16): nothing ran. */
  | { kind: 'paused' }
  /** Review fixes S2, C2, C3: the budget or the provider's answer deferred the step: nothing is published, the work waits. */
  | { kind: 'deferred'; deferred: StepDeferred };

/** A refused start's run reason (v0.6, request V6-9: the sandbox gates and the proxy too). */
const START_REFUSED_REASON: Readonly<Record<StartRefused['check'], RunReason>> = {
  'harness-version': 'preflight',
  preflight: 'preflight',
  'sandbox-refused': 'sandbox',
  'isolation-floor': 'isolation-unavailable',
  'egress-open-private': 'preflight',
  'limits-over-ceiling': 'preflight',
  'proxy-refused': 'sandbox',
  // v1.x MAP: a reader app's head unreadable or over the reader cap.
  'reader-unavailable': 'preflight',
};

export async function runStep(ctx: ServiceContext, req: RunStepRequest): Promise<StepOutcome> {
  try {
    return { kind: 'ran', result: await ctx.steps.runStep(req) };
  } catch (err) {
    if (err instanceof StepPaused) return { kind: 'paused' };
    if (err instanceof StepDeferred) return { kind: 'deferred', deferred: err };
    if (err instanceof SandboxStartRefused && err.reason === 'route-changed')
      return { kind: 'refused', reason: err.reason };
    if (err instanceof StartRefused) {
      return { kind: 'refused', reason: START_REFUSED_REASON[err.check] };
    }
    ctx.log.warn('review.step_error', { runId: req.runId ?? null, kind: req.kind, error: errorName(err) });
    return { kind: 'refused', reason: 'sandbox' };
  }
}

/**
 * Fails the run (and its item) with `reason`, unless it already ended (a kill raced us).
 * Every move is one transaction with its log rows (the store writes them).
 */
export async function failRun(
  ctx: ServiceContext,
  runId: string,
  reason: RunReason,
  check?: RunFailCheck,
): Promise<void> {
  const run = await ctx.store.getRun(runId);
  if (!run || TERMINAL_RUN_STATES.includes(run.state)) return;
  if (reason === 'route-changed') {
    // Review fix C9 (plan 3.6 step 3): a waiting run whose route the map no longer selects is
    // cancelled into the digest, not failed.
    const item = await ctx.store.getWorkItem(run.workItemId);
    try {
      await ctx.store.moveRun(runId, {
        from: run.state,
        to: 'cancelled',
        reason,
        actor: SERVICE,
        // An item with a live run is never `failed` (a new run always moves its item to `queued` first), so
        // `failed -> cancelled` (allowed for the owner's `cancel` since #239) is unreachable here.
        ...(item && canMoveItem(item.state, 'cancelled')
          ? { item: { from: item.state, to: 'cancelled' as const } }
          : {}),
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
    }
    return;
  }
  try {
    await ctx.store.moveRun(runId, {
      from: run.state,
      to: 'failed',
      reason,
      actor: SERVICE,
      // Issue #12: the service check that failed it, on the `run.transition` row.
      ...(check !== undefined ? { check } : {}),
      item: { from: ['queued', 'running', 'in_review'], to: 'failed' },
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

/**
 * GH-143: a blocker no fix can clear (a conflict fix neither). Nothing is published; the run parks
 * `waiting (blocked)`, and one fixed-text comment gives the masked reason.
 */
export async function parkFix(
  ctx: ServiceContext,
  f: { run: Run; repo: Repo; pr: Pr },
  stepId: string,
  blocker: StepBlocker,
): Promise<void> {
  const runId = f.run.id;
  let masked: string;
  try {
    masked = await parkBlocked(ctx, f.run, stepId, 'fix', blocker);
  } catch (err) {
    if (err instanceof StoreConflictError && err.code === 'state') return; // killed meanwhile
    ctx.log.warn('review.block_failed', { runId, error: errorName(err) });
    return failRun(ctx, runId, 'harness', 'park-failed');
  }
  await ctx.forge
    .comment(f.repo, f.pr.number, blockedComment(masked))
    .catch(() => ctx.log.warn('review.comment_failed', { runId }));
}

/**
 * The run reason for a publish refusal, as the worker (WP-12) maps it: an unusable tar is a bad
 * output (`harness`); a moved head means the branch changed under the step (`checks`).
 */
export function publishReason(check: PublishCheck): RunReason {
  if (check === 'forbidden-path' || check === 'hidden-text') return check;
  return check === 'head-moved' ? 'checks' : 'harness';
}

/** The accepted brief as a step sees it (`briefInputOf`; GH-121 spec 2: with its `network` sources). */
export function briefInput(body: Parameters<typeof briefInputOf>[0]): BriefInput {
  return briefInputOf(body);
}

/** Log columns for a run's row. */
export function runRow(run: Run, stepId: string | null = null) {
  return { workItemId: run.workItemId, runId: run.id, stepId, reason: null, actor: SERVICE } as const;
}

export function errorName(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? `${err.name}:${code}` : err.name;
  }
  return 'unknown';
}
