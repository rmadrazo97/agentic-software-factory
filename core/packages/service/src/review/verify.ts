// The verify step (plan §6): once CI has finished on the head, a read-only step reviews the diff
// against the brief and returns a `ReviewBrief`. The service masks it, adds the facts it computed
// itself, posts it, sets `factory/verify`, chooses the tier and hands the PR to the owner.
// v0.5 (3.6): with the tier, the report-only "would auto-merge" (`Gates.autoMergeReport`), stored
// on the run (`store.setAutoMergeReport`, `at: tier`). It changes no tier and merges nothing.
// v0.2 (§3.3): the step and the post are shared with session pull requests (`reviewer.ts`); only
// the run's bookkeeping (budget, failure reasons, the review wait) stays in `startVerify`.
import {
  type AutoMergeReportPoint,
  type CheckWeakeningHit,
  type DraftBrief,
  type EffectiveConfig,
  type ItemOrigin,
  type ItemRoute,
  maskDeep,
  REVIEW_WAIT_EXPIRY_DAYS,
  type Repo,
  type ReviewBrief,
  ReviewBriefSchema,
  type Run,
  STEP_LIMITS,
  StoreConflictError,
  specPath,
  splitExplain, // AU-20
  VERIFY_STATUS_CONTEXT,
  type VerifyIncompleteCause,
  type VerifyInput,
  VerifyInputSchema,
  type WorkItem,
} from '@asf/api';
import type { Pr } from '@asf/seams';
// AU-16
import { reviewRiskOf } from '../autopilot/risk.js';
import {
  type AutoMergeReport,
  notBuiltAutoMergeReport,
  type ReviewHeadResult,
  type RunStepResult,
  type ServiceContext,
  type TierDecision,
} from '../context.js';
import { autoMergeModeOf, reviewsOptional } from '../gates/auto-merge.js';
import { joinReports, withCooldownException } from '../gates/automerge.js';
import { headWeakening } from '../gates/check-weakening.js';
import { addBlockers, itemBlockers, type LaunchItemFacts, withNoOwner } from '../gates/launch-blockers.js';
import { readOwnerStatus } from '../gates/owner.js';
import { areaCapHits, chooseTier, coverageFact, neverAutoMergeHits, stricterTier } from '../gates/tier.js';
import { watchFixExempt, withoutDependencyManifest } from '../gates/watch-fix.js';
// AU-1
import { serviceAcceptOf } from '../intake/auto-accept.js';
import { appRelativeFiles, appTier, outsideAppPaths } from '../mounts.js';
import { postStampedComment } from '../publish/stamp.js';
import { verifyTurnsFor } from '../run/limits.js';
import { memoryForVerify } from '../run/short-memory.js';
// AU-8: the listed local skills are read with the factory files.
import { readFactoryFilesAt } from '../skills/read.js';
import { recordExplain } from '../visuals/explain.js'; // AU-20
import { NO_REGISTRY_META } from '../watch/registry.js';
import { maliciousRunGuard } from '../watch/watch.js';
import { readDiff } from './diff.js';
import { inline, renderReviewComment, renderVerifyIncompleteComment } from './render.js';
import { allCriteriaMet, type Check, ciGreen, verifyStatus } from './rules.js';
import {
  briefInput,
  budgetLeftMs,
  DAY_MS,
  errorName,
  failRun,
  runIs,
  runRow,
  runStep,
  SERVICE,
  type StepOutcome,
} from './steps.js';

export interface VerifyRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  config: EffectiveConfig;
  /** The repo's own CI checks on the head (without `factory/*` statuses), all finished. */
  checks: readonly Check[];
}

/** Nothing was posted and no status was set. */
export const NOT_REVIEWED: ReviewHeadResult = { posted: false, statusSet: null, verdict: null };

/**
 * One review of one head, the same for a run pull request and a session one (plan-v0.2 §3.3:
 * the v0.1 verify step, same argv, tools, input and output shapes).
 */
