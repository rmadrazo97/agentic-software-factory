// The PR poller (plan §3 step 6, §12). Each tick walks every run waiting on CI or review, oldest
// first, and moves it on: CI wait → fix (red) or verify (finished) → review wait → merge on the
// owner's approval, fix on "request changes", cancel on close or expiry. A run whose facts
// cannot be read is left where it is (fail closed) and tried again next tick.
// v0.3: an onboarding run goes to `onboarding.ts` (never merged); a Program run's merge, by the
// service or by hand, runs the merge hook (`merge.ts`).
// Decision 68: with the auto-merge switch on, a low-risk run with no owner approval of its head
// goes to `auto-merge.ts`, which merges it only when every fact read again allows it.
// GitHub sign-in, plan item 11: with `access.fromGitHub` on, the reviews that count are those of
// persons with write or above on the app's repository, as GitHub's ruleset counts them
// (`approvals.ts`); off (the default), only the configured owner's, as before.
import {
  type EffectiveConfig,
  type LogEntryInput,
  type LogEventData,
  personActor,
  type Run,
  ShaSchema,
  StoreConflictError,
} from '@asf/api';
import type { Pr, Repo, Review } from '@asf/seams';
import type { Publisher, ServiceContext } from '../context.js';
// AU-17: lessons from the owner's change requests and declined pull requests.
import { recordChangeRequests, recordDeclined } from '../learn/record.js';
import { reviewAgentPhase } from './agent.js';
import { latestByAuthor, type PersonAction, personAction } from './approvals.js';
import { tryAutoMerge } from './auto-merge.js';
import { conflictFixOn, conflictPhase } from './conflict.js'; // AU-12
import { startFix } from './fix.js';
import { finishMerged, type MergeBasis, neverMerged, reportAtMerge, tryMerge } from './merge.js';
import { noteMergeWait } from './merge-wait.js';
import { pollOnboarding } from './onboarding.js';
import { ciChecks, ciState, NO_CHECKS_GRACE_MS, reviewAction } from './rules.js';
import { ciWaitExpiry, errorName, runRow, SERVICE } from './steps.js';
import { markMerged } from './tracker-merged.js';
import { startVerify } from './verify.js';

/** In-memory poller state. Losing it (restart) only delays a decision or repeats a log row. */
export interface PollerMemory {
  /** `<run>:<head>` → when the head was first seen with no check at all. */
  noChecksSince: Map<string, number>;
  /** `<run>:<head>:<check>` merge refusals already logged. */
  mergeLogged: Set<string>;
}

export function newPollerMemory(): PollerMemory {
  return { noChecksSince: new Map(), mergeLogged: new Set() };
}

export interface PollerOptions {
  noChecksGraceMs?: number;
}

export async function pollReviews(ctx: ServiceContext, mem: PollerMemory, opts: PollerOptions = {}): Promise<void> {
  // Nothing moves without an applied Policy: no repo map, no limits, no tier (invariant 16).
  const config = ctx.factory.current();
  if (!config) return;
  const runs = [
    ...(await ctx.store.listRuns({ states: ['waiting'], waitKind: 'review' })),
    ...(await ctx.store.listRuns({ states: ['waiting'], waitKind: 'ci' })),
  ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const listed of runs) {
    try {
      // Re-read: an earlier run's step may have taken minutes, and a kill may have landed.
      const run = await ctx.store.getRun(listed.id);
      if (run?.state !== 'waiting') continue;
      await pollRun(ctx, mem, config, run, opts);
    } catch (err) {
      ctx.log.warn('review.poll_failed', { runId: listed.id, error: errorName(err) });
    }
  }
}

