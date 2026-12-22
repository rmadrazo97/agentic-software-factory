// Reviews from the console (spec SA/RV §4.1, RV-1): Approve and Request changes on an Inbox card are
// real GitHub reviews by the signed-in person, sent with a one-use token of the review App. Three
// optional actions (`OPTIONAL_ACTIONS.reviewCard`, `approve`, `requestChanges`), on the `console`
// door only: no MCP tool, no CLI, no chat, never in `MCP_PUBLIC_TOOLS`.
// - `reviewCard`: what the card shows (the head, the checks, who reviewed, what each button would
//   do and why one is not offered). Bound always; app `read`.
// - `approve` and `requestChanges`: bound only while `reviewApp` is set in the host config; app
//   `write`, checked live by their handler. They only put the review on GitHub: merging and fix
//   rounds stay the poller's (sign-in item 11). The input names a key and a head, never a repository
//   or a pull request number (threat 11), and carries its proof (nonce, the person's identity token,
//   the review token).
// - A review token or a user token is never in an answer, a log row, an error text or a file.
// - No refusal enum grows: every rule here maps onto a check `DECISION_REFUSAL_CHECKS` already holds,
//   and `DECISION_REFUSAL_ACTIONS` already names `approve` and `requestChanges`.
import { z } from 'zod';
import type { DECISION_REFUSAL_ACTIONS, DecisionRefusalCheck } from './events.js';
import { AppNameSchema, ForgeLoginSchema, ShaSchema, TimestampSchema, WorkItemKeySchema } from './ids.js';
import { STEP_LIMITS } from './steps.js';

export const REVIEW_LIMITS = {
  /** A request-changes note, after trim; the fix step takes it as `reviewText`, so the two caps are one. */
  note: STEP_LIMITS.reviewText,
  /** Reviews in the card's history, newest first. */
  reviews: 20,
  /** A token the console passes through (the person's identity token, the review token). */
  token: 512,
  /** A pull request or review URL. */
  url: 2048,
} as const;

/** The two review actions, as `decision.refused { action }` already names them. */
export const REVIEW_ACTIONS = [
  'approve',
  'requestChanges',
] as const satisfies readonly (typeof DECISION_REFUSAL_ACTIONS)[number][];
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

// ---- the rule names ----

/**
 * Why `reviewCard` does not offer a button (`can.approve`, `can.requestChanges`), the first that
 * fails in this order. `remote` is not here: the service cannot tell a remote viewer from a local
 * one, so the console server refuses remote review routes itself. `role-*` are the role gate's
 * (`decision-role.ts`); `not-owner` is the switch-off rule for anyone but the configured owner;
 * `self-review` is for approve only.
 */
export const REVIEW_CAN_RULES = [
  'door-off',
  'sign-in-again',
  'role-unreadable',
  'role-none',
  'role-too-low',
  'role-no-repo',
  'role-owner-only',
  'not-owner',
  'self-review',
] as const;
export type ReviewCanRule = (typeof REVIEW_CAN_RULES)[number];

/**
 * Why `approve` or `requestChanges` refused: the rule in the answer and the service log, and the
 * check its `decision.refused { action, check }` row stores. Every check is one the row already takes.
 * `door`: a call that carries a run token (any other door never reaches the handler).
 */
export const REVIEW_REFUSAL_CHECKS = {
  door: 'door',
  'door-off': 'door-off',
  'bad-nonce': 'bad-nonce',
  'bad-token': 'bad-token',
  'not-owner': 'not-owner',
  'role-none': 'not-owner',
  'role-too-low': 'not-owner',
  'role-unreadable': 'not-owner',
  'role-no-repo': 'not-owner',
  'role-owner-only': 'not-owner',
  'self-review': 'self-review',
  'head-moved': 'head-moved',
  'review-token': 'review-token',
  'review-rejected': 'review-rejected',
  'review-app-not-installed': 'review-rejected',
  'not-in-review': 'not-waiting',
  'note-secret': 'note-unredacted',
} as const satisfies Record<string, DecisionRefusalCheck>;
export type ReviewRefusalRule = keyof typeof REVIEW_REFUSAL_CHECKS;
export const REVIEW_REFUSAL_RULES = Object.keys(REVIEW_REFUSAL_CHECKS) as [ReviewRefusalRule, ...ReviewRefusalRule[]];

// ---- shared pieces ----

/** A decision nonce, as `DecisionNonceSchema` in `actions.ts` (which imports this file); a test keeps them equal. */
const NonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** An App's client ID, as `ReviewAppSchema` in `host.ts` takes it (that file reaches this one); a test keeps them equal. */
const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const TokenSchema = z.string().min(1).max(REVIEW_LIMITS.token);
const Count = z.number().int().nonnegative();
const GitHubIdSchema = z.number().int().positive();
const HttpsUrl = z
  .url({ protocol: /^https$/ })
  .max(REVIEW_LIMITS.url)
  .refine((u) => {
    const p = new URL(u);
    return p.username === '' && p.password === '';
  }, 'a URL served here carries no user or password');

/** The state of the head's checks as the card shows it. */
export const REVIEW_CHECKS_STATES = ['green', 'pending', 'red', 'none'] as const;

/**
 * What an approval of this head by this person would lead to, as item 11 would decide it with that
 * review added: it merges (now, or once the checks are green), it still needs a code owner or more
 * approvals, a request for changes holds it, or something could not be read (`not-known`).
 */