/**
 * Q-M1: whether the service may merge this head by itself as the review brief is written (the
 * lowest tier and "would auto-merge", the switch on, a review-optional repo, not onboarding or a
 * Program). Read from the applied Policy; `tryAutoMerge` reads every fact again before it acts.
 */
function autoMergeCandidate(h: HeadReview, tier: TierDecision, report: AutoMergeReport): boolean {
  if (h.route === 'onboard' || h.route === 'program') return false;
  return (
    tier.tier === 'approve-merge' &&
    report.would &&
    autoMergeModeOf([h.config]) !== null &&
    reviewsOptional([h.config], h.app)
  );
}

export interface HeadReview {
  key: string;
  workItemId: string;
  app: string;
  /** Null for a session pull request: a run-less verify step. */
  runId: string | null;
  repo: Repo;
  pr: Pr;
  config: EffectiveConfig;
  checks: readonly Check[];
  /** The diff base: `pr.baseSha` for a run; the merge base with the default branch for a session head. */
  baseSha: string;
  brief: Pick<DraftBrief, 'title' | 'intent' | 'acceptance'>;
  budgetMs: number;
  /** The owner's answers, for a run's own verify only (`startVerify`). */
  answers?: VerifyInput['answers'];
  /** Globs the checkout takes from the protected head (`SESSION_VERIFY_OVERLAY`); session heads only. */
  overlayProtected?: readonly string[];
  /** The run's item route (v0.3): `program` forces full review. Absent for a session head. */
  route?: ItemRoute | null;
  /** v0.5: the item's origin (`originOf`); `agent` is always an auto-merge blocker (inv-38). */
  origin: ItemOrigin;
  /** v0.8: the run's item, for `non-member` and `below-ship` (absent for a session head). */
  launch?: LaunchItemFacts;
}

/**
 * v0.5: an item's origin for the auto-merge report, read the stricter way: an item with raise
 * state or no requester is an agent's whatever its `origin` says (absent reads as `person` only
 * for a person's item with a requester).
 */
export function originOf(item: Pick<WorkItem, 'origin' | 'raise' | 'requesterId'>): ItemOrigin {
  if (item.origin === 'agent' || (item.raise !== undefined && item.raise !== null) || item.requesterId === null) {
    return 'agent';
  }
  return 'person';
}

/**
 * Reads the diff, builds the `VerifyInput` and runs the verify step. Autonomy AU-4: with
 * `reviewAgent`, the same input on the same head runs the review agent's step instead.
 */
export async function runVerifyStep(
  ctx: ServiceContext,
  h: HeadReview,
  opts: { reviewAgent?: true } = {},
): Promise<{ outcome: StepOutcome; truncated: boolean; turns: number }> {
  const { gitDir } = await ctx.forge.mirror(h.repo);
  const { diff, truncated } = await readDiff(gitDir, h.baseSha, h.pr.headSha);
  // GH-104 spec 2: the turn budget grows with the diff verify reads (after the cut), up to a cap.
  const turns = verifyTurnsFor(Buffer.byteLength(diff, 'utf8'), h.config);
  const input: VerifyInput = VerifyInputSchema.parse({
    kind: 'verify',
    key: h.key,
    brief: briefInput(h.brief),
    baseSha: h.baseSha,
    headSha: h.pr.headSha,
    diff,
    diffTruncated: truncated,
    checks: h.checks.map((c) => ({ name: inline(c.name, STEP_LIMITS.checkName) || 'check', status: c.status })),
    // v0.3 §3.1 step 7 (V3-15 fix): a Spec-route run's verify reads the spec the build worked to.
    ...(h.route === 'spec' ? { specPath: specPath(h.key) } : {}),
    ...(h.answers ? { answers: h.answers } : {}),
  });
  const outcome = await runStep(ctx, {
    kind: 'verify',
    // autonomy AU-4
    ...(opts.reviewAgent === true ? { reviewAgent: true as const } : {}),
    workItemId: h.workItemId,
    ...(h.runId !== null ? { runId: h.runId } : {}),
    stdinText: ctx.pack.stdin.verify,
    input,
    checkout: {
      repo: h.repo,
      commit: h.pr.headSha,
      ...(h.overlayProtected ? { overlayProtected: h.overlayProtected } : {}),
    },
    budgetMs: h.budgetMs,
    maxTurns: turns,
  });
  return { outcome, truncated, turns };
}

