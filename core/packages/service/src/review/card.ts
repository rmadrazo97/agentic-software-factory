// Reviews from the console (spec SA/RV §5.2, RV-6): `reviewCard`, what an Inbox review card shows.
// A read (app `read`, the console door only): it changes nothing, writes no log row and mints no
// opaque ID. For an item whose run waits on CI or review with an open pull request it answers:
// - the head the run holds, the pull request, and the state of the head's checks;
// - `reviewApp`: the review App's client ID from the host config, or null (no App: the console keeps
//   its "Open PR" link and offers no button);
// - `can.<act>`: null when the button is offered, else the first rule that fails, in the mock's order:
//   `door-off` (`console` not in `decisionDoors`), `sign-in-again` (no verified person), the role
//   (switch on: `decisionRole` as `approve` and `requestChanges` will read it, here from the 60 s
//   cache; switch off: `not-owner` for anyone but the configured owner), then `self-review` for
//   approve only (switch on: the person asked for the item, or who asked is not known, and is not an
//   admin of the app's repository, item 11's guard 1). `remote` is the console server's own.
// - `ifApprove`: what item 11 would decide if this person's approval of this head existed, by the
//   poller's own functions with that one review added (`classify`, `judgeApprovals` and `readRules`
//   with the switch on, `reviewAction` with it off). Anything unreadable, a refused button (other than
//   `self-review`) or a pull request that conflicts: `not-known`.
// With the switch on, a call with the console's key alone (no person) is refused `sign-in-again`.
// - `ifChanges`: the fix round a request for changes would start, of how many (`fixBudget`,
//   `fixCountsOf`), how the run ends past the last, and whether a person must then approve the new
//   head (item 11's guard 2: with the switch on, after a fix round a non-admin started).
// - `reviews`: the pull request's approve and request-changes reviews, newest first, the note masked,
//   cut, and left out when it hides text. `mine`: the caller's latest review approves this head.
// No sentence is served: the console maps each code to its own words.
import {
  ApiError,
  decisionDoorOn,
  type EffectiveConfig,
  findHiddenText,
  type GitHubRole,
  type LogEntryInput,
  REVIEW_LIMITS,
  type Repo,
  type ReviewCanRule,
  type ReviewCardInput,
  type ReviewCardOutput,
  type ReviewCardReview,
  ReviewCardReviewSchema,
  type ReviewIfApprove,
  type Run,
  ShaSchema,
  type VerifiedUser,
  type WorkItem,
} from '@asf/api';
import type { Pr, Review } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { prUrl } from '../intake/common.js';
import { decisionRole, roleReaderOf, rolesOn } from '../intake/decision-role.js';
import type { RoleReading } from '../people/roles.js';
import { cut, maskPlain } from '../run/untrusted-text.js';
import { classify, judgeApprovals, latestByAuthor, type Requester, readRules, requesterOf } from './approvals.js';
import { neverMerged } from './merge.js';
import { isUndoRun } from './needs-person.js';
import { receivedReviews } from './poller.js';
import { ciChecks, ciState, fixBudget, fixCountsOf, reviewAction } from './rules.js';

export type ReviewCardCtx = Pick<ServiceContext, 'config' | 'factory' | 'forge' | 'store' | 'log'>;

export interface ReviewCardDeps {
  /** The review App of the host config as loaded, or undefined (none configured). */
  reviewApp: () => { clientId: string } | undefined;
}

type Item = WorkItem;