async function pollRun(
  ctx: ServiceContext,
  mem: PollerMemory,
  config: EffectiveConfig,
  run: Run,
  opts: PollerOptions,
): Promise<void> {
  const now = ctx.clock.now();
  // Both waits expire (§8; m3): a check stuck `pending`, or a PR that cannot be read, does not
  // hold a lane slot forever. Lifecycle review M4: a merge is recorded first, so a pull request
  // merged before the deadline is never ended `expired` (a Program's children are still made).
  const expired = run.expiresAt !== null && run.expiresAt.getTime() <= now.getTime();
  const expire = () => ctx.control.kill(run.id, 'expired', SERVICE);
  const item = await ctx.store.getWorkItem(run.workItemId);
  // v0.3 §3.4: two pull requests, merged by a person only; the app is not in the config yet.
  if (item && neverMerged(item)) {
    await pollOnboarding(ctx, config, run, item, expired);
    return;
  }
  const repo = config.apps[run.app]?.repo;
  if (!repo || !item || run.prNumber === null || run.headSha === null) {
    if (expired) await expire();
    else ctx.log.warn('review.run_unreadable', { runId: run.id });
    return;
  }
  let pr: Pr;
  try {
    pr = await ctx.forge.getPR(repo, run.prNumber);
  } catch (err) {
    if (!expired) throw err;
    await expire();
    return;
  }
  if (pr.state === 'merged') {
    // Merged by the owner on the forge (or a hooked merge retried): recorded, then reported once.
    // V1 plan, R5: with the merge commit the forge names, as the service's own merges have it.
    const mergeSha = ShaSchema.safeParse(pr.mergeSha).data ?? null;
    if (await finishMerged(ctx, run, item, mergeSha)) {
      await reportAtMerge(ctx, { run, item, pr, repo, config });
      await markMerged(ctx, item, repo, pr.number);
    }
    return;
  }
  if (expired) {
    await expire();
    return;
  }
  if (pr.state === 'closed') {
    // AU-17: a factory pull request closed unmerged is a lesson (fixed fields; off: nothing).
    await recordDeclined(ctx, { run, item, pr });
    await ctx.control.kill(run.id, 'closed', SERVICE);
    return;
  }
  if (pr.headSha !== run.headSha) {
    await headMoved(ctx, run, pr);
    return;
  }
  // AU-12: a pull request that conflicts with its base gets a conflict fix (its own budget), or
  // waits for a person; it is not checked, verified or merged meanwhile.
  // S-M5: only behind a switch (`conflictSteps`, `fixSteps` or the autopilot). Off: as before
  // AU-12, it goes on below and waits for a person (the merge refuses it `not-mergeable`; T-L3: the
  // status comment then says it conflicts, `items/updates.ts`, as no conflict comment comes).
  if (pr.mergeable === false && conflictFixOn(config.policy)) {
    noteMergeWait(ctx, run, pr.headSha, { checking: false, refusal: null });
    // V1 plan, R5: on every tick, as the review wait reads them: while the conflict is with a person,
    // it is their push that ends an approval.
    await noteApproval(ctx, { run, pr, repo });
    await conflictPhase(notingApproval(ctx, { run, pr, repo }), { config, run, item, pr, repo });
    return;
  }
  const checks = ciChecks(await ctx.forge.checks(repo, pr.headSha));
  if (run.waitKind === 'ci') await ciPhase(ctx, mem, { config, run, item, pr, repo, checks }, opts);
  else await reviewPhase(ctx, mem, { config, run, item, pr, repo, checks });
}

type Facts = {
  config: EffectiveConfig;
  run: Run;
  item: NonNullable<Awaited<ReturnType<ServiceContext['store']['getWorkItem']>>>;
  pr: Pr;
  repo: Repo;
  checks: ReturnType<typeof ciChecks>;
};

/**
 * Someone else pushed the factory branch (only an admin can). What was verified is gone: record
 * the new head and wait on CI again, so the new head is checked and verified before any merge.
 */