/**
 * The numbers (from 1, in the accepted brief's order) of the criteria the review did not find met:
 * `no`, `unclear` or not answered. Empty exactly when `allCriteriaMet`: an answer past the last
 * criterion that is not `yes` names none of them, so all of them stay open (fail closed).
 */
export function openCriteria(review: ReviewBrief, criteria: number): number[] {
  const all = Array.from({ length: Math.max(1, criteria) }, (_, i) => i + 1);
  const open = all.filter((n) => review.acceptance[n - 1]?.met !== 'yes');
  return open.length > 0 || allCriteriaMet(review, criteria) ? open : all;
}

/** The step's review brief, validated and masked; null for a bad or missing output. */
export function parseReview(result: RunStepResult): ReviewBrief | null {
  // AU-20: an offered `explain` is split off before the strict parse (not offered: as before).
  const structured = splitExplain(result.result.structured, result.explainOffered === true).rest;
  const parsed = result.result.ok ? ReviewBriefSchema.safeParse(structured) : null;
  return parsed?.success ? maskDeep(parsed.data) : null;
}

export interface PostedReview {
  statusSet: 'success' | 'failure' | null;
  tier: TierDecision;
  /** v0.5 3.6: the report-only auto-merge evaluation of this head, with this tier. */
  autoMerge: AutoMergeReport;
  posted: boolean;
}

/**
 * Sets `factory/verify` by the v0.1 rule, chooses the tier and posts the review brief comment,
 * all on `h.pr.headSha`. Never merges: the forge's merge is not called from here.
 */
