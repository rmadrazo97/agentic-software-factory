// Reviews from the console (spec SA/RV §5.3, RV-7): `approve` and `requestChanges`. The signed-in
// person's own GitHub review of the item's pull request, sent with the review App's one-use token.
// The checks run in the spec's order; each refusal writes `decision.refused { action, check }` and
// changes nothing:
//  1. the `console` door only: any other door, a run token (the MCP `/session`), an agent shell or a
//     remote caller is refused `door`;
//  2. `console` in `decisionDoors`, else `door-off`;
//  3. `requestChanges`: a note the masker's rules would change is refused `note-secret` and never
//     sent (owner decision D2). Only the rules count: the masker's own folding (NFKC, ignorable code
//     points) changes harmless text too (a no-break space, a ligature), so it is not a secret;
//  4. the person: `verifyUserSession(userToken)` (identity client), else `bad-token`;
//  5. the nonce: consumed now whatever follows; live, bound to this key, the console door, this
//     person (sign-in item 15) and this head (RV-5), else `bad-nonce`;
//  6. the item's run waits on `ci` or `review` with a pull request and a head, else `not-in-review`;
//  7. the role: switch on, `decisionRole` read live (`write`; owner-only items stay the owner's);
//     switch off, the configured owner only (`not-owner`), with no role read;
//  8. `approve` only, switch on: the person who asked (or an unknown asker) approves only as an
//     admin (`self-review`, item 11's guard 1);
//  9. the head the card showed is the run's head and GitHub's live head, else `head-moved`;
// 10. the review token: `verifyReviewSession` names the same person, else `review-token`;
// 11. adopt: the person's latest review of the pull request is already this one on this head (a
//     retry after a crash): use it, send nothing;
// 12. submit with `commit_id` = the head and the note as the body. GitHub says no: `review-rejected`;
//     the review App cannot reach the repo: `review-app-not-installed`;
// 13. log `review.submitted` as the person at the console door (no note, no token);
// 14. answer what happens next (a request's round is read before step 12, so nothing but the log row
//     can fail once the review is on GitHub). Nothing here merges or starts a fix: the poller does
//     (sign-in item 11).
//
// Before step 4 a refusal is the service's (`unverified`, door `console`); after it, a refused person
// is named as `refusedActor` names them (the owner; with the switch on, a person who already has an
// opaque ID, SA-7; else the service's row: none is minted, inv-78); once the role passed, rows name
// the person. The repository and pull request come from the item's own run,
// never from the input. Neither token is ever logged, stored, put in an error or answered.
// At most `REVIEW_SUBMIT_LIMIT.count` review actions per person per window, in memory.
import {
  type AccessData,
  type Actor,
  ApiError,
  type ApiErrorCode,
  type ApproveInput,
  decisionDoorOn,
  type EffectiveConfig,
  type GitHubRole,
  mask,
  REVIEW_REFUSAL_CHECKS,
  type RequestChangesInput,
  type ReviewAction,
  type ReviewIfApprove,
  type ReviewNext,
  type ReviewRefusalRule,
  type ReviewState,
  type ReviewSubmitOutput,
  type Run,
  ShaSchema,
} from '@asf/api';
import { ForgeError, type Pr, type Review } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { prUrl } from '../intake/common.js';
import { decisionNoncesOf, nonceFitsHead, nonceFitsPerson, reviewHeadOf } from '../intake/decision-nonce.js';
import { decisionRole, ROLE_REFUSALS, refusedActor, roleActor, rolesOn } from '../intake/decision-role.js';
import { latestByAuthor, requesterOf } from './approvals.js';
import { type ReviewCardDeps, reviewCard, roundOf } from './card.js';

export type ReviewSubmitCtx = Pick<ServiceContext, 'config' | 'factory' | 'forge' | 'store' | 'log' | 'clock'>;

export interface ReviewSubmitDeps {
  /** The review App of the host config as loaded (its slug names the install link). */
  reviewApp: () => { clientId: string; slug?: string } | undefined;
}

/** Spec §5.3: 10 review actions per person per minute, kept in memory. */
export const REVIEW_SUBMIT_LIMIT = { count: 10, windowMs: 60_000 } as const;