async function headMoved(ctx: ServiceContext, run: Run, pr: Pr): Promise<void> {
  if (!ShaSchema.safeParse(pr.headSha).success) return;
  try {
    await ctx.store.tx(async (q) => {
      // GH-104: the parked head is gone, so is its cause; a run in its review wait also loses a
      // restarted time budget, while a run waiting on CI keeps the one the owner granted.
      await q.updateRun(run.id, {
        headSha: pr.headSha,
        tier: null,
        verifyIncomplete: null,
        ...(run.waitKind === 'review' ? { budgetFromMs: null } : {}),
      });
      if (run.waitKind === 'review') {
        await q.moveRun(run.id, {
          from: 'waiting',
          to: 'waiting',
          waitKind: 'ci',
          expiresAt: ciWaitExpiry(ctx.clock.now()),
          actor: SERVICE,
          item: { from: 'in_review', to: 'running' },
        });
      }
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

async function ciPhase(ctx: ServiceContext, mem: PollerMemory, f: Facts, opts: PollerOptions): Promise<void> {
  const state = ciState(f.checks);
  if (state.kind === 'pending') return;
  if (state.kind === 'none') {
    const k = `${f.run.id}:${f.pr.headSha}`;
    const now = ctx.clock.now().getTime();
    const since = mem.noChecksSince.get(k) ?? now;
    mem.noChecksSince.set(k, since);
    if (now - since < (opts.noChecksGraceMs ?? NO_CHECKS_GRACE_MS)) return;
  }
  // Pause blocks every new step (fix and verify included); the run waits.
  if (await ctx.control.paused()) return;
  mem.noChecksSince.delete(`${f.run.id}:${f.pr.headSha}`);
  const failed = state.kind === 'red' ? state.failed.length : 0;
  await ctx.store.appendLog({
    ...runRow(f.run),
    event: 'checks.finished',
    data: { headSha: f.pr.headSha, green: state.kind === 'green', failed, pending: 0 },
    decision: 'info',
  });
  if (state.kind === 'red') {
    await startFix(notingApproval(ctx, f), { ...f, cause: 'checks', failedChecks: state.failed });
    return;
  }
  await startVerify(ctx, f);
}

async function reviewPhase(ctx: ServiceContext, mem: PollerMemory, f: Facts): Promise<void> {
  const ownerId = ctx.config.owner.id;
  // A review with no readable commit or author cannot approve or request anything.
  const reviews = (await ctx.forge.reviews(f.repo, f.pr.number)).filter(
    (r) => ShaSchema.safeParse(r.commitSha).success && Number.isSafeInteger(r.authorId) && r.authorId > 0,
  );
  const handled = await receivedReviews(ctx, f.run.id);
  const fresh: LogEntryInput[] = [];
  const deciding = new Set(latestByAuthor(reviews).map((r) => r.authorId));
  for (const r of reviews) {
    // An approval stands no longer once it, or a later review of its author, is dismissed (an earlier one
    // does not count again): it is recorded as dismissed, with one more row if it was recorded before.
    const now: Review = r.state === 'approved' && !deciding.has(r.authorId) ? { ...r, state: 'dismissed' } : r;
    const withdrawn = handled.get(r.id) === 'approved' && now.state !== 'approved';
    if (!handled.has(r.id) || withdrawn) fresh.push(await receivedRow(ctx, f.run, now, f.pr.headSha));
  }
  // Plan item 11: with `access.fromGitHub` on, any person whose GitHub role and the ruleset count.
  const action = rolesOnIn(f.config)
    ? await personAction(ctx, { item: f.item, pr: f.pr, repo: f.repo, reviews, handled })
    : reviewAction({ reviews, ownerId, headSha: f.pr.headSha, handled });
  // AU-17: the owner's new change-request reviews are lessons (codes only, never the body; off: nothing).
  await recordChangeRequests(ctx, {
    run: f.run,
    item: f.item,
    pr: f.pr,
    reviews: reviews.filter((r) => !handled.has(r.id)),
    ownerId,
  });

  // Plan item 11: a request for changes whose author's role could not be read is not recorded yet,
  // so a later tick still starts its fix.
  if (action.kind === 'none' && action.why === 'role-unreadable') return;
  if (action.kind === 'fix') {
    if (await ctx.control.paused()) return;
    // Plan item 11: with the switch on, only the row of the request this fix acts on is recorded with
    // it; another person's request read in the same tick stays unrecorded, so a later tick starts its
    // own fix (each write person's request starts one). Off: every new row, as before.
    const extraLog = rolesOnIn(f.config) ? fresh.filter((row) => !otherRequest(row, action.review.id)) : fresh;
    const review = { review: action.review, extraLog };
    await startFix(notingApproval(ctx, f), { ...f, cause: 'review', failedChecks: [], ...review });
    return;
  }
  for (const row of fresh) await ctx.store.appendLog(row);
  if (action.kind !== 'merge') {
    // autonomy AU-4: with `policy.reviewAgent`, the review agent reviews the head once first (its
    // request for changes may start a fix); off, this goes straight on (as before).
    if ((await reviewAgentPhase(notingApproval(ctx, f), f)) === 'wait') return;
    // Decision 68: no owner approval of the head. With the switch on, a low-risk run may still be
    // merged by the service (`auto-merge.ts`); off, nothing happens here (report-only, inv-43).
    await tryAutoMerge(ctx, f, (key) => {
      if (mem.mergeLogged.has(key)) return false;
      mem.mergeLogged.add(key);
      return true;
    });
    return;
  }
  // Only a check that still runs holds the merge: none failed already, and GitHub does not say that it conflicts.
  const running = ciState(f.checks).kind === 'pending' && !f.checks.some((c) => c.status === 'failure');
  const checking = running && f.pr.mergeable !== false;
  const approver = 'approver' in action ? (action as Extract<PersonAction, { kind: 'merge' }>).approver : undefined;
  const basis: MergeBasis = approver ? { by: 'approval', approver } : { by: 'owner' };
  const outcome = await tryMerge(
    ctx,
    f,
    (check) => {
      const k = `${f.run.id}:${f.pr.headSha}:${check}`;
      if (mem.mergeLogged.has(k)) return false;
      mem.mergeLogged.add(k);
      return true;
    },
    basis,
  );
  const seen: Parameters<typeof noteMergeWait>[3] = { checking };
  // A conflict does not go away while a check runs. Any other merge that only waits is not refused any more.
  if (f.pr.mergeable === false) seen.refusal = 'conflict';
  else if (outcome === 'not-mergeable') seen.refusal = 'rules';
  else if (outcome === 'waiting') seen.refusal = null;
  noteMergeWait(ctx, f.run, f.pr.headSha, seen);
}

/** Plan item 11: whether `row` records a request for changes other than review `reviewId`. */
function otherRequest(row: LogEntryInput, reviewId: number): boolean {
  if (row.event !== 'review.received') return false;
  return row.data.state === 'changes_requested' && row.data.reviewId !== reviewId;
}

/** Plan item 11: `access.fromGitHub` of the applied configuration the tick read. */
function rolesOnIn(config: EffectiveConfig): boolean {
  return config.policy.access?.fromGitHub === true;
}

type HeadFacts = Pick<Facts, 'run' | 'pr' | 'repo'>;

/**
 * V1 plan, R5: the owner's approval of a head that a push is about to replace, recorded while the forge
 * still shows it: the push ends it (GitHub then says `dismissed`), and the next hand-over tells the owner
 * why (`items/updates.ts`). Only an approval: any other recorded review counts as acted on.
 */
async function noteApproval(ctx: ServiceContext, f: HeadFacts): Promise<void> {
  try {
    const reviews = await ctx.forge.reviews(f.repo, f.pr.number);
    const handled = await receivedReviews(ctx, f.run.id);
    const action = reviewAction({ reviews, ownerId: ctx.config.owner.id, headSha: f.pr.headSha, handled });
    if (action.kind !== 'merge' || handled.has(action.review.id)) return;
    await ctx.store.appendLog(await receivedRow(ctx, f.run, action.review, f.pr.headSha));
  } catch (err) {
    // The reason is then not said; the fix does not wait for it.
    ctx.log.warn('review.approval_unreadable', { runId: f.run.id, error: errorName(err) });
  }
}

/**
 * The context a fix of this head runs with: the approval is read just before the fix is published, so
 * one the owner gave while the step ran is noted too. Over `ctx`, not a copy: its parts are read late.
 */
function notingApproval(ctx: ServiceContext, f: HeadFacts): ServiceContext {
  const publishStep: Publisher['publishStep'] = async (...args) => {
    await noteApproval(ctx, f);
    return ctx.publisher.publishStep(...args);
  };
  const publisher: Publisher = { checkout: (i) => ctx.publisher.checkout(i), publishStep };
  return Object.create(ctx, { publisher: { value: publisher, enumerable: true } }) as ServiceContext;
}

/**
 * The `review.received` row. v0.8 (3.5, call 4, C7; correctness review 6): the reviewer is stored as
 * an opaque ID (`person:<id>`, made on first use), never the forge ID, so `forget` reaches it.
 * A dismissed review is recorded as `commented`: the log has no state of its own for one.
 */
async function receivedRow(ctx: ServiceContext, run: Run, r: Review, headSha: string): Promise<LogEntryInput> {
  const { id } = await ctx.store.personId(r.authorId);
  return {
    ...runRow(run),
    actor: personActor(id),
    event: 'review.received',
    data: {
      reviewId: r.id,
      state: r.state === 'dismissed' ? 'commented' : r.state,
      commitSha: r.commitSha,
      onHead: r.commitSha === headSha,
    },
    decision: 'info',
  };
}

type ReceivedState = LogEventData<'review.received'>['state'];

/**
 * The reviews this run has already recorded (and so acted on), as last recorded, in log order: a `fix.lost` row
 * (a fix lost to a crash, lifecycle review H1) reopens the review its fix acted on. RV-6: the review card reads them as the poller does.
 */
export async function receivedReviews(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
): Promise<Map<number, ReceivedState>> {
  const ids = new Map<number, ReceivedState>();
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    for (const e of page) {
      if (e.event === 'review.received') ids.set(e.data.reviewId, e.data.state);
      else if (e.event === 'fix.lost' && e.data.reviewId !== undefined) ids.delete(e.data.reviewId);
    }
    if (page.length < 1000) return ids;
    afterId = page[page.length - 1]?.id;
  }
}
