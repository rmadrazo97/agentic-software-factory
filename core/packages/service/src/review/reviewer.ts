// `Reviewer` (context.ts; plan-v0.2 §3.3, V2-5): the v0.1 verify step behind one call.
//
// With a `runId` it is the v0.1 path (`startVerify`), for a run waiting on CI whose head is the
// one given. Without one it reviews a session pull request head: a run-less `verify` step on
// `pr.headSha` (the step row's `commit_sha`), its checkout taking `.claude/**` and `.mcp.json`
// from the protected head (`SESSION_VERIFY_OVERLAY`, invariant 5 extended), the diff from the
// merge base with the default branch. Then, only while that head is still the pull request's
// and still holds a review slot, it sets `factory/verify` and posts the review brief comment on
// it. It never merges, never moves a run, and stores nothing of its own: the session-review tick
// (V2-4) decides when to call it and logs `session.review`.
//
// Built by the wiring with `createReviewer(ctx)`, like `createGates`: every dependency is read
// when a method runs.
import { type EffectiveConfig, type Repo, ShaSchema, sessionKeyOfBranch } from '@asf/api';
import { git, type Pr } from '@asf/seams';
import {
  type NotReviewedReason,
  type Reviewer,
  type ReviewHeadResult,
  SESSION_VERIFY_OVERLAY,
  type ServiceContext,
} from '../context.js';
import { appIsInRepo, mapOn } from '../mounts.js';
import { ciChecks, ciState } from './rules.js';
import { errorName } from './steps.js';
import {
  type HeadReview,
  NOT_REVIEWED,
  originOf,
  parseReview,
  postReview,
  runVerifyStep,
  startVerify,
} from './verify.js';

export interface ReviewHeadInput {
  workItemId: string;
  runId?: string;
  repo: Repo;
  pr: Pr;
  briefId: string;
  stillWanted?: () => Promise<boolean>;
  onPosted?: (verdict: 'pass' | 'concerns' | 'fail') => Promise<void>;
}

/** Review M2: no step, and why. */
function notReviewed(reason: NotReviewedReason): ReviewHeadResult {
  return { ...NOT_REVIEWED, reason };
}

export function createReviewer(ctx: ServiceContext): Reviewer {
  return {
    async reviewHead(i) {
      try {
        return i.runId === undefined
          ? await reviewSessionHead(ctx, i)
          : await reviewRunHead(ctx, { ...i, runId: i.runId });
      } catch (err) {
        // Unreadable facts: nothing more is posted (fail closed, invariant 16).
        ctx.log.warn('review.head_failed', { runId: i.runId ?? null, prNumber: i.pr.number, error: errorName(err) });
        return notReviewed('unreadable');
      }
    },
  };
}

/** The app whose repo this is, by the applied config; null when none or several match. */
export function appOfRepo(config: EffectiveConfig, repo: Repo): string | null {
  const same = (a: Repo) =>
    a.owner.toLowerCase() === repo.owner.toLowerCase() && a.name.toLowerCase() === repo.name.toLowerCase();
  const apps = Object.entries(config.apps).filter(([, a]) => same(a.repo));
  return apps.length === 1 ? (apps[0]?.[0] ?? null) : null;
}

/** A run pull request: the v0.1 verify, for a run waiting on CI at exactly this head. */
async function reviewRunHead(ctx: ServiceContext, i: ReviewHeadInput & { runId: string }): Promise<ReviewHeadResult> {
  const config = ctx.factory.current();
  if (!config) return NOT_REVIEWED;
  const run = await ctx.store.getRun(i.runId);
  if (
    run?.state !== 'waiting' ||
    run.waitKind !== 'ci' ||
    run.workItemId !== i.workItemId ||
    run.briefId !== i.briefId ||
    run.prNumber !== i.pr.number ||
    run.headSha !== i.pr.headSha ||
    // v1.x MAP: several apps may share the repo; the run's own app must be one of them.
    !appIsInRepo(config, run.app, i.repo)
  ) {
    return NOT_REVIEWED;
  }
  const item = await ctx.store.getWorkItem(run.workItemId);
  if (!item) return NOT_REVIEWED;
  const checks = ciChecks(await ctx.forge.checks(i.repo, i.pr.headSha));
  const ci = ciState(checks).kind;
  if (ci === 'pending' || ci === 'red') return NOT_REVIEWED;
  return startVerify(ctx, { run, item, pr: i.pr, repo: i.repo, config, checks });
}