export const REVIEW_IF_APPROVE = [
  'merges',
  'merges-when-green',
  'needs-code-owner',
  'needs-approvals',
  'held-by-change-request',
  'not-known',
] as const;
export type ReviewIfApprove = (typeof REVIEW_IF_APPROVE)[number];

/** How a run ends when its fix rounds are used up (`fixBudget`): as checks, as review, or as a follow-up. */
export const REVIEW_ENDS = ['checks', 'review', 'follow-up'] as const;
export type ReviewEnds = (typeof REVIEW_ENDS)[number];

/** A GitHub review state the card and the actions name (a comment-only review is neither). */
export const REVIEW_STATES = ['approved', 'changes_requested'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

// ---- reviewCard ----

export const ReviewCardInputSchema = z.object({ key: WorkItemKeySchema }).strict();
export type ReviewCardInput = z.infer<typeof ReviewCardInputSchema>;

/**
 * One review of the pull request. `onHead`: on the head the card shows. `note`: the review's text,
 * masked by the service.
 */
export const ReviewCardReviewSchema = z
  .object({
    reviewId: GitHubIdSchema,
    login: ForgeLoginSchema,
    state: z.enum(REVIEW_STATES),
    headSha: ShaSchema,
    onHead: z.boolean(),
    at: TimestampSchema,
    url: HttpsUrl,
    note: z.string().max(REVIEW_LIMITS.note).optional(),
  })
  .strict();
export type ReviewCardReview = z.infer<typeof ReviewCardReviewSchema>;

/**
 * `reviewApp`: null while no review App is configured; the console then keeps the "Open PR" link.
 * `can.<act>`: null when the button is offered, else the first rule that fails. `ifChanges`: the fix
 * round a request would start (`round` is rounds used + 1, so `round > limit` means none are left),
 * of how many, how the run ends past the last, and whether a person must then approve the new head
 * (item 11's guard 2). `mine`: the caller already approved this head.
 */
export const ReviewCardOutputSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    pr: z.object({ number: z.number().int().positive(), url: HttpsUrl }).strict(),
    headSha: ShaSchema,
    checks: z.enum(REVIEW_CHECKS_STATES),
    reviewApp: z.object({ clientId: ClientIdSchema }).strict().nullable(),
    can: z
      .object({ approve: z.enum(REVIEW_CAN_RULES).nullable(), requestChanges: z.enum(REVIEW_CAN_RULES).nullable() })
      .strict(),
    ifApprove: z.enum(REVIEW_IF_APPROVE),
    ifChanges: z
      .object({
        round: Count,
        limit: Count,
        onExhausted: z.enum(REVIEW_ENDS).nullable(),
        thenNeedsPerson: z.boolean(),
      })
      .strict(),
    reviews: z.array(ReviewCardReviewSchema).max(REVIEW_LIMITS.reviews),
    mine: z.literal('approved-on-head').nullable(),
  })
  .strict()
  .refine((c) => c.reviews.every((r) => r.onHead === (r.headSha === c.headSha)), {
    message: 'a review is on the head exactly when its commit is the head the card shows',
  })
  .refine((c) => c.can.requestChanges !== 'self-review', {
    message: 'self-review refuses approve only',
  });
export type ReviewCardOutput = z.infer<typeof ReviewCardOutputSchema>;

// ---- approve and requestChanges ----

/**
 * The console's call. `headSha`: the head the card showed (a push since refuses `head-moved`).
 * `nonce`: from `status { key }`, single use, bound to the key, the console door, the person and the
 * head. `userToken`: the person's identity token (`GET /user` through the sign-in App). `reviewToken`:
 * the review App's one-use token, revoked by the console right after. No repository or pull request
 * number: the service takes both from the item's own run.
 */
export const ApproveInputSchema = z
  .object({
    key: WorkItemKeySchema,
    headSha: ShaSchema,
    nonce: NonceSchema,
    userToken: TokenSchema,
    reviewToken: TokenSchema,
  })
  .strict();
export type ApproveInput = z.infer<typeof ApproveInputSchema>;

/** As `approve`, with the note the fix round gets (1 to `REVIEW_LIMITS.note` characters after trim, never cut). */
export const RequestChangesInputSchema = ApproveInputSchema.extend({
  note: z.string().trim().min(1).max(REVIEW_LIMITS.note),
}).strict();
export type RequestChangesInput = z.infer<typeof RequestChangesInputSchema>;

/**
 * What happens next. After `approve`: what item 11 now decides (`REVIEW_IF_APPROVE`). After
 * `requestChanges`: the fix round it starts, of how many, or how the run ends with none left.
 */
export const ReviewNextSchema = z.union([
  z.enum(REVIEW_IF_APPROVE),
  z.object({ round: Count, limit: Count }).strict(),
  z.object({ ends: z.enum(REVIEW_ENDS) }).strict(),
]);
export type ReviewNext = z.infer<typeof ReviewNextSchema>;

/** `adopted`: the person's review of the same state on this head already existed and was used (no new one). */
export const ReviewSubmitOutputSchema = z
  .object({
    reviewId: GitHubIdSchema,
    state: z.enum(REVIEW_STATES),
    headSha: ShaSchema,
    url: HttpsUrl,
    adopted: z.boolean(),
    next: ReviewNextSchema,
  })
  .strict()
  .refine((o) => (o.state === 'approved') === (typeof o.next === 'string'), {
    message: 'an approval says what item 11 decides; a request for changes says which round, or how the run ends',
  });
export type ReviewSubmitOutput = z.infer<typeof ReviewSubmitOutputSchema>;
