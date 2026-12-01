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
  /**
   * v0.6 (plan-v0.6 §3.6, decision 18): the adapter could not deliver isolation (no usable KVM):
   * the run fails closed before any harness start.
   */
  'isolation-unavailable',
  /**
   * v0.6 (plan-v0.6 §3.5, runtime 1): the run's proxy exited mid-step and v0.3's requeue attempts
   * ran out (until then a proxy loss requeues the run).
   */
  'proxy-lost',
] as const;
export type RunReason = (typeof RUN_REASONS)[number];

/**
 * What a `waiting` run waits for. v0.3 (plan-v0.3 §3.1): `answer`, a `spec` step parked its
 * questions (no sandbox is held; the requester answers with `answer`); `accept`, a `spec` step
 * changed the acceptance criteria and the new draft version needs a CLI accept (§3.8). Both
 * leave the run with `waiting → queued`; the item stays `running` while the run is parked.
 */
export const WAIT_KINDS = ['ci', 'review', 'answer', 'accept'] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

export const STEP_STATES = ['running', 'ok', 'failed', 'killed'] as const;
export type StepState = (typeof STEP_STATES)[number];

export const BRIEF_STATUSES = ['draft', 'accepted', 'superseded'] as const;
export type BriefStatus = (typeof BRIEF_STATUSES)[number];

/** Triage's routes (what `DraftBriefSchema.route` may be). */
export const ROUTES = ['direct', 'brief', 'spec', 'program'] as const;
export type Route = (typeof ROUTES)[number];
/**
 * Triage routes `accept` takes. v0.3 (plan-v0.3 §3.1, §3.2): every triage route; `spec` and
 * `program` start with a `spec` step. Before v0.3 only `direct` and `brief` ("needs v0.3").
 */
export const ACCEPTABLE_ROUTES: readonly Route[] = ['direct', 'brief', 'spec', 'program'];
/**
 * Routes the service sets itself, never triage (v0.3 §3.4): `onboard`, an item made by the
 * `onboard` action, whose brief is the service's fixed-template estimate.
 */
export const SERVICE_ROUTES = ['onboard'] as const;
export type ServiceRoute = (typeof SERVICE_ROUTES)[number];
/** Every route an item (`work_items.route`) or a stored brief body may hold. */
export const ITEM_ROUTES = [...ROUTES, ...SERVICE_ROUTES] as const;
export type ItemRoute = (typeof ITEM_ROUTES)[number];
/**
 * Routes `accept` completes (v0.3 §5 `actions.ts`): the triage routes of `ACCEPTABLE_ROUTES` and
 * `onboard`. `BriefView.acceptable` and the needs-you `brief` row's `acceptable` read this list.
 */
export const ACCEPTABLE_ITEM_ROUTES: readonly ItemRoute[] = [...ACCEPTABLE_ROUTES, ...SERVICE_ROUTES];
/** True when `accept` takes a brief on this route; false for null (no route yet: fail closed). */
export function isAcceptableRoute(route: ItemRoute | null | undefined): boolean {
  return route !== null && route !== undefined && ACCEPTABLE_ITEM_ROUTES.includes(route);
}

/**
 * `run_text` kinds. v0.3: `question` (a parked run's questions, one row, masked JSON),
 * `answer` (the requester's answers, one row, masked JSON; reaches the next `spec` step only
 * through `get_step_input`), `onboard_report` (the masked `OnboardReport`).
 */
export const RUN_TEXT_KINDS = [
  'request',
  'brief',
  'report',
  'review_brief',
  'review_text',
  'question',
  'answer',
  'onboard_report',
  /**
   * v0.5 §5: an agent-raised item's payload, `{title, text, evidence}` as JSON (title and text
   * masked; evidence kept only when the mask leaves it unchanged), stored against the raiser's run.
   */
  'raised',
] as const;
export type RunTextKind = (typeof RUN_TEXT_KINDS)[number];