/** The card of `input.key`'s run in review. Throws `ApiError` when there is no such card. */
export async function reviewCard(
  ctx: ReviewCardCtx,
  deps: ReviewCardDeps,
  input: ReviewCardInput,
  user: VerifiedUser | null,
): Promise<ReviewCardOutput> {
  const config = ctx.factory.current();
  if (!config) throw new ApiError('unavailable', 'no applied configuration yet');
  // The console's key is no person's credential: with the switch on, the card is a person's (§4.3).
  if (user === null && rolesOn(ctx)) {
    ctx.log.info('review.card_person_refused', { rule: 'sign-in-again' });
    throw new ApiError('refused', 'sign in on the console to see this review', 'sign-in-again');
  }
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', `no item ${input.key}`);
  const repo = config.apps[item.app]?.repo;
  const run = await ctx.store.getActiveRun(item.id);
  if (
    !repo ||
    run?.state !== 'waiting' ||
    (run.waitKind !== 'ci' && run.waitKind !== 'review') ||
    run.prNumber === null ||
    run.headSha === null
  ) {
    throw new ApiError('conflict', `${input.key} has no pull request in review`, 'not-in-review');
  }
  const headSha = run.headSha;
  let pr: Pr;
  let checks: ReturnType<typeof ciChecks>;
  let reviews: Review[];
  try {
    pr = await ctx.forge.getPR(repo, run.prNumber);
    if (pr.state !== 'open') {
      throw new ApiError('conflict', `${input.key} has no pull request in review`, 'not-in-review');
    }
    [checks, reviews] = await Promise.all([
      ctx.forge.checks(repo, headSha).then(ciChecks),
      ctx.forge.reviews(repo, pr.number),
    ]);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    ctx.log.warn('review.card_unreadable', { runId: run.id });
    throw new ApiError('unavailable', 'GitHub could not be read; try again');
  }
  // As the poller reads them: a review with no readable commit or author approves or asks nothing.
  reviews = reviews.filter(
    (r) => ShaSchema.safeParse(r.commitSha).success && Number.isSafeInteger(r.authorId) && r.authorId > 0,
  );
  const on = rolesOn(ctx);
  const can = await canOf(ctx, config, item, user);
  const handled = await receivedReviews(ctx, run.id);
  const checksState = ciState(checks).kind;
  return {
    key: item.key,
    app: item.app,
    pr: { number: pr.number, url: prUrl(repo, pr.number) },
    headSha,
    checks: checksState,
    reviewApp: reviewAppOf(deps),
    can: { approve: can.approve, requestChanges: can.requestChanges },
    ifApprove: await ifApproveOf(ctx, { item, run, pr, repo, reviews, handled, user, on, checksState, can }),
    ifChanges: {
      ...(await roundOf(ctx, config, run)),
      // Item 11's guard 2: after a fix round a non-admin started, a person approves the new head.
      thenNeedsPerson: on && can.role !== 'admin',
    },
    reviews: history(reviews, headSha),
    mine: mineOf(reviews, user, headSha),
  };
}

function reviewAppOf(deps: ReviewCardDeps): ReviewCardOutput['reviewApp'] {
  const app = deps.reviewApp();
  return app ? { clientId: app.clientId } : null;
}

/** The buttons' rules, and the person's role on the app's repository when the switch is on. */
interface Can {
  approve: ReviewCanRule | null;
  requestChanges: ReviewCanRule | null;
  role: GitHubRole | null;
}

async function canOf(ctx: ReviewCardCtx, config: EffectiveConfig, item: Item, user: VerifiedUser | null): Promise<Can> {
  const both = (rule: ReviewCanRule): Can => ({ approve: rule, requestChanges: rule, role: null });
  if (!decisionDoorOn(config, 'console')) return both('door-off');
  if (user === null) return both('sign-in-again');
  if (!rolesOn(ctx)) {
    return user.id === ctx.config.owner.id ? { approve: null, requestChanges: null, role: null } : both('not-owner');
  }
  const approve = await roleRule(ctx, 'approve', user.id, item);
  const requestChanges = await roleRule(ctx, 'requestChanges', user.id, item);
  const role = approve.role;
  if (approve.rule !== null) return { approve: approve.rule, requestChanges: requestChanges.rule, role };
  // Item 11's guard 1: the person who asked approves only as an admin (who asked unknown: admin only).
  const requester = await requesterOrUnknown(ctx, item);
  const own = requester === 'unknown' || requester.has(user.id);
  return { approve: own && role !== 'admin' ? 'self-review' : null, requestChanges: requestChanges.rule, role };
}

/** The role rule `approve` or `requestChanges` would apply now, read from the 60 s cache. */
async function roleRule(
  ctx: ReviewCardCtx,
  action: 'approve' | 'requestChanges',
  forgeId: number,
  item: Item,
): Promise<{ rule: ReviewCanRule | null; role: GitHubRole | null }> {
  try {
    const r = await decisionRole(ctx, action, forgeId, item, { cached: true });
    return r.ok ? { rule: null, role: r.role } : { rule: r.refusal.rule, role: null };
  } catch {
    return { rule: 'role-unreadable', role: null };
  }
}

async function requesterOrUnknown(ctx: ReviewCardCtx, item: Item): Promise<Requester> {
  try {
    return await requesterOf(ctx, item);
  } catch {
    return 'unknown';
  }
}

/**
 * The round a request for changes would start, of how many, and how the run ends past the last.
 * RV-7: `approve`'s and `requestChanges`' answer reads it too (`review/submit.ts`).
 */
export async function roundOf(
  ctx: ReviewCardCtx,
  config: EffectiveConfig,
  run: Run,
): Promise<Omit<ReviewCardOutput['ifChanges'], 'thenNeedsPerson'>> {
  const budget = fixBudget(config.policy);
  // An undo's pull request takes no fix at all (`startFix`): a request for changes ends the run.
  const undo = await isUndoRun(ctx, run.id);
  if (budget.kind === 'shared') {
    return { round: run.fixSteps + 1, limit: undo ? 0 : budget.max, onExhausted: 'checks' };
  }
  const rows: LogEntryInput[] = [];
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId: run.id, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    rows.push(...page);
    if (page.length < 1000) break;
    afterId = page[page.length - 1]?.id;
  }
  return {
    round: fixCountsOf(rows).review + 1,
    limit: undo ? 0 : budget.review,
    onExhausted: budget.followUp ? 'follow-up' : 'review',
  };
}

