// Lifecycle enumerations (plan §8, §12). The store keeps them as text with CHECK; the
// transition tables below are the only moves the store accepts (it refuses any other).

export const ITEM_STATES = [
  'created',
  'triaged',
  'queued',
  'running',
  'in_review',
  'merged',
  'failed',
  'cancelled',
] as const;
export type ItemState = (typeof ITEM_STATES)[number];

export const RUN_STATES = ['queued', 'running', 'waiting', 'done', 'failed', 'cancelled'] as const;
export type RunState = (typeof RUN_STATES)[number];

/** Why a run (or item) failed or was cancelled. A code, never text. */
export const RUN_REASONS = [
  'limit',
  'preflight',
  'checks',
  'harness',
  'forbidden-path',
  'hidden-text',
  'interrupted',
  'ci-check',
  'sandbox',
  'expired',
  'killed',
  'closed',
] as const;
export type RunReason = (typeof RUN_REASONS)[number];

export const WAIT_KINDS = ['ci', 'review'] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

export const STEP_STATES = ['running', 'ok', 'failed', 'killed'] as const;
export type StepState = (typeof STEP_STATES)[number];

export const BRIEF_STATUSES = ['draft', 'accepted', 'superseded'] as const;
export type BriefStatus = (typeof BRIEF_STATUSES)[number];

/** Triage's routes. Only `direct` and `brief` can be accepted in v0.1; the others show "needs v0.3". */
export const ROUTES = ['direct', 'brief', 'spec', 'program'] as const;
export type Route = (typeof ROUTES)[number];
export const ACCEPTABLE_ROUTES: readonly Route[] = ['direct', 'brief'];

export const RUN_TEXT_KINDS = ['request', 'brief', 'report', 'review_brief', 'review_text'] as const;
export type RunTextKind = (typeof RUN_TEXT_KINDS)[number];

/** Merge tiers available in v0.1 (auto-merge is v0.5). */
export const TIERS = ['approve-merge', 'full-review'] as const;
export type Tier = (typeof TIERS)[number];

/** Why a pull request got full review. A code each; the list is ordered as the tier function checks. */
export const TIER_REASONS = [
  'no-policy',
  'no-approve-merge-tier',
  'too-many-lines',
  'required-status-missing',
  'required-status-not-green',
  'no-checks',
  'never-auto-merge-path',
  'area-cap',
  'diff-truncated',
  'data-unavailable',
] as const;
export type TierReason = (typeof TIER_REASONS)[number];

export const LANES = ['development', 'attended'] as const;
export type Lane = (typeof LANES)[number];

/** How a run came to exist. */
export const RUN_TRIGGERS = ['request', 'retry'] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

/** The model route. `seat` is the only one in v0.1 (decision 47). */
export const MODEL_ROUTES = ['seat'] as const;
export type ModelRouteName = (typeof MODEL_ROUTES)[number];

/** `runs.spend_note`: what a run's model use costs, by route (§8). Seat use is not metered. */
export const SPEND_NOTES = ['seat, uncounted'] as const;
export type SpendNote = (typeof SPEND_NOTES)[number];

/** §8 expiry (runtime 8): an unaccepted draft brief and a run waiting on review, in days. */
export const DRAFT_BRIEF_EXPIRY_DAYS = 14;
export const REVIEW_WAIT_EXPIRY_DAYS = 14;
/** A run waiting on CI (a check stuck `pending`, an unreadable PR) is cancelled `expired` after this. */
export const CI_WAIT_EXPIRY_DAYS = 14;

/** Item states that are not terminal ("open" in `status` with no key). */
export const OPEN_ITEM_STATES: readonly ItemState[] = ['created', 'triaged', 'queued', 'running', 'in_review'];
/**
 * Item states with no live work: nothing runs, nothing is served on the MCP door, the item is not
 * "open". `failed` and `cancelled` can still be retried (`ITEM_TRANSITIONS`), so "terminal" here
 * means "ended", not "final"; only `merged` is final.
 */
export const TERMINAL_ITEM_STATES: readonly ItemState[] = ['merged', 'failed', 'cancelled'];
/** A run in one of these states blocks `factory start` and a second run on the item. */
export const ACTIVE_RUN_STATES: readonly RunState[] = ['queued', 'running', 'waiting'];
export const TERMINAL_RUN_STATES: readonly RunState[] = ['done', 'failed', 'cancelled'];

/**
 * Allowed item moves (§12; v0.2 §3.5). `failed → queued` and `cancelled → queued` are `retry`
 * (v0.2: a killed run or a closed pull request can be handed back). The table allows the move;
 * the store and the service also require an accepted brief and an earlier run, so a declined or
 * expired draft (`triaged → cancelled`) stays where it is (`ApiError` rule `no-accepted-brief`).
 * `in_review → running` is a fix step after "changes requested". Only `merged` is final.
 */
export const ITEM_TRANSITIONS: Readonly<Record<ItemState, readonly ItemState[]>> = {
  created: ['triaged', 'failed', 'cancelled'],
  triaged: ['queued', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['in_review', 'failed', 'cancelled'],
  in_review: ['running', 'merged', 'failed', 'cancelled'],
  merged: [],
  failed: ['queued'],
  cancelled: ['queued'],
};

/**
 * Allowed run moves (§12). `waiting → waiting` changes `wait_kind` (ci → review).
 * `waiting → running` is a fix step. A retry is a new run, never a move out of a terminal state.
 */
export const RUN_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting', 'failed', 'cancelled'],
  waiting: ['waiting', 'running', 'done', 'failed', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
};

/**
 * Why a hand-over (`accept` or `retry` starting a run from the requester's open `session/<key>`
 * pull request head, v0.2 §3.5) was refused. Nothing is created on a refusal. `forbidden-path`:
 * the session diff touches a path of v0.1 §7 step 4 (invariant 9); `hidden-text`: it adds hidden
 * text to an instruction or skill file (§7 step 5); `unreadable`: the pull request, its head or its
 * diff could not be read (invariant 16: no run from a guessed base).
 */
export const HANDOVER_CHECKS = ['forbidden-path', 'hidden-text', 'unreadable'] as const;
export type HandoverCheck = (typeof HANDOVER_CHECKS)[number];

/** Where a run's `app_commit` came from (v0.2 §3.5): the default branch head, or a session head. */
export const RUN_START_FROM = ['base', 'session-head'] as const;
export type RunStartFrom = (typeof RUN_START_FROM)[number];

export function canMoveItem(from: ItemState, to: ItemState): boolean {
  return ITEM_TRANSITIONS[from].includes(to);
}

export function canMoveRun(from: RunState, to: RunState): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}