/**
 * Merge tiers. v0.5 adds none: auto-merge is a report only (`AUTO_MERGE_MODE`, inv-43), so no
 * `auto-merge` tier exists in this list or in the `runs.tier` check.
 */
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
  /** v0.3 §3.2: a Program run's pull request (specs only) always gets full review. */
  'program',
  /** v0.3 §3.4: both onboarding pull requests always get full review; the service merges neither. */
  'onboarding',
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
/** v0.3 §3.1 step 7 (runtime 8): a run parked on `answer` is cancelled `expired` after this. */
export const ANSWER_WAIT_EXPIRY_DAYS = 14;
/** v0.3 §3.1 step 6: a run waiting on the accept of a changed-criteria draft expires with that draft. */
export const ACCEPT_WAIT_EXPIRY_DAYS = DRAFT_BRIEF_EXPIRY_DAYS;
/**
 * v0.4 §3.4 (decision 27, runtime 8): `run_text` rows and brief bodies live this many days. The
 * one value every writer of a text expiry uses (`now + TEXT_TTL_DAYS`); the expiry sweep also
 * deletes any text row created more than this many days before the database's `now()`.
 */
export const TEXT_TTL_DAYS = 30;
/**
 * v0.3 §3.2 (request V3-14): how long a Program run's stored specs (`runs.specs_text_id`) live:
 * every wait that can come between its `spec` step and the merge (a changed-criteria accept, CI,
 * review), plus a day. Children are made from them on the merge; gone, `Programs.spawn` refuses.
 * v0.4 (V4-0): capped at `TEXT_TTL_DAYS` (30, not v0.3's 43), because the expiry sweep's
 * database-clock backstop deletes every text row at 30 days whatever its `expires_at`
 * (invariant 34). A Program run whose waits pass 30 days fails closed at spawn.
 */
export const PROGRAM_SPECS_TEXT_DAYS = Math.min(
  ACCEPT_WAIT_EXPIRY_DAYS + CI_WAIT_EXPIRY_DAYS + REVIEW_WAIT_EXPIRY_DAYS + 1,
  TEXT_TTL_DAYS,
);

/**
 * The takeover marker (v0.2 review M1 kept under OAuth; `takeover` action, `session.takeover`
 * event): how long the `/session` brief read honours a passed takeover check (`factory start`
 * asks for `TAKEOVER_MARKER_TTL_MS`), and the most the store records (`TAKEOVER_MARKER_MAX_MS`).
 * Short: the session's agent reads the brief at its start; a later `factory start` records anew.
 */
export const TAKEOVER_MARKER_TTL_MS = 30 * 60 * 1000;
export const TAKEOVER_MARKER_MAX_MS = 60 * 60 * 1000;
/** Item and run states a takeover is recorded and honoured in (v0.2 §3.6: a failed or cancelled run). */
export const TAKEOVER_STATES = ['failed', 'cancelled'] as const;

/**
 * v0.3 §3.3 *(ours)*: a crashed run is requeued at most this many times (`runs.attempts`, 0 to 3).
 * The sweep that would make a fourth attempt fails the run `interrupted` instead.
 */
export const MAX_ATTEMPTS = 3;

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
/**
 * v0.4 review m3 (plan §13 call 3, made explicit): the run states whose item keeps its brief body
 * past `TEXT_TTL_DAYS`. Not `queued`: a queued run can wait without bound, so its brief is
 * redacted on time and its start check refuses `text-expired`. A `running` run is bounded by its
 * limits and a parked one (`answer`, `accept`) by its 14-day expiry; a run waiting on `ci` or
 * `review` holds its brief until its pull request is merged or closed (accepted: its fix steps
 * read the brief, and the owner ends the wait).
 */
export const BRIEF_HOLDING_RUN_STATES: readonly RunState[] = ['running', 'waiting'];
export const TERMINAL_RUN_STATES: readonly RunState[] = ['done', 'failed', 'cancelled'];

/**
 * Allowed item moves (§12; v0.2 §3.5). `failed → queued` and `cancelled → queued` are `retry`
 * (v0.2: a killed run or a closed pull request can be handed back). The table allows the move;
 * the store and the service also require an accepted brief and an earlier run, so a declined or
 * expired draft (`triaged → cancelled`) stays where it is (`ApiError` rule `no-accepted-brief`).
 * `in_review → running` is a fix step after "changes requested". Only `merged` is final.
 * v0.3: `running → queued` when its run goes back to the queue (answered, re-accepted, or
 * requeued after a crash: §3.1 steps 3 and 6, §3.3). A parked item stays `running`.
 * v0.5 review F1: `failed → cancelled` is `close` or the expiry of an agent item whose triage
 * failed (`isUndecidedItem`); the store refuses it for any other item.
 */