/** The fixed text and code of each refusal (the role rules keep `decision-role.ts`'s text). */
const REFUSALS: Readonly<Record<ReviewRefusalRule, { code: ApiErrorCode; message: string }>> = {
  door: { code: 'forbidden', message: 'reviews are made on the console, by a person, only' },
  'door-off': {
    code: 'forbidden',
    message: 'decisions are turned off on the console (decisionDoors); review on GitHub',
  },
  'bad-nonce': {
    code: 'refused',
    message: 'the decision nonce is missing, expired, used or for another item or head; show the item again',
  },
  'bad-token': { code: 'refused', message: 'the forge did not accept the user session; sign in again' },
  'not-owner': {
    code: 'refused',
    message: 'only the configured owner can review from the console while access.fromGitHub is off',
  },
  'role-none': { code: ROLE_REFUSALS.none.code, message: ROLE_REFUSALS.none.message },
  'role-too-low': { code: ROLE_REFUSALS.tooLow.code, message: ROLE_REFUSALS.tooLow.message },
  'role-unreadable': { code: ROLE_REFUSALS.unreadable.code, message: ROLE_REFUSALS.unreadable.message },
  'role-no-repo': { code: ROLE_REFUSALS.noRepo.code, message: ROLE_REFUSALS.noRepo.message },
  'role-owner-only': { code: ROLE_REFUSALS.ownerOnly.code, message: ROLE_REFUSALS.ownerOnly.message },
  'self-review': {
    code: 'refused',
    message: 'you asked for this item: only an admin of the repository approves their own; nothing was sent',
  },
  'head-moved': { code: 'conflict', message: 'the pull request moved; show the item again' },
  'review-token': {
    code: 'refused',
    message: 'the review sign-in was not accepted for you; allow reviews from the console again',
  },
  'review-rejected': { code: 'refused', message: 'GitHub refused the review; nothing was recorded' },
  'review-app-not-installed': {
    code: 'refused',
    message: "the review App is not installed on this app's repository; install it, then review again",
  },
  'not-in-review': { code: 'conflict', message: 'the item has no pull request in review' },
  'note-secret': {
    code: 'refused',
    message: 'the note looks like it holds a secret or personal data; remove it and send again',
  },
};

const IGNORABLE_RE = /\p{Default_Ignorable_Code_Point}/gu;