export async function postReview(
  ctx: ServiceContext,
  h: HeadReview,
  review: ReviewBrief,
  truncated: boolean,
  /**
   * Review nit (session reviews): asked again right before the comment, after the status and the
   * tier (a mirror read and a spec load) took their time. False posts no comment.
   */
  beforeComment?: () => Promise<boolean>,
): Promise<PostedReview> {
  const { pr } = h;
  const state = verifyStatus({
    brief: review,
    criteria: h.brief.acceptance.length,
    diffTruncated: truncated,
    ciGreen: ciGreen(h.checks),
  });
  let statusSet: 'success' | 'failure' | null = state;
  try {
    await ctx.forge.setStatus(
      h.repo,
      pr.headSha,
      VERIFY_STATUS_CONTEXT,
      state,
      state === 'success' ? 'Verify passed: every criterion met, CI green' : 'Verify did not pass: full review',
    );
  } catch {
    statusSet = null;
  }

  const tierChecks: Check[] = [...h.checks, ...(statusSet ? [{ name: VERIFY_STATUS_CONTEXT, status: statusSet }] : [])];
  const { tier, autoMerge, weakening } = await judgeHead(
    ctx,
    {
      app: h.app,
      pr: { ...pr, baseSha: h.baseSha },
      repo: h.repo,
      config: h.config,
      route: h.route ?? null,
      origin: h.origin,
      isRun: h.runId !== null,
      runId: h.runId,
      ...(h.launch ? { launch: h.launch } : {}),
    },
    tierChecks,
    truncated,
  );

  const body = renderReviewComment(review, {
    key: h.key,
    runId: h.runId,
    headSha: pr.headSha,
    tier,
    checks: h.checks,
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.files.length,
    neverAutoMerge: neverAutoMergeHits(pr.files),
    // v1.x MAP: area paths are relative to the app root (MAP off: the files as they are).
    areaCapped: areaCapHits(h.config, h.app, appRelativeFiles(h.config, h.app, pr.files)),
    coverage: coverageFact(h.checks),
    diffTruncated: truncated,
    verifyStatus: statusSet,
    // AU-1: an accept by a standing rule or from the tracker is shown on the pull request (§4.7).
    ...(h.runId !== null ? { accepted: await serviceAcceptOf(ctx, h.workItemId) } : {}),
    // AU-16: the change's effective risk (the brief's, raised by the changed paths).
    // Q-M1: the `/approve` hint only where an `/approve` can ship it (an auto-merge candidate).
    ...(h.runId !== null
      ? { risk: await reviewRiskOf(ctx, h.runId, pr.files, h.config, autoMergeCandidate(h, tier, autoMerge)) }
      : {}),
    // autonomy AU-6
    ...(weakening && weakening.length > 0 ? { weakening } : {}),
  });
  if (beforeComment && !(await beforeComment())) {
    ctx.log.info('review.session_head_gone', { prNumber: pr.number });
    return { statusSet, tier, autoMerge, posted: false };
  }
  // A failed comment is retried by nobody on a run (the brief is stored either way), so say so in the log.
  // v0.3 §3.3 (invariant 23): a run's review brief is stamped and posted once per head, so a
  // verify redone after a crash finds its own comment and posts nothing twice.
  const post =
    h.runId === null
      ? ctx.forge.comment(h.repo, pr.number, body)
      : postStampedComment({
          forge: ctx.forge,
          ownComments: (r, n) => ctx.forge.ownComments(r, n),
          repo: h.repo,
          prNumber: pr.number,
          stamp: { purpose: 'review-brief', runId: h.runId, headSha: pr.headSha },
          body,
        });
  const posted = await post.then(
    () => true,
    () => {
      ctx.log.warn('review.comment_failed', { runId: h.runId, prNumber: pr.number });
      return false;
    },
  );
  return { statusSet, tier, autoMerge, posted };
}

