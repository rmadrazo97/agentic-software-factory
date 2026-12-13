// AU-12: a conflict fix. When a factory pull request conflicts with its base (the forge says it
// cannot merge it: `mergeable` false, GitHub's "dirty"), the run gets one fix step whose task is
// to merge the base branch into the run's branch and resolve the conflicts, keeping both sides'
// intent, then run the app's checks. Its budget is its own (`CONFLICT_STEPS_DEFAULT`, counted
// from the run's log), apart from the checks and review fix budget (`run.fixSteps`).
//
// When the budget is spent, or the step fails, leaves conflict markers, or the merge cannot be
// made, the pull request is handed to a person: one `conflict.needs_you` row per head, and the
// item shows "needs you: conflict". The run keeps waiting (never failed for it); a push to the
// branch (the person's resolution) moves the head, and the poller carries on from there.
//
// A step that reports a blocker parks the run `blocked` instead, as a checks or review fix does
// (`parkFix`). When that park cannot be stored, the run fails (`park-failed`), also as there.
//
// S-M5 (whole-release review): an unattended step that pushes a merge commit needs a switch. It
// runs only while `policy.conflictSteps` is set (its budget), or `fixSteps` is set, or the autopilot
// is on (`conflictFixOn`). With none, the poller never calls `conflictPhase`: a conflicting pull
// request goes on as before AU-12 (checked, verified, and refused `not-mergeable` at merge) and
// waits for a person.
import {
  type EffectiveConfig,
  type FixInput,
  FixInputSchema,
  type LogEntryInput,
  mask,
  notesPutBackLine,
  type Run,
  STEP_LIMITS,
  type StepReport,
  StepReportSchema,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { Pr, Repo } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { prepareMerge } from '../publish/merge.js';
import { levelGate } from '../run/level.js';
import { deferRun } from '../run/proxy-lost.js';
import { keepReport, memoryForFix, putBackIn } from '../run/short-memory.js';
import { conflictState } from './conflict-state.js';
import { isUndoRun } from './needs-person.js';
import { inline } from './render.js';
import {
  briefInput,
  budgetLeftMs,
  ciWaitExpiry,
  errorName,
  failRun,
  parkFix,
  runIs,
  runRow,
  runStep,
  SERVICE,
} from './steps.js';

/** Conflict fix steps a run may take (its own budget, apart from the checks and review fixes). */
export const CONFLICT_STEPS_DEFAULT = 1;

/**
 * S-M5: whether conflict fixes are on: `conflictSteps` or `fixSteps` set, or the autopilot on (the
 * effective policy carries `autopilot` only then). Off: the poller treats a conflict as before AU-12.
 */
export function conflictFixOn(
  policy: Pick<EffectiveConfig['policy'], 'conflictSteps' | 'fixSteps' | 'autopilot'>,
): boolean {
  return policy.conflictSteps !== undefined || policy.fixSteps !== undefined || policy.autopilot !== undefined;
}

/** S-M5: the run's conflict budget: `conflictSteps` when set (0 hands over at once), else the default. */
export function conflictBudget(policy: Pick<EffectiveConfig['policy'], 'conflictSteps'>): number {
  return policy.conflictSteps ?? CONFLICT_STEPS_DEFAULT;
}

export interface ConflictFacts {
  config: EffectiveConfig;
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
}

type Why = 'budget' | 'unresolved' | 'step-failed' | 'unreadable';

async function handOver(
  ctx: ServiceContext,
  run: Run,
  headSha: string,
  why: Why,
  i: { baseSha: string | null; used: number },
): Promise<void> {
  await ctx.store.appendLog({
    ...runRow(run),
    event: 'conflict.needs_you',
    data: { headSha, baseSha: i.baseSha, why, conflictSteps: i.used },
    decision: 'info',
  });
  ctx.log.warn('review.conflict_needs_you', { runId: run.id, why });
}

/**
 * The poller's step for a pull request that conflicts with its base. It never moves the run
 * past its wait otherwise: a conflicting pull request is not checked, verified or merged.
 */
export async function conflictPhase(ctx: ServiceContext, f: ConflictFacts): Promise<void> {
  const { run } = f;
  const headSha = run.headSha;
  if (headSha === null) return;
  const state = await conflictState(ctx, run.id);
  if (state.handedHead === headSha) return; // already with a person: wait for their push
  if (await ctx.control.paused()) return;
  // V1 plan, item 7: no agent writes code on an undo's pull request; it is asked for again instead.
  if (state.used >= conflictBudget(f.config.policy) || (await isUndoRun(ctx, run.id))) {
    await handOver(ctx, run, headSha, 'budget', { baseSha: null, used: state.used });
    return;
  }
  if (budgetLeftMs(run, f.config.runner.timeoutMinutes) <= 0) {
    await handOver(ctx, run, headSha, 'budget', { baseSha: null, used: state.used });
    return;
  }
  // As a checks or review fix: no step while the accountable person's level is gone, and none for
  // a killed app (an unreadable block starts nothing). The run waits; a later tick tries again.
  if (!(await levelGate(ctx, f.config, f.item)).go) return;
  if (ctx.control.appKilled) {
    let blocked: boolean;
    try {
      blocked = await ctx.control.appKilled(run.app);
    } catch {
      blocked = true;
    }
    if (blocked) return;
  }
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) return handOver(ctx, run, headSha, 'unreadable', { baseSha: null, used: state.used });

  // The base head is read before the mirror fetch, so the fetch brings that commit in.
  let base: string;
  let merge: Awaited<ReturnType<typeof prepareMerge>>;
  try {
    base = (await ctx.forge.defaultBranch(f.repo)).sha;
    const { gitDir } = await ctx.forge.mirror(f.repo);
    merge = await prepareMerge(gitDir, headSha, base);
  } catch (err) {
    ctx.log.warn('review.conflict_merge_unreadable', { runId: run.id, error: errorName(err) });
    return; // the forge or the mirror is down: tried again next tick
  }
  if (!merge) return handOver(ctx, run, headSha, 'unreadable', { baseSha: base, used: state.used });

  const conflictSteps = state.used + 1;
  const input: FixInput = FixInputSchema.parse({
    kind: 'fix',
    key: f.item.key,
    app: run.app,
    brief: briefInput(brief.body),
    failedChecks: [],
    conflict: {
      baseSha: base,
      paths: merge.conflicted
        .slice(0, STEP_LIMITS.failedChecksMax)
        .map((p) => inline(p, STEP_LIMITS.reportedPath) || 'path'),
    },
    ...(await memoryForFix(ctx, f)),
  });
  try {
    await ctx.store.tx(async (q) => {
      // Invariant 16 (M1): refused, and nothing recorded, when a pause landed after our check.
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'running',
        unlessPaused: true,
        actor: SERVICE,
        ...(f.item.state === 'in_review' ? { item: { from: 'in_review' as const, to: 'running' as const } } : {}),
      });
      // The tier judged a head this fix replaces (as a checks or review fix does).
      // GH-104: and an incomplete verify of it (the head is being replaced).
      await q.updateRun(run.id, { tier: null, verifyIncomplete: null });
      await q.appendLog({
        ...runRow(run),
        event: 'fix.started',
        data: { cause: 'conflict', fixSteps: run.fixSteps, conflictSteps },
        decision: 'ok',
      } as LogEntryInput);
    });
  } catch (err) {
    if (err instanceof StoreConflictError) return; // killed or moved meanwhile
    throw err;
  }

  const backToWaiting = async (why: Why | null) => {
    try {
      await ctx.store.moveRun(run.id, {
        from: 'running',
        to: 'waiting',
        waitKind: 'ci',
        expiresAt: ciWaitExpiry(ctx.clock.now()),
        actor: SERVICE,
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
      return; // ended meanwhile (a kill): nothing is handed over
    }
    if (why) await handOver(ctx, run, headSha, why, { baseSha: base, used: conflictSteps });
  };

  const outcome = await runStep(ctx, {
    kind: 'fix',
    workItemId: run.workItemId,
    runId: run.id,
    stdinText: ctx.pack.stdin.fix,
    input,
    checkout: { repo: f.repo, commit: merge.commit },
    budgetMs: budgetLeftMs(run, f.config.runner.timeoutMinutes),
  });
  // Paused, deferred or killed: as a checks or review fix.
  if (outcome.kind === 'paused') return failRun(ctx, run.id, 'interrupted');
  if (outcome.kind === 'deferred') {
    await deferRun(ctx, run, outcome.deferred);
    return;
  }
  if (outcome.kind === 'refused') {
    if (outcome.reason === 'route-changed') return failRun(ctx, run.id, outcome.reason);
    return backToWaiting('step-failed');
  }
  const { result } = outcome;
  if (result.killed) return;
  const report = !result.timedOut && result.result.ok ? StepReportSchema.safeParse(result.result.structured) : null;
  if (!report?.success) return backToWaiting('step-failed');
  // Nothing is published, and the next tick starts no other step: the run waits for the owner.
  if (report.data.blocker) return parkFix(ctx, f, result.stepId, report.data.blocker);
  if (!result.worktree) return backToWaiting('step-failed');
  const worktree = result.worktree;
  const p = await ctx.steps.holdLive(
    { runId: run.id, workItemId: run.workItemId, stepId: result.stepId },
    async (signal) => {
      const ended = async () => signal.aborted || !(await runIs(ctx, run.id, 'running'));
      if (await ended()) return 'ended' as const;
      try {
        return await ctx.publisher.publishStep(run.id, result.stepId, worktree, {
          report: report.data as StepReport,
          signal,
          merge: { commit: merge.commit, base, conflicted: merge.conflicted },
        });
      } catch (err) {
        if (await ended()) return 'ended' as const;
        ctx.log.warn('review.publish_error', { runId: run.id, error: errorName(err) });
        return null;
      }
    },
  );
  if (p === 'ended') return;
  if (p?.kind !== 'published') {
    return backToWaiting(p?.kind === 'refused' && p.check === 'conflict-unresolved' ? 'unresolved' : 'step-failed');
  }
  const putBack = putBackIn(p);
  await keepReport(ctx, run.id, result.stepId, report.data, { outcome: p.kind, cause: 'conflict' }, putBack);

  const summary = mask(report.data.summary);
  const body = [
    `### Conflict fix ${conflictSteps} · ${f.item.key} · run ${run.id}`,
    `Cause: the pull request conflicted with its base; merged base \`${base.slice(0, 12)}\` into this branch.`,
    '',
    "**Agent's claim (not verified)**",
    '',
    `> ${inline(summary, STEP_LIMITS.reportSummary)}`,
    ...(putBack ? ['', notesPutBackLine(putBack)] : []),
  ].join('\n');
  await ctx.forge
    .comment(f.repo, f.pr.number, body)
    .catch(() => ctx.log.warn('review.comment_failed', { runId: run.id }));
  await backToWaiting(null);
}
