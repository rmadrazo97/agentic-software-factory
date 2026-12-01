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
export const TERMINAL_ITEM_STATES: readonly ItemState[] = ['merged', 'failed', 'cancelled'];
/** A run in one of these states blocks `factory start` and a second run on the item. */
export const ACTIVE_RUN_STATES: readonly RunState[] = ['queued', 'running', 'waiting'];
export const TERMINAL_RUN_STATES: readonly RunState[] = ['done', 'failed', 'cancelled'];

/**
 * Allowed item moves (§12). `failed → queued` is `retry`. `in_review → running` is a fix step
 * after "changes requested". `merged` and `cancelled` are terminal.
 */
export const ITEM_TRANSITIONS: Readonly<Record<ItemState, readonly ItemState[]>> = {
  created: ['triaged', 'failed', 'cancelled'],
  triaged: ['queued', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['in_review', 'failed', 'cancelled'],
  in_review: ['running', 'merged', 'failed', 'cancelled'],
  merged: [],
  failed: ['queued'],
  cancelled: [],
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

export function canMoveItem(from: ItemState, to: ItemState): boolean {
  return ITEM_TRANSITIONS[from].includes(to);
}

export function canMoveRun(from: RunState, to: RunState): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}