/** The card's history: approve and request-changes reviews, none dismissed, the forge described fully, newest first. */
function history(reviews: readonly Review[], headSha: string): ReviewCardReview[] {
  const out: ReviewCardReview[] = [];
  for (const r of [...reviews].sort((a, b) => b.id - a.id)) {
    if (out.length >= REVIEW_LIMITS.reviews) break;
    if (r.state !== 'approved' && r.state !== 'changes_requested') continue;
    const note = noteOf(r.body);
    const row = ReviewCardReviewSchema.safeParse({
      reviewId: r.id,
      login: r.authorLogin,
      state: r.state,
      headSha: r.commitSha,
      onHead: r.commitSha === headSha,
      at: r.submittedAt?.toISOString(),
      url: r.url,
      ...(note !== null ? { note } : {}),
    });
    if (row.success) out.push(row.data);
  }
  return out;
}

/** A review's text as the card may show it: masked and cut; none when empty or when it hides text. */
function noteOf(body: string): string | null {
  const text = body.trim();
  if (text === '' || findHiddenText(text).length > 0) return null;
  // Without terminal codes: a colour right before a token hides it from `mask` alone.
  const plain = maskPlain(text);
  return plain === '' ? null : cut(plain, REVIEW_LIMITS.note);
}

function mineOf(reviews: readonly Review[], user: VerifiedUser | null, headSha: string): ReviewCardOutput['mine'] {
  if (user === null) return null;
  const latest = latestByAuthor(reviews).find((r) => r.authorId === user.id);
  return latest?.state === 'approved' && latest.commitSha === headSha ? 'approved-on-head' : null;
}

interface ApproveFacts {
  item: Item;
  run: Run;
  pr: Pr;
  repo: Repo;
  reviews: readonly Review[];
  handled: Pick<ReadonlySet<number>, 'has'>;
  user: VerifiedUser | null;
  on: boolean;
  checksState: ReviewCardOutput['checks'];
  can: Can;
}

/** What item 11 would decide with this person's approval of the head added (see the head of this file). */
async function ifApproveOf(ctx: ReviewCardCtx, f: ApproveFacts): Promise<ReviewIfApprove> {
  // Nobody to add, a head the poller is about to move back to CI, or a pull request only a person merges.
  if (f.user === null || f.pr.headSha !== f.run.headSha || neverMerged(f.item)) return 'not-known';
  // A person whose button is refused adds no approval (self-review still shows what the rules decide).
  if (f.can.approve !== null && f.can.approve !== 'self-review') return 'not-known';
  const headSha = f.pr.headSha;
  const mine: Review = {
    id: Math.max(0, ...f.reviews.map((r) => r.id)) + 1,
    authorId: f.user.id,
    state: 'approved',
    commitSha: headSha,
    body: '',
  };
  const reviews = [...f.reviews, mine];
  // The merge itself waits for a verified head (the review wait) and green checks; a pull request
  // that conflicts is refused `not-mergeable` (null: GitHub is still computing, the merge waits).
  const merges: ReviewIfApprove =
    f.pr.mergeable === false
      ? 'not-known'
      : f.run.waitKind === 'review' && f.checksState === 'green'
        ? 'merges'
        : 'merges-when-green';
  if (!f.on) {
    // Only the configured owner's latest review counts; an unhandled request of theirs starts a fix first.
    const a = reviewAction({ reviews, ownerId: ctx.config.owner.id, headSha, handled: f.handled });
    if (a.kind === 'merge') return merges;
    return a.kind === 'fix' || a.why === 'handled' ? 'held-by-change-request' : 'needs-approvals';
  }
  try {
    const reader = roleReaderOf(ctx);
    const roles = new Map<number, RoleReading>();
    for (const r of latestByAuthor(reviews)) {
      roles.set(r.authorId, await reader.roleFor(r.authorId, f.repo, { cached: true }));
    }
    // A role GitHub did not give (the person's, or another reviewer's) leaves the outcome open.
    if ([...roles.values()].some((r) => r.kind !== 'role' && r.kind !== 'none')) return 'not-known';
    const requester = await requesterOrUnknown(ctx, f.item);
    const c = classify({ reviews, roles, headSha, handled: f.handled, requester });
    if (c.kind === 'fix') return 'held-by-change-request';
    if (c.kind === 'none') {
      if (c.why === 'role-unreadable') return 'not-known';
      if (c.why === 'handled') return 'held-by-change-request';
      return 'needs-approvals';
    }
    const judged = judgeApprovals(c.counted, await readRules(ctx, f.repo, f.pr));
    if (judged.kind === 'merge') return merges;
    if (judged.kind === 'none' && judged.why === 'no-code-owner') return 'needs-code-owner';
    if (judged.kind === 'none' && judged.why === 'too-few') return 'needs-approvals';
    return 'not-known';
  } catch {
    return 'not-known';
  }
}