/** The v0.1 verify of a run pull request (plan §6); `Reviewer.reviewHead` with a `runId` ends here too. */
export async function startVerify(ctx: ServiceContext, v: VerifyRequest): Promise<ReviewHeadResult> {
  const { run, pr } = v;
  // An onboarding run gets no verify step (v0.3 §3.4): the poller hands both pull requests to the
  // owner as they are (`onboarding.ts`). Nothing reaches here for one; refuse it all the same.
  if (v.item.route === 'onboard') return NOT_REVIEWED;
  const budgetMs = budgetLeftMs(run, v.config.runner.timeoutMinutes);
  if (budgetMs <= 0) {
    // GH-104: the build finished and CI passed, so the pull request is kept for the owner: no step
    // runs and the run is parked as an incomplete verify (time limit), never failed `limit`.
    // A kill or expiry meanwhile: no status, comment or tier for an ended run (m1).
    if (!(await runIs(ctx, run.id, 'waiting'))) return NOT_REVIEWED;
    return parkIncomplete(ctx, v, 'time-limit', null);
  }
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) {
    await failRun(ctx, run.id, 'harness', 'brief-missing');
    return NOT_REVIEWED;
  }
  const head: HeadReview = {
    key: v.item.key,
    workItemId: run.workItemId,
    app: run.app,
    runId: run.id,
    repo: v.repo,
    pr,
    config: v.config,
    checks: v.checks,
    baseSha: pr.baseSha,
    brief: brief.body,
    budgetMs,
    route: v.item.route,
    origin: originOf(v.item),
    launch: launchFacts(v.item),
    ...(await memoryForVerify(ctx, v)),
  };
  const { outcome, truncated, turns } = await runVerifyStep(ctx, head);
  // Paused before the step began: the run still waits on CI and is verified after `resume`.
  if (outcome.kind === 'paused') return NOT_REVIEWED;
  // Review fixes S2, C2, C3: deferred by the budget or the provider: the run still waits on CI and
  // is verified on a later tick.
  if (outcome.kind === 'deferred') return NOT_REVIEWED;
  if (outcome.kind === 'refused') {
    await failRun(ctx, run.id, outcome.reason);
    return NOT_REVIEWED;
  }
  const { result } = outcome;
  if (result.killed) return NOT_REVIEWED;
  // A kill or expiry after the step ended: no status, comment or tier for an ended run (m1).
  if (!(await runIs(ctx, run.id, 'waiting'))) return NOT_REVIEWED;
  // GH-104: a valid review brief wins, whatever `timedOut` or `errorCode` say.
  const review = parseReview(result);
  if (!review) {
    // GH-104: a limit after green checks keeps the PR: the run is parked in full review for the
    // owner. A stop by the run's call or dollar cap is reported as `timedOut` and parks the same way.
    if (result.timedOut) return parkIncomplete(ctx, v, 'time-limit', result.stepId);
    if (result.result.errorCode === 'max-turns') return parkIncomplete(ctx, v, 'max-turns', result.stepId);
    // Issue #12: no structured result, or one that does not parse as a review brief.
    await failRun(ctx, run.id, 'harness', result.result.ok ? 'report-parse' : 'no-report');
    return NOT_REVIEWED;
  }
  // AU-20: the built design's explainer, its code read here at the head (never fails the review).
  if (result.explainOffered) {
    const raw = splitExplain(result.result.structured, true).explain;
    if (raw !== null) {
      await recordExplain(ctx, {
        item: v.item,
        stepId: result.stepId,
        stepKind: 'verify',
        raw,
        pr: { repo: v.repo, headSha: pr.headSha, files: pr.files },
      });
    }
  }

  const { statusSet, tier, autoMerge, posted } = await postReview(ctx, head, review, truncated);
  const now = ctx.clock.now();
  let handed = false;
  try {
    await ctx.store.tx(async (q) => {
      await q.appendLog({
        ...runRow(run, result.stepId),
        event: 'verify.done',
        data: {
          verdict: review.verdict,
          allMet: allCriteriaMet(review, brief.body.acceptance.length),
          diffTruncated: truncated,
          statusSet,
          turns,
          open: openCriteria(review, brief.body.acceptance.length),
        },
        decision: 'ok',
      });
      await q.appendLog({
        ...runRow(run),
        event: 'tier.chosen',
        data: { tier: tier.tier, reasons: tier.reasons },
        decision: 'ok',
      });
      // GH-104: a report clears an earlier park and any restarted time budget.
      await q.updateRun(run.id, { tier: tier.tier, verifyIncomplete: null, budgetFromMs: null });
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'waiting',
        waitKind: 'review',
        expiresAt: new Date(now.getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY_MS),
        actor: SERVICE,
        item: { from: 'running', to: 'in_review' },
      });
    });
    handed = true;
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
  // Only for a tier that was recorded: a run that ended meanwhile gets no report. T-L2: written after
  // the move (a failed write must not undo it); the status sweep waits for it (`items/updates.ts`).
  if (handed) await storeAutoMergeReport(ctx, run.id, autoMerge, 'tier');
  return { posted, statusSet, verdict: posted ? review.verdict : null };
}

/** GH-104: the `factory/verify` description of an incomplete verify, per cause. */
const INCOMPLETE_STATUS: Readonly<Record<VerifyIncompleteCause, string>> = {
  'max-turns': 'Verify incomplete (max-turns): review by hand',
  'time-limit': 'Verify incomplete (time limit): review by hand',
};

/**
 * GH-104: parks a run whose verify did not finish (its turn or time limit, or no time left to
 * start it) instead of failing it: `factory/verify` failure, one stamped comment, then in one
 * transaction the `verify.incomplete` and `tier.chosen` rows, tier `full-review`, the cause on the
 * run and the move to the review wait. No auto-merge report: tier `full-review` is never merged
 * without the owner's approval. The caller has checked that the run is still `waiting`.
 */
