// A fix step (plan §6, §12; D16): red checks or the owner's "request changes" start one, within
// the run's budget of two. The step runs on the branch head, publishes what exists, and the run
// goes back to waiting on CI (then verify again).

import type { Readable } from 'node:stream';
import {
  type EffectiveConfig,
  type FixInput,
  FixInputSchema,
  type LogEntryInput,
  mask,
  type Repo,
  type Run,
  STEP_LIMITS,
  type StepReport,
  StepReportSchema,
  StoreConflictError,
  specDir,
  type WorkItem,
} from '@asf/api';
import { type Pr, type Review, readTar, type TarEntry } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { levelGate } from '../run/level.js';
import { deferRun } from '../run/proxy-lost.js';
import { checkWriteScope } from '../run/scope.js';
import { inline } from './render.js';
import { type Check, fixAllowed } from './rules.js';
import {
  briefInput,
  budgetLeftMs,
  ciWaitExpiry,
  errorName,
  failRun,
  publishReason,
  runIs,
  runRow,
  runStep,
  SERVICE,
} from './steps.js';

export interface FixRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  config: EffectiveConfig;
  cause: 'checks' | 'review';
  failedChecks: readonly Check[];
  /** The owner's changes-requested review (cause `review`). */
  review?: Review;
  /** Log rows to write in the same transaction as the fix start (newly seen reviews). */
  extraLog?: readonly LogEntryInput[];
}