/** A slotted session pull request (plan-v0.2 §3.3). */
async function reviewSessionHead(ctx: ServiceContext, i: ReviewHeadInput): Promise<ReviewHeadResult> {
  const facts = await sessionFacts(ctx, i);
  if ('reason' in facts) {
    ctx.log.info('review.session_not_ready', { prNumber: i.pr.number, reason: facts.reason });
    return notReviewed(facts.reason);
  }
  const head = facts.head;
  const { outcome, truncated } = await runVerifyStep(ctx, head);
  if (outcome.kind !== 'ran') {
    if (outcome.kind === 'refused') {
      ctx.log.warn('review.session_refused', { prNumber: i.pr.number, reason: outcome.reason });
    }
    return notReviewed(outcome.kind === 'paused' ? 'paused' : 'refused');
  }
  const { result } = outcome;
  if (result.killed || result.timedOut) return NOT_REVIEWED;
  const review = parseReview(result);
  if (!review) return NOT_REVIEWED;
  // The head moved or the slot was lost during the step: nothing is posted for the old head.
  // The caller's own check (the session tick's slot read) is asked as well as ours; ours reads
  // the lane only when the caller has no check of its own (review M3: one lane read, not two).
  const wanted = async (): Promise<boolean> =>
    (await stillSlotted(ctx, head, i.stillWanted === undefined)) && (await callerStillWants(i));
  if (!(await wanted())) {
    ctx.log.info('review.session_head_gone', { prNumber: i.pr.number });
    return NOT_REVIEWED;
  }
  // Review nit: asked again right before the comment, after the status and the tier.
  const { statusSet, posted } = await postReview(ctx, head, review, truncated, wanted);
  if (posted && i.onPosted) {
    // Review m7: recorded at once; a failure here is logged, and the caller records it instead.
    await i
      .onPosted(review.verdict)
      .catch((err: unknown) =>
        ctx.log.warn('review.session_record_failed', { prNumber: i.pr.number, error: errorName(err) }),
      );
  }
  return { posted, statusSet, verdict: posted ? review.verdict : null };
}

/**
 * Everything a session review reads before its step, or why not (review M2): an applied config
 * naming the repo's app, the item and its accepted brief, an open, ready pull request on
 * `session/<the item's key>`, finished checks and a merge base.
 */
async function sessionFacts(
  ctx: ServiceContext,
  i: ReviewHeadInput,
): Promise<{ head: HeadReview } | { reason: NotReviewedReason }> {
  const { pr, repo } = i;
  if (pr.state !== 'open' || pr.draft || !ShaSchema.safeParse(pr.headSha).success) return { reason: 'not-ready' };
  const config = ctx.factory.current();
  if (!config) return { reason: 'no-config' };
  // v1.x MAP: several apps may share one repo (each its own root); the item's app names which.
  // MAP off: one app per repo, exactly as before.
  const app = appOfRepo(config, repo);
  const item = await ctx.store.getWorkItem(i.workItemId);
  if (!app && !(mapOn(config) && item && appIsInRepo(config, item.app, repo))) return { reason: 'app-ambiguous' };
  if (!item || !appIsInRepo(config, item.app, repo) || sessionKeyOfBranch(pr.headRef) !== item.key)
    return { reason: 'no-item' };
  // §3.3: the item's accepted brief, or no step.
  const brief = await ctx.store.getBrief(i.briefId);
  // v0.4 §3.4: a redacted brief has no criteria to review against.
  if (!brief || brief.workItemId !== item.id || brief.status !== 'accepted' || brief.redactedAt)
    return { reason: 'no-accepted-brief' };
  // The tick starts a review only once checks finished; a head whose checks are running again is
  // left for the next tick rather than reviewed as red.
  const checks = ciChecks(await ctx.forge.checks(repo, pr.headSha));
  if (ciState(checks).kind === 'pending') return { reason: 'checks-pending' };
  const baseSha = await mergeBase(ctx, repo, pr.headSha);
  if (!baseSha) return { reason: 'no-merge-base' };
  return {
    head: {
      key: item.key,
      workItemId: item.id,
      app: item.app,
      runId: null,
      repo,
      pr,
      config,
      checks,
      baseSha,
      brief: brief.body,
      budgetMs: config.runner.timeoutMinutes * 60_000,
      overlayProtected: SESSION_VERIFY_OVERLAY,
      // A session head is never a run: its report always holds `not-a-run` (and is not stored).
      origin: originOf(item),
    },
  };
}

/** The merge base of `head` with the default branch head, from the mirror; null when there is none. */
async function mergeBase(ctx: ServiceContext, repo: Repo, head: string): Promise<string | null> {
  // The default branch first: the mirror fetched after it holds that commit or a newer one.
  const base = await ctx.forge.defaultBranch(repo);
  const { gitDir } = await ctx.forge.mirror(repo);
  if (!ShaSchema.safeParse(base.sha).success) return null;
  const r = await git(['merge-base', base.sha, head], { gitDir, check: false });
  const sha = r.code === 0 ? r.stdoutBuffer.toString('utf8').trim() : '';
  return ShaSchema.safeParse(sha).success ? sha : null;
}

/** The caller's `stillWanted` hook; absent means yes, a throw means no (fail closed). */
async function callerStillWants(i: ReviewHeadInput): Promise<boolean> {
  if (!i.stillWanted) return true;
  try {
    return (await i.stillWanted()) === true;
  } catch {
    return false;
  }
}

/** The pull request is still open and ready at the reviewed head, and (`readLane`) still holds a slot. */
async function stillSlotted(ctx: ServiceContext, h: HeadReview, readLane: boolean): Promise<boolean> {
  try {
    const now = await ctx.forge.getPR(h.repo, h.pr.number);
    if (now.state !== 'open' || now.draft || now.headSha !== h.pr.headSha) return false;
    if (!readLane) return true;
    const lane = await ctx.sessionLane.snapshot(h.app);
    return lane.prs.some((p) => p.pr.number === h.pr.number && p.pr.headSha === h.pr.headSha && p.slot === 'held');
  } catch {
    return false;
  }
}