async function parkIncomplete(
  ctx: ServiceContext,
  v: VerifyRequest,
  cause: VerifyIncompleteCause,
  stepId: string | null,
): Promise<ReviewHeadResult> {
  const { run, pr } = v;
  let statusSet: 'failure' | null = 'failure';
  try {
    await ctx.forge.setStatus(v.repo, pr.headSha, VERIFY_STATUS_CONTEXT, 'failure', INCOMPLETE_STATUS[cause]);
  } catch {
    statusSet = null;
  }
  // GH-104 spec 3: a retried verify incomplete again on the same head posts a new comment
  // (attempt 2, 3, ...). Counted from the rows written before this park's transaction, so a park
  // redone after a crash computes the same attempt and finds its own stamp.
  const attempt = 1 + (await incompleteRowsOn(ctx, run.id, pr.headSha));
  // Posted before the transaction, so a park redone after a crash finds its own stamp (inv-23).
  const posted = await postStampedComment({
    forge: ctx.forge,
    ownComments: (r, n) => ctx.forge.ownComments(r, n),
    repo: v.repo,
    prNumber: pr.number,
    stamp: {
      purpose: 'verify-incomplete',
      runId: run.id,
      headSha: pr.headSha,
      ...(attempt > 1 ? { attempt } : {}),
    },
    body: renderVerifyIncompleteComment({ key: v.item.key, runId: run.id, cause }),
  }).then(
    () => true,
    () => {
      ctx.log.warn('review.comment_failed', { runId: run.id, prNumber: pr.number });
      return false;
    },
  );
  const now = ctx.clock.now();
  try {
    await ctx.store.tx(async (q) => {
      await q.appendLog({
        ...runRow(run, stepId),
        event: 'verify.incomplete',
        data: { cause, headSha: pr.headSha },
        decision: 'info',
      });
      await q.appendLog({
        ...runRow(run),
        event: 'tier.chosen',
        data: { tier: 'full-review', reasons: ['verify-incomplete'] },
        decision: 'ok',
      });
      await q.updateRun(run.id, { tier: 'full-review', verifyIncomplete: cause });
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'waiting',
        waitKind: 'review',
        expiresAt: new Date(now.getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY_MS),
        actor: SERVICE,
        item: { from: 'running', to: 'in_review' },
      });
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
  ctx.log.warn('review.verify_incomplete', { runId: run.id, cause });
  return { posted, statusSet, verdict: null };
}

/** GH-104 spec 3: how many `verify.incomplete` rows the run has for `headSha`. */
async function incompleteRowsOn(ctx: ServiceContext, runId: string, headSha: string): Promise<number> {
  let n = 0;
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    for (const e of page) if (e.event === 'verify.incomplete' && e.data.headSha === headSha) n++;
    if (page.length < 1000) return n;
    afterId = page[page.length - 1]?.id;
  }
}

type TierFacts = { app: string; pr: Pr; repo: Repo; config: EffectiveConfig; route?: ItemRoute | null };

/**
 * The Policies a head is judged by: the applied one, and on the control repo the merge base's
 * (null: unreadable). Decision 68 reads the auto-merge switch from the same ones.
 */
export async function judgingConfigs(ctx: ServiceContext, v: TierFacts): Promise<(EffectiveConfig | null)[]> {
  const configs: (EffectiveConfig | null)[] = [v.config];
  const control = ctx.config.controlRepo;
  const sameRepo =
    control.owner.toLowerCase() === v.repo.owner.toLowerCase() &&
    control.name.toLowerCase() === v.repo.name.toLowerCase();
  if (sameRepo && v.pr.baseSha !== v.config.commit) configs.push(await policyAt(ctx, v.repo, v.pr.baseSha));
  return configs;
}

function tierBy(
  configs: readonly (EffectiveConfig | null)[],
  v: TierFacts,
  checks: readonly Check[],
  diffTruncated: boolean,
): TierDecision {
  return stricterTier(
    configs.map((config) =>
      appTier({ app: v.app, pr: v.pr, checks, config, diffTruncated, route: v.route ?? null }, chooseTier),
    ),
  );
}