export const ITEM_TRANSITIONS: Readonly<Record<ItemState, readonly ItemState[]>> = {
  created: ['triaged', 'failed', 'cancelled'],
  triaged: ['queued', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['in_review', 'queued', 'failed', 'cancelled'],
  in_review: ['running', 'merged', 'failed', 'cancelled'],
  merged: [],
  failed: ['queued', 'cancelled'],
  cancelled: ['queued'],
};

/**
 * Allowed run moves (§12). `waiting → waiting` changes `wait_kind` (ci → review).
 * `waiting → running` is a fix step. A retry is a new run, never a move out of a terminal state.
 * v0.3: `running → queued` is a crash requeue (§3.3: same run, same branch, `attempts + 1`);
 * `waiting → queued` ends an `answer` or `accept` wait (§3.1 steps 3 and 6). Either way the run
 * takes the one sandbox slot through the ordinary claim, and the daily cap does not count it.
 */
export const RUN_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting', 'queued', 'failed', 'cancelled'],
  waiting: ['waiting', 'running', 'queued', 'done', 'failed', 'cancelled'],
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

// ---- v0.4 (plan-v0.4 §5): observation ----

/** v0.4 §3.5 (decision 27): `run_log` rows older than this, by the database clock, are pruned, sent or not. */
export const LOG_RETENTION_MONTHS = 12;
/** v0.4 §3.2: the digest's "Needs you" rows; the rest is one count (`DigestView.needsYouMore`). */
export const DIGEST_NEEDS_YOU_MAX = 3;

// ---- v0.5 (plan-v0.5 §3.4 to §3.6, §5): gates ----

/** Who created a work item (`work_items.origin`, one-way in the database). Absent on a record: `person`. */
export const ITEM_ORIGINS = ['person', 'agent'] as const;
export type ItemOrigin = (typeof ITEM_ORIGINS)[number];

/** The name of the code-health ratchet's check run (code health §2; v0.5 3.4). An ordinary `require` name. */
export const CODE_HEALTH_STATUS = 'code-health' as const;
/** The status the diff-coverage job posts (v0.5 3.5); built into the auto-merge report, listed or not. */
export const DIFF_COVERAGE_STATUS = 'diff-coverage' as const;

/**
 * Report only (3.6, inv-43): a constant with no config, flag or setter behind it. Nothing in the
 * factory reads it to decide a merge; the merge path stays v0.1's (the owner's approval on the head).
 */
export const AUTO_MERGE_MODE = 'report-only' as const;
export type AutoMergeMode = typeof AUTO_MERGE_MODE;

/**
 * Why a change would not auto-merge (3.6). `autoMergeReport` lists every one that applies, in this
 * order; `would` holds only with none.
 * - `no-auto-merge-tier`: the Policy has no `mergeTiers.autoMerge`.
 * - `not-approve-merge`: the tier is `full-review` (any tier reason).
 * - `app-not-listed`, `path-outside`, `too-many-lines`: the `autoMerge` block's bounds.
 * - `required-status-missing`, `required-status-not-green`: a name in `autoMerge.require`.
 * - `verify-not-pass`: `factory/verify` is anything but `success`, missing included.
 * - `coverage-unknown`, `coverage-red`: `diff-coverage` missing, or not `success` (built in, inv-46).
 * - `dependency-manifest`: a changed file is in `DEPENDENCY_MANIFEST_PATHS`.
 * - `agent-raised`: the item's `origin` is `agent` (inv-38).
 * - `not-a-run`: a session pull request.
 * - `diff-truncated`, `data-unavailable`: missing facts, read as the worst case.
 */
export const AUTO_MERGE_BLOCKERS = [
  'no-auto-merge-tier',
  'not-approve-merge',
  'app-not-listed',
  'path-outside',
  'too-many-lines',
  'required-status-missing',
  'required-status-not-green',
  'verify-not-pass',
  'coverage-unknown',
  'coverage-red',
  'dependency-manifest',
  'agent-raised',
  'not-a-run',
  'diff-truncated',
  'data-unavailable',
] as const;
export type AutoMergeBlocker = (typeof AUTO_MERGE_BLOCKERS)[number];

/** Where `autoMergeReport` ran (3.6): when the tier was chosen, and again at merge. */
export const AUTO_MERGE_REPORT_POINTS = ['tier', 'merge'] as const;
export type AutoMergeReportPoint = (typeof AUTO_MERGE_REPORT_POINTS)[number];

// ---- v0.6 (plan-v0.6 §3.4, §3.6, §5): sandbox and egress ----

/**
 * How a run's harness is contained (`runs.containment`). `candidate-a` (v0.6, the `seat` route):
 * the harness runs in the seat box with no built-in tools, agent commands in the microVM through
 * the four run-token tools. `in-sandbox` (v0.7): the harness runs inside the microVM.
 */
export const CONTAINMENT = ['candidate-a', 'in-sandbox'] as const;
export type Containment = (typeof CONTAINMENT)[number];

/**
 * Isolation levels, strongest first (3.6). Policies combine by min (the strongest ceiling wins);
 * a Runner may not be weaker than its ceiling; a run starts only when what the adapter delivers is
 * at least as strong as the Runner. `poc-vm` is none of them (decision 55): it ranks below all.
 */
export const ISOLATION_ORDER = ['vm', 'gvisor', 'container'] as const;
export type IsolationLevelName = (typeof ISOLATION_ORDER)[number];
/** What an adapter may report it delivers (`runs.isolation_delivered`): `poc-vm` until V6-12. */
export const DELIVERED_ISOLATION = [...ISOLATION_ORDER, 'poc-vm'] as const;
export type DeliveredIsolation = (typeof DELIVERED_ISOLATION)[number];

/**
 * The rank of an isolation value: 0 for `vm` (strongest) up to 2 for `container`. Anything else
 * (`poc-vm`, an unknown value) ranks `ISOLATION_ORDER.length`: weaker than every level, so a
 * comparison with it fails closed.
 */
export function isolationRank(i: string): number {
  const r = (ISOLATION_ORDER as readonly string[]).indexOf(i);
  return r < 0 ? ISOLATION_ORDER.length : r;
}

/**
 * True when `delivered` is at least as strong as `required` (`rank(delivered) ≤ rank(required)`).
 * An unknown `required` is read as `vm` (the strongest), so a typo never weakens a floor.
 */
export function isolationSatisfies(delivered: string, required: string): boolean {
  const need = (ISOLATION_ORDER as readonly string[]).includes(required) ? isolationRank(required) : 0;
  return isolationRank(delivered) <= need;
}

/**
 * Egress levels, narrowest first. Policies combine to the narrowest; `open` needs the gate of 3.6
 * (no private repo, no credential, both facts known).
 */
export const EGRESS_ORDER = ['none', 'package-mirrors', 'open'] as const;

/**
 * Credential injection at the proxy stays off until spike ID-1 passes (decision L4, inv-54). A
 * constant with no config field, environment variable or flag behind it, as v0.5's
 * `AUTO_MERGE_MODE`: v0.7 changes it by a human-merged pull request. While it is `off`,
 * `buildEgressPlan` refuses every inject rule and the service passes `inject: []` and `{}` secrets.
 */
export const INJECTION_MODE = 'off' as const;
export type InjectionMode = typeof INJECTION_MODE;

/**
 * What the reaper removed (`sandbox.reaped { kind }`, runtime 7). `harness`: a step a harness host
 * (the seat box) still held with no running step row (review M2).
 */
export const REAPED_KINDS = ['sandbox', 'proxy', 'harness'] as const;
export type ReapedKind = (typeof REAPED_KINDS)[number];

/** v0.6 §3.5: the reaper's sweep period (it also sweeps once at start). */
export const REAPER_INTERVAL_MS = 2 * 60 * 1000;