/** The masker's own folding (`foldForMask` in `@asf/api` `mask.ts`, not exported there); a test holds them equal. */
function foldAsMask(text: string): string {
  let cur = text;
  for (let i = 0; i < 4; i += 1) {
    const next = cur.replace(IGNORABLE_RE, '').normalize('NFKC');
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** Whether one of the masker's rules matches the note (D2: refused, not masked: the review carries the person's name). */
export function noteHasSecret(note: string): boolean {
  return mask(note) !== foldAsMask(note);
}

/** The service's two review handlers, with their rate memory. Built once per start. */
export function createReviewSubmit(
  ctx: ReviewSubmitCtx,
  deps: ReviewSubmitDeps,
): {
  approve: (input: ApproveInput, caller: Caller) => Promise<ReviewSubmitOutput>;
  requestChanges: (input: RequestChangesInput, caller: Caller) => Promise<ReviewSubmitOutput>;
} {
  const recent = new Map<number, number[]>();
  /** Counts this action for `forgeId`; true when it is over the limit. */
  function overLimit(forgeId: number): boolean {
    const now = ctx.clock.now().getTime();
    const since = now - REVIEW_SUBMIT_LIMIT.windowMs;
    for (const [id, times] of recent) if (!times.some((t) => t > since)) recent.delete(id);
    const times = (recent.get(forgeId) ?? []).filter((t) => t > since);
    if (times.length >= REVIEW_SUBMIT_LIMIT.count) {
      recent.set(forgeId, times);
      return true;
    }
    times.push(now);
    recent.set(forgeId, times);
    return false;
  }
  const cardDeps: ReviewCardDeps = { reviewApp: () => deps.reviewApp() };
  return {
    approve: (input, caller) => submit(ctx, deps, cardDeps, overLimit, 'approve', input, caller),
    requestChanges: (input, caller) => submit(ctx, deps, cardDeps, overLimit, 'requestChanges', input, caller),
  };
}

type Extra = { unverified?: true; door?: 'console' | Caller['door']; access?: AccessData };

/** Writes `decision.refused { action, check }` and returns the `ApiError` to throw. Nothing else is written. */
async function refuse(
  ctx: ReviewSubmitCtx,
  action: ReviewAction,
  actor: Actor,
  workItemId: string | null,
  rule: ReviewRefusalRule,
  extra: Extra = {},
  message: string = REFUSALS[rule].message,
): Promise<ApiError> {
  const check = REVIEW_REFUSAL_CHECKS[rule];
  await ctx.store.appendLog({
    event: 'decision.refused',
    data: { action, check, ...extra },
    workItemId,
    runId: null,
    stepId: null,
    decision: 'refused',
    reason: null,
    actor,
  });
  ctx.log.warn('review.submit.refused', { action, check, rule });
  return new ApiError(REFUSALS[rule].code, message, rule);
}

async function submit(
  ctx: ReviewSubmitCtx,
  deps: ReviewSubmitDeps,
  cardDeps: ReviewCardDeps,
  overLimit: (forgeId: number) => boolean,
  action: ReviewAction,
  input: ApproveInput & { note?: string },
  caller: Caller,
): Promise<ReviewSubmitOutput> {
  const item = await ctx.store.getWorkItemByKey(input.key);
  const itemId = item?.id ?? null;
  const unverified = (rule: ReviewRefusalRule, door: Caller['door'] = 'console') =>
    refuse(ctx, action, 'service', itemId, rule, { unverified: true, door });
  // A verified person refused before their role passed: the owner's own row, else the service's.
  const refuseFor = async (forgeId: number, rule: ReviewRefusalRule, extra: Extra = {}, message?: string) => {
    const actor = await refusedActor(ctx, forgeId, 'console');
    return refuse(
      ctx,
      action,
      actor,
      itemId,
      rule,
      actor === 'service' ? { ...extra, door: 'console' } : extra,
      message,
    );
  };

  // 1. The console door, a person's call: never a run token, an agent shell or a remote caller.
  if (
    caller.door !== 'console' ||
    caller.sessionUserId !== undefined ||
    caller.agentShell === true ||
    caller.remote === true
  ) {
    throw await unverified('door', caller.door);
  }
  // 2. Decisions on the console.
  const config = ctx.factory.current();
  if (!config) throw new ApiError('unavailable', 'no applied configuration yet');
  if (!decisionDoorOn(config, 'console')) throw await unverified('door-off');
  // 3. A note with a likely secret is refused, never masked and sent (D2).
  const note = action === 'requestChanges' ? (input.note ?? '') : null;
  if (note !== null && noteHasSecret(note)) throw await unverified('note-secret');

  // 4. The person, through the identity-only client. The token goes nowhere else.
  let person: { login: string; id: number };
  try {
    person = await ctx.forge.verifyUserSession(input.userToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token') ctx.log.warn('review.submit.forge_error', { code: e.code });
    throw await unverified('bad-token');
  }

  // 5. The nonce: spent now, whatever follows (a rate-limited call too).
  const on = rolesOn(ctx);
  const taken = decisionNoncesOf(ctx).take(
    input.nonce,
    ctx.clock.now(),
    (b) => b.key === input.key && b.door === 'console' && nonceFitsHead(b, input.headSha),
  );
  if (overLimit(person.id)) {
    ctx.log.warn('review.submit.limited', { action });
    throw new ApiError('refused', 'too many reviews from the console; wait a minute', 'rate-limited');
  }
  if (taken === null || !nonceFitsPerson(taken.person, person.id, on)) throw await refuseFor(person.id, 'bad-nonce');

  // 6. A run in review: waiting on CI or review, with a pull request and a head.
  const run = item ? await ctx.store.getActiveRun(item.id) : null;
  const repo = item ? config.apps[item.app]?.repo : undefined;
  const head = reviewHeadOf(run);
  if (!item || !run || !repo || head === null || run.prNumber === null) {
    throw await refuseFor(person.id, 'not-in-review');
  }

  // 7. The role, live (switch on), or the configured owner (switch off: no role is read).
  let access: AccessData | undefined;
  let role: GitHubRole | null = null;
  if (on) {
    let r: Awaited<ReturnType<typeof decisionRole>>;
    try {
      r = await decisionRole(ctx, action, person.id, item);
    } catch {
      throw await refuseFor(person.id, 'role-unreadable');
    }
    if (!r.ok) throw await refuseFor(person.id, r.refusal.rule, { access: r.access });
    access = r.access;
    role = r.role;
  } else if (person.id !== ctx.config.owner.id) {
    throw await refuseFor(person.id, 'not-owner');
  }
  const actor = await roleActor(ctx, person.id, 'console');
  const refusePassed = (rule: ReviewRefusalRule, message?: string) =>
    refuse(ctx, action, actor, item.id, rule, access ? { access } : {}, message);

  // 8. Item 11's guard 1: the person who asked approves only as an admin (an unknown asker: admin only).
  if (action === 'approve' && on && role !== 'admin') {
    const requester = await requesterOf(ctx, item);
    if (requester === 'unknown' || requester.has(person.id)) throw await refusePassed('self-review');
  }

  // 9. The head the card showed is the run's and GitHub's.
  let pr: Pr;
  try {
    pr = await ctx.forge.getPR(repo, run.prNumber);
  } catch (e) {
    ctx.log.warn('review.submit.forge_error', { code: e instanceof ForgeError ? e.code : 'unknown' });
    throw new ApiError('unavailable', 'GitHub could not be read; nothing was sent');
  }
  if (pr.state !== 'open') throw await refusePassed('not-in-review');
  if (input.headSha !== head || pr.headSha !== head) {
    const now = pr.headSha !== input.headSha && ShaSchema.safeParse(pr.headSha).success ? pr.headSha : head;
    throw await refusePassed('head-moved', `the pull request moved; its head is now ${now}; show the item again`);
  }

  // 10. The review token is this person's, of the review App.
  if (ctx.forge.verifyReviewSession === undefined) throw await refusePassed('review-token');
  let reviewer: { login: string; id: number };
  try {
    reviewer = await ctx.forge.verifyReviewSession(input.reviewToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token') ctx.log.warn('review.submit.forge_error', { code: e.code });
    throw await refusePassed('review-token');
  }
  if (reviewer.id !== person.id) throw await refusePassed('review-token');

  // 11. Adopt the person's own latest review when it is already this one (read with the App's token).
  const state: ReviewState = action === 'approve' ? 'approved' : 'changes_requested';
  let reviews: Review[];
  try {
    reviews = await ctx.forge.reviews(repo, pr.number);
  } catch (e) {
    ctx.log.warn('review.submit.forge_error', { code: e instanceof ForgeError ? e.code : 'unknown' });
    throw new ApiError('unavailable', 'GitHub could not be read; nothing was sent');
  }
  const latest = latestByAuthor(reviews).find((r) => r.authorId === person.id);
  const adopt =
    latest !== undefined &&
    latest.state === state &&
    latest.commitSha === head &&
    (note === null || latest.body.trim() === note)
      ? latest
      : null;

  // What a request for changes starts does not depend on the submit: read before it, so nothing
  // but the log row can fail once the review is on GitHub.
  const changes = action === 'requestChanges' ? await changesNext(ctx, config, run) : null;

  // 12. Submit, once, on the head.
  let sent: { id: number; url: string };
  if (adopt !== null) {
    sent = { id: adopt.id, url: adopt.url ?? `${prUrl(repo, pr.number)}#pullrequestreview-${adopt.id}` };
  } else {
    if (ctx.forge.submitReview === undefined) throw await refusePassed('review-rejected');
    try {
      sent = await ctx.forge.submitReview(repo, pr.number, {
        token: input.reviewToken,
        event: action === 'approve' ? 'APPROVE' : 'REQUEST_CHANGES',
        commitSha: head,
        ...(note !== null ? { body: note } : {}),
      });
    } catch (e) {
      const code = e instanceof ForgeError ? e.code : null;
      if (code === 'review-rejected') throw await refusePassed('review-rejected');
      if (code === 'not-accessible') throw await refusePassed('review-app-not-installed', installLine(deps));
      if (code === 'bad-token') throw await refusePassed('review-token');
      ctx.log.warn('review.submit.forge_error', { code: code ?? 'unknown' });
      throw new ApiError('unavailable', 'GitHub did not take the review; try again');
    }
  }

  // 13. The audit row: the person at the console door. No note, no token. An adopted review that
  // already has its row (a second click on the same head) is not listed twice.
  const logged =
    adopt !== null &&
    (await ctx.store.listLog({ runId: run.id })).some(
      (r) => r.event === 'review.submitted' && (r.data as { reviewId?: unknown } | null)?.reviewId === sent.id,
    );
  if (!logged) {
    await ctx.store.appendLog({
      event: 'review.submitted',
      data: { reviewId: sent.id, state, headSha: head, adopted: adopt !== null, ...(access ? { access } : {}) },
      workItemId: item.id,
      runId: run.id,
      stepId: null,
      decision: 'info',
      reason: null,
      actor,
    });
  }
  ctx.log.info('review.submitted', { action, adopted: adopt !== null });

  // 14. What happens next (the poller's to do).
  const next: ReviewNext = changes ?? (await approveNext(ctx, cardDeps, input.key, person));
  return { reviewId: sent.id, state, headSha: head, url: sent.url, adopted: adopt !== null, next };
}

/** The `review-app-not-installed` text, naming the install link when the review App's slug is known. */
function installLine(deps: ReviewSubmitDeps): string {
  const slug = deps.reviewApp()?.slug;
  const base = REFUSALS['review-app-not-installed'].message;
  return slug && /^[a-z0-9-]{1,64}$/.test(slug)
    ? `${base}: https://github.com/apps/${slug}/installations/new`
    : `${base} (the review App's page on GitHub, Install App)`;
}

/** After an approval: what item 11 now decides, as the review card computes it; `not-known` on any failure. */
async function approveNext(
  ctx: ReviewSubmitCtx,
  cardDeps: ReviewCardDeps,
  key: string,
  person: { login: string; id: number },
): Promise<ReviewIfApprove> {
  try {
    return (await reviewCard(ctx, cardDeps, { key }, person)).ifApprove;
  } catch {
    return 'not-known';
  }
}

/** After a request for changes: the fix round it starts, of how many, or how the run ends with none left. */
async function changesNext(ctx: ReviewSubmitCtx, config: EffectiveConfig, run: Run): Promise<ReviewNext> {
  const r = await roundOf(ctx, config, run);
  return r.round > r.limit ? { ends: r.onExhausted ?? 'review' } : { round: r.round, limit: r.limit };
}