/**
 * The tier by the Policy at the PR's merge base on the control repo's protected branch (§12), and
 * by the applied Policy: the more reviewed of the two. A merge-base Policy that cannot be read
 * gives full review.
 */
export async function decideTier(
  ctx: ServiceContext,
  v: TierFacts,
  checks: readonly Check[],
  diffTruncated: boolean,
): Promise<TierDecision> {
  return tierBy(await judgingConfigs(ctx, v), v, checks, diffTruncated);
}

/** A head's tier and its auto-merge report, judged by the same Policies (v0.5 3.6). */
export interface HeadJudgement {
  tier: TierDecision;
  autoMerge: AutoMergeReport;
  /**
   * Autonomy AU-6: the head's check-weakening hits (each one adds tier reason `check-weakening`);
   * null when the diff could not be read (tier reason `data-unavailable`: fail closed).
   */
  weakening: CheckWeakeningHit[] | null;
}

// ---- autonomy AU-6 ----
/** The head's check-weakening hits, from the mirror's diff; null when it cannot be read. */
async function readWeakening(
  ctx: ServiceContext,
  v: { app: string; repo: Repo; pr: Pr; config: EffectiveConfig },
): Promise<CheckWeakeningHit[] | null> {
  try {
    const { gitDir } = await ctx.forge.mirror(v.repo);
    const { diff } = await readDiff(gitDir, v.pr.baseSha, v.pr.headSha);
    return headWeakening(v.config, { app: v.app, repo: v.repo, files: v.pr.files, diff });
  } catch {
    return null;
  }
}

/** The tier with the guard's reason added: hits add `check-weakening`, an unread diff `data-unavailable`. */
function withWeakening(tier: TierDecision, hits: CheckWeakeningHit[] | null): TierDecision {
  if (hits !== null && hits.length === 0) return tier;
  const reasons = hits === null ? (['data-unavailable'] as const) : (['check-weakening'] as const);
  return stricterTier([tier, { tier: 'full-review', reasons: [...reasons] }]);
}
// ---- end AU-6 ----

/**
 * `decideTier`, plus the report-only auto-merge evaluation under every Policy the tier read,
 * joined the stricter way (a head would auto-merge only if each Policy says so; an unreadable
 * merge-base Policy is `data-unavailable`). The report takes the tier as given (inv-42): it
 * cannot lower it, and `floor` (the run's stored tier, at merge) can only raise it.
 * v0.8 (3.2, 3.4; inv-71, inv-75): then the run's item blockers (`non-member`, `below-ship`) and
 * the no-owner rule, each of which only adds a blocker.
 */
export async function judgeHead(
  ctx: ServiceContext,
  v: TierFacts & { origin: ItemOrigin; isRun: boolean; launch?: LaunchItemFacts; runId?: string | null },
  checks: readonly Check[],
  diffTruncated: boolean,
  floor?: TierDecision,
): Promise<HeadJudgement> {
  const configs = await judgingConfigs(ctx, v);
  // autonomy AU-6: the check-weakening guard only adds (full review), whatever the Policy says.
  const weakening = await readWeakening(ctx, v);
  const computed = withWeakening(tierBy(configs, v, checks, diffTruncated), weakening);
  const tier = floor ? stricterTier([computed, floor]) : computed;
  const reports = configs.map((config) => {
    try {
      return ctx.gates.autoMergeReport({
        app: v.app,
        pr: mapAutoMergePr(config, v),
        checks: [...checks],
        config,
        diffTruncated,
        tier,
        origin: v.origin,
        isRun: v.isRun,
      });
    } catch {
      return notBuiltAutoMergeReport();
    }
  });
  const items = v.isRun && v.launch ? await itemBlockers(ctx, v.launch) : [];
  const owner = await readOwnerStatus(ctx);
  const joined =
    v.isRun && v.runId ? await defenceJudged(ctx, v.runId, v.repo, v.pr, joinReports(reports)) : joinReports(reports);
  return { tier, autoMerge: withNoOwner(addBlockers(joined, items), owner.status), weakening };
}