/** Cut to `max` UTF-16 units without splitting a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

export async function startFix(ctx: ServiceContext, f: FixRequest): Promise<void> {
  const { run } = f;
  const seen = f.extraLog ?? [];
  const endWith = async (reason: 'checks' | 'limit' | 'harness') => {
    for (const row of seen) await ctx.store.appendLog(row);
    await failRun(ctx, run.id, reason);
  };
  if (!fixAllowed(run.fixSteps)) return endWith('checks');
  const budgetMs = budgetLeftMs(run, f.config.runner.timeoutMinutes);
  if (budgetMs <= 0) return endWith('limit');
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief || !run.headSha) return endWith('harness');

  // The masked review text reaches the agent only through `get_step_input` (held in memory).
  const reviewText = f.review ? cut(mask(f.review.body), STEP_LIMITS.reviewText) : undefined;
  const input: FixInput = FixInputSchema.parse({
    kind: 'fix',
    key: f.item.key,
    app: run.app,
    brief: briefInput(brief.body),
    failedChecks: f.failedChecks
      .slice(0, STEP_LIMITS.failedChecksMax)
      .map((c) => ({ name: inline(c.name, STEP_LIMITS.checkName) || 'check', conclusion: c.status })),
    ...(reviewText !== undefined ? { reviewText } : {}),
  });

  // v0.8 (3.5, identity 8; request V8-9 §6): no fix while the accountable person's level is gone;
  // the run keeps waiting (its CI or review wait) and the poller tries again on a later tick.
  if (!(await levelGate(ctx, f.config, f.item)).go) return;
  // v0.8 (inv-83; security review 3): no fix for a killed app (its waiting runs were cancelled by
  // the kill; this covers one that raced it). An unreadable block starts nothing (fail closed).
  if (ctx.control.appKilled) {
    let blocked: boolean;
    try {
      blocked = await ctx.control.appKilled(run.app);
    } catch {
      blocked = true;
    }
    if (blocked) return;
  }

  const fixSteps = run.fixSteps + 1;
  try {
    await ctx.store.tx(async (q) => {
      // The review that asked for this fix is recorded with it, so it is acted on exactly once.
      for (const row of seen) await q.appendLog(row);
      // Invariant 16 (M1): refused, and nothing recorded, when a pause landed after our check.
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'running',
        unlessPaused: true,
        actor: SERVICE,
        ...(f.item.state === 'in_review' ? { item: { from: 'in_review' as const, to: 'running' as const } } : {}),
      });
      // The tier judged the head this fix replaces; verify chooses it again for the new head
      // (as `headMoved` does), so no view shows an unverified head with the old tier.
      await q.updateRun(run.id, { fixSteps, tier: null });
      await q.appendLog({
        ...runRow(run),
        event: 'fix.started',
        // The review is named, so a fix lost to a crash reopens it (`fix.lost`, lifecycle review H1).
        data: { cause: f.cause, fixSteps, ...(f.review ? { reviewId: f.review.id } : {}) },
        decision: 'ok',
      });
    });
  } catch (err) {
    if (err instanceof StoreConflictError) return; // killed or moved meanwhile
    throw err;
  }

  const outcome = await runStep(ctx, {
    kind: 'fix',
    workItemId: run.workItemId,
    runId: run.id,
    // The executor gives a run's step the locked pack's stdin whatever is passed (V3-15 choice 1).
    stdinText: ctx.pack.stdin.fix,
    input,
    checkout: { repo: f.repo, commit: run.headSha },
    budgetMs,
  });
  // Paused after the run turned `running`, before the step began: nothing ran (as the worker does).
  if (outcome.kind === 'paused') return failRun(ctx, run.id, 'interrupted');
  // Review fixes S2, C2, C3: the run waits (requeued, held for the month), never failed for it.
  if (outcome.kind === 'deferred') {
    await deferRun(ctx, run, outcome.deferred);
    return;
  }
  if (outcome.kind === 'refused') return failRun(ctx, run.id, outcome.reason);
  const { result } = outcome;
  // A kill cancelled the run and ended the step: nothing is published (as the worker does).
  if (result.killed) return;
  // `report`: the fix's validated claim for the PR body (null after a timeout); WP-13 masks it.
  // Held live (isolation review 5): a kill during the publish aborts it and waits for it, so
  // nothing is pushed or opened once the kill returns.
  const publish = async (report: StepReport | null) => {
    const found = result.worktree;
    if (!found) return null;
    // Lifecycle review L3: a fix on a Program pull request may change its spec files only.
    const worktree = f.item.route === 'program' ? await programScoped(ctx, f, run.headSha as string, found) : found;
    if (worktree === null) return { kind: 'refused' as const, check: 'forbidden-path' as const, paths: [] };
    // Decided while still held: a kill waiting on this publish has not cancelled the run yet.
    return ctx.steps.holdLive({ runId: run.id, workItemId: run.workItemId, stepId: result.stepId }, async (signal) => {
      // A kill after the step ended (m1) or during the publish: nothing more is pushed.
      const ended = async () => signal.aborted || !(await runIs(ctx, run.id, 'running'));
      if (await ended()) return 'ended' as const;
      try {
        return await ctx.publisher.publishStep(run.id, result.stepId, worktree, { report, signal });
      } catch (err) {
        if (await ended()) return 'ended' as const;
        ctx.log.warn('review.publish_error', { runId: run.id, error: errorName(err) });
        return null;
      }
    });
  };
  if (result.timedOut) {
    // §7, §12: at the limit, publish what exists, then fail with `limit` (or the publish refusal).
    const p = await publish(null);
    if (p === 'ended') return;
    return failRun(ctx, run.id, p?.kind === 'refused' ? publishReason(p.check) : 'limit');
  }
  const report = result.result.ok ? StepReportSchema.safeParse(result.result.structured) : null;
  if (!report?.success) return failRun(ctx, run.id, 'harness');
  const p = await publish(report.data);
  if (p === 'ended') return;
  if (!p) return failRun(ctx, run.id, 'sandbox');
  if (p.kind === 'refused') return failRun(ctx, run.id, publishReason(p.check));
  // `unchanged`: the fix changed nothing. It still counts; CI and verify read the same head again.

  const summary = mask(report.data.summary);
  const tests = report.data.testsRun.map(
    (t) => `- ${t.passed ? 'passed' : 'failed'}: \`${inline(t.command, 300).replace(/`/g, "'")}\``,
  );
  const body = [
    `### Fix step ${fixSteps} · ${f.item.key} · run ${run.id}`,
    `Cause: ${f.cause === 'checks' ? 'red checks' : 'changes requested'}.`,
    '',
    "**Agent's claim (not verified)**",
    '',
    `> ${inline(summary, STEP_LIMITS.reportSummary)}`,
    ...(tests.length > 0 ? ['', ...tests] : []),
  ].join('\n');
  await ctx.forge
    .comment(f.repo, f.pr.number, body)
    .catch(() => ctx.log.warn('review.comment_failed', { runId: run.id }));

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
  }
}

/**
 * The write-scope pre-check of a fix on a Program pull request (lifecycle review L3): the pull
 * request holds specs only (§3.2), so a fix may change `specs/<key>/<n>-<slug>.md` and nothing
 * else. Null when it changed anything else, or the parent cannot be read (fail closed).
 */
async function programScoped(
  ctx: ServiceContext,
  f: FixRequest,
  parentCommit: string,
  worktree: Readable,
): Promise<Readable | null> {
  let parent: TarEntry[];
  try {
    parent = await readTar(
      // v1.x MAP: in the run's app view, as the fix step's own checkout (see the worker's check).
      await ctx.publisher.checkout({
        repo: f.repo,
        commit: parentCommit,
        deny: f.config.policy.deny,
        apps: [f.run.app],
        remember: false,
      }),
    );
  } catch {
    return null;
  }
  const r = await checkWriteScope(worktree, parent, [`${specDir(f.item.key)}/*-*.md`]);
  if (r.ok) return r.worktree;
  ctx.log.warn('review.fix_scope_refused', { runId: f.run.id, paths: r.paths.length });
  return null;
}