/**
 * v0.8 agentic defence for a run's head: `cooldown-exception` whenever the run's files excepted a
 * version (inv-86; unreadable: the blocker too), and decision 81's exemption from
 * `dependency-manifest` for a watch fix that changes only the advisory's package to its named fixed
 * version and passes the post-install check. Only that one blocker is ever removed.
 */
async function defenceJudged(
  ctx: ServiceContext,
  runId: string,
  repo: Repo,
  pr: Pr,
  report: AutoMergeReport,
): Promise<AutoMergeReport> {
  let cooldown: string | null;
  try {
    cooldown = await ctx.store.cooldownVersion(runId);
  } catch {
    cooldown = 'unreadable';
  }
  let out = withCooldownException(report, cooldown);
  if (out.blockers.includes('dependency-manifest')) {
    const exempt = await watchFixExempt(
      {
        store: ctx.store,
        ...(ctx.defence ? { defence: ctx.defence } : {}),
        forge: ctx.forge,
        registry: ctx.defence?.registry ?? NO_REGISTRY_META,
        now: () => ctx.clock.now(),
        denied: async (app) => {
          const g = await maliciousRunGuard(ctx, app);
          if (!g.testCredentials && g.deny.length === 0) throw new Error('guard unreadable');
          return g.deny.map((d) => ({ name: d.package, version: d.version }));
        },
      },
      { runId, repo, files: pr.files, baseSha: pr.baseSha, headSha: pr.headSha },
    );
    if (exempt) out = withoutDependencyManifest(out);
  }
  return out;
}

/** v0.8: the item facts `judgeHead` reads for a run pull request. */
export function launchFacts(item: WorkItem): LaunchItemFacts {
  return { gated: item.gated, trackerId: item.trackerId, requester: item.requester };
}

/**
 * Stores a run's auto-merge report and its `automerge.report` row. Report only: a failure is
 * logged and changes nothing else (no tier, state or merge depends on it).
 */
export async function storeAutoMergeReport(
  ctx: ServiceContext,
  runId: string,
  report: AutoMergeReport,
  at: AutoMergeReportPoint,
): Promise<void> {
  try {
    await ctx.store.setAutoMergeReport(runId, { would: report.would, blockers: [...report.blockers], at }, SERVICE);
  } catch (err) {
    ctx.log.warn('automerge.report_failed', { runId, at, error: errorName(err) });
  }
}

async function policyAt(ctx: ServiceContext, repo: Repo, commit: string): Promise<EffectiveConfig | null> {
  try {
    // AU-8 (issues 14, 29): the FACTORY_FILES and the local skills factory.yaml lists, at `commit`.
    const files = await readFactoryFilesAt(ctx.forge, repo, commit);
    const loaded = ctx.spec.load({ files, commit, controlRepo: ctx.config.controlRepo });
    return loaded.ok ? loaded.config : null;
  } catch {
    return null;
  }
}

/**
 * v1.x MAP: `autoMerge.paths` are relative to the app root, so the would-auto-merge report reads the
 * app's files relative to it, but only when every file is the app's: a file outside it is full
 * review already (`appTier`), and the report then reads the repo paths unchanged. MAP off: `v.pr`.
 */
function mapAutoMergePr<P extends { files: readonly string[] }>(
  config: EffectiveConfig | null,
  v: { app: string; repo: Repo; pr: P },
): P {
  if (!config || outsideAppPaths(config, v.repo, [v.app], v.pr.files).length > 0) return v.pr;
  const files = appRelativeFiles(config, v.app, v.pr.files);
  return files === v.pr.files ? v.pr : { ...v.pr, files: [...files] };
}
