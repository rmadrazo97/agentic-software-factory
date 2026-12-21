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
  /**
   * v0.7 (plan-v0.7 3.3): a run that waited in the budget queue (`runs.budget_queued_at`) for
   * `BUDGET_QUEUE_DAYS` is cancelled into the digest with this reason. A run is never `failed`
   * for budget: a cap refusal mid-run is `limit` (v0.1).
   */
  'budget',
  /**
   * v0.7 (plan-v0.7 3.6 step 3): a queued or waiting run whose row names a route the applied
   * model map no longer selects (from V7-11: `seat`) is cancelled with this reason, never started.
   */
  'route-changed',
  // ---- autonomy AU-3 (fix budget split) ----
  /**
   * AU-3: a change request arrived after the run's review fix budget (`Policy.fixSteps`) was used.
   * The run fails with it (`followUpOnExhausted` off), or is cancelled with it once a follow-up
   * item took the request over (`followUpOnExhausted: true`). Only when `fixSteps` or
   * `followUpOnExhausted` is set: with neither, the shared budget of two fails `checks` (v0.1).
   */
  'review',
  // ---- end AU-3 ----
  // ---- GH-105 (no-change outcomes) ----
  /**
   * GH-105: a build step ended without changing a file, so nothing was published. The step's own
   * reason (masked) is on the run's `run.no_change` row; a step that gave none is flagged there too.
   */
  'no-change',
  /** GH-105: a build step made no change because the brief depends on work not yet on main. */
  'blocked-prerequisite',
  // ---- end GH-105 ----
] as const;
export type RunReason = (typeof RUN_REASONS)[number];

/** GH-105: the outcome codes of a build step that made no change (each also a `RunReason`). */
export const NO_CHANGE_KINDS = ['no-change', 'blocked-prerequisite'] as const satisfies readonly RunReason[];
export type NoChangeKind = (typeof NO_CHANGE_KINDS)[number];

/** GH-144: whether a value (a run reason, say) is a no-change outcome code. The one such check. */
export function isNoChangeKind(value: unknown): value is NoChangeKind {
  return (NO_CHANGE_KINDS as readonly unknown[]).includes(value);
}

/**
 * GH-143 (spec GH-121/3): what stopped a `build` or `fix` step (`StepReport.blocker.kind`): a rule
 * it could not meet the brief within, access it lacked, or something else. The run parks `blocked`.
 */
export const STEP_BLOCKER_KINDS = ['rule-conflict', 'missing-access', 'other'] as const;
export type StepBlockerKind = (typeof STEP_BLOCKER_KINDS)[number];

/** GH-105: the one next action suggested with a no-change outcome. */
export const NO_CHANGE_NEXT = ['retry-later', 'answer', 'close'] as const;
export type NoChangeNext = (typeof NO_CHANGE_NEXT)[number];

/**
 * GH-105: the suggested next action when the step named none: a missing prerequisite is retried
 * once it is on main; a brief the step found already met is closed; no reason at all is retried.
 */
export function defaultNoChangeNext(kind: NoChangeKind, reasonGiven: boolean): NoChangeNext {
  if (kind === 'blocked-prerequisite' || !reasonGiven) return 'retry-later';
  return 'close';
}

/**
 * What a `waiting` run waits for. v0.3 (plan-v0.3 §3.1): `answer`, a `spec` step parked its
 * questions (no sandbox is held; the requester answers with `answer`); `accept`, a `spec` step
 * changed the acceptance criteria and the new draft version needs a CLI accept (§3.8). Both
 * leave the run with `waiting → queued`; the item stays `running` while the run is parked.
 * v0.8 (plan-v0.8 3.5, identity 8; request ahead-v08-people 1): `level`, the run's accountable
 * person no longer holds Build at a step start; it expires after `LEVEL_WAIT_EXPIRY_DAYS`.
 * GH-143 (spec GH-121/3): `blocked`, a `build` or `fix` step reported a blocker (`StepReport.blocker`):
 * nothing was published, the masked reason is the run's `blocker` text row, and the run waits on
 * the owner (kill, or expiry after `BLOCKED_WAIT_EXPIRY_DAYS`); no fix or verify starts. No resume.
 */
export const WAIT_KINDS = ['ci', 'review', 'answer', 'accept', 'level', 'blocked'] as const;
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
 * through `get_step_input`), `onboard_report` (the masked `OnboardReport`). v0.8 (inv-70,
 * decision 56's end): `request` is gone; an item's words live in the tracker.
 */
export const RUN_TEXT_KINDS = [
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
  /** GH-143: a blocked run's reason (`StepReport.blocker.reason`), masked and capped at 300. */
  'blocker',
] as const;
export type RunTextKind = (typeof RUN_TEXT_KINDS)[number];

/**
 * Merge tiers. v0.5 adds none: auto-merge is a report (`AUTO_MERGE_MODE`, inv-43), so no
 * `auto-merge` tier exists in this list or in the `runs.tier` check. Decision 68's switch adds none
 * either: a `low-risk` merge is of an `approve-merge` run whose report says "would".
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
  // ---- autonomy AU-6 (check-weakening guard) ----
  /**
   * AU-6: the diff weakens a check (a toolchain pin, CI or lint config, a new suppression, a
   * deleted test, a change outside the app root). Always on: it only adds full review.
   */
  'check-weakening',
  // ---- end AU-6 ----
  /**
   * GH-104: verify stopped at its turn or time limit without a review brief; the run is parked
   * for the owner to review by hand (`Run.verifyIncomplete`).
   */
  'verify-incomplete',
  /** v0.3 §3.2: a Program run's pull request (specs only) always gets full review. */
  'program',
  /** v0.3 §3.4: both onboarding pull requests always get full review; the service merges neither. */
  'onboarding',
] as const;
export type TierReason = (typeof TIER_REASONS)[number];

/**
 * GH-104: why a run's verify did not finish (`runs.verify_incomplete`): its turn limit, or its time
 * limit (a stop by the run's call or dollar cap included, which the executor reports as a timeout).
 */
export const VERIFY_INCOMPLETE_CAUSES = ['max-turns', 'time-limit'] as const;
export type VerifyIncompleteCause = (typeof VERIFY_INCOMPLETE_CAUSES)[number];

/**
 * v0.8 (plan-v0.8 §5): `maintenance`, the lane of `sre`'s runs on the three polled event kinds
 * (3.6, call 3): opened by the service from fixed fields, with a service-built brief nobody accepts.
 */
export const LANES = ['development', 'attended', 'maintenance'] as const;
export type Lane = (typeof LANES)[number];

/**
 * v0.8 (plan-v0.8 §5, call 3; decision 50): the three polled event kinds `sre` starts on. An event
 * item is built from fixed fields only (inv-81). `backlog`, `schedule` and `alert` stay refused.
 */
export const EVENT_KINDS = ['ci-failure', 'dependency-update', 'security-update'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** v0.8 (request ahead-v08-onboard 2): The triggers onboarding may ever propose in `Policy.apps.<name>.triggers` (`session` is always allowed). */
export const ONBOARD_TRIGGERS = ['request', ...EVENT_KINDS] as const;
export type OnboardTrigger = (typeof ONBOARD_TRIGGERS)[number];

/**
 * Level 3's triggers onboarding §4 lists that v0.8 still refuses (plan-v0.8 §2 call 3): they need
 * webhooks and a clock. The subset table refuses them in `apps.*.triggers`; onboarding never
 * proposes them and `triggerAllowed` refuses them even when a Policy lists one. v0.8 agentic defence
 * (plan-v0.8-security §4): `alert` leaves the list (TRG's alert half is in v0.8); `schedule` stays.
 */
export const REFUSED_APP_TRIGGERS = ['backlog', 'schedule'] as const;

/**
 * The triggers `Policy.apps.<name>.triggers` validates (the subset table). v0.8 agentic defence:
 * `alert` starts work only while a `DeployConfig.hooks` source names the app (inv-X-1, X-3). v1.x
 * TRG (V1x design D4): `schedule` validates too but stays in `REFUSED_APP_TRIGGERS`, the run-time
 * gate's list, until the clock is wired. `backlog` stays refused everywhere.
 */
export const APP_TRIGGERS = [...ONBOARD_TRIGGERS, 'schedule', 'alert'] as const;
export type AppTrigger = (typeof APP_TRIGGERS)[number];

/**
 * How a run came to exist. v0.8: the three event kinds (an `sre` run, no accept) and `replay`
 * (`replay --runner`: no work item, no publish, no `raise`; inv-80). v1.x (V1x design D3, D4):
 * TRG's `schedule` (a scan lane on its clock: no item, no brief) and `alert` (a scan lane on a
 * signed delivery: no item, brief, branch or pull request; TRG-4), then ASK's `ask` (one run per
 * ask, writes nothing). Each is written only while its module is on.
 */
export const RUN_TRIGGERS = ['request', 'retry', ...EVENT_KINDS, 'replay', 'schedule', 'alert', 'ask'] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

/**
 * The model routes. `seat` (v0.1, decision 47's exception) until V7-11 removes it (plan-v0.7 3.6);
 * v0.7 adds the two key routes. A run's route is fixed at its start (inv-67).
 */
export const MODEL_ROUTES = ['seat', 'anthropic-api', 'openrouter'] as const;
export type ModelRouteName = (typeof MODEL_ROUTES)[number];

/** v0.7: the routes that run on a per-token key held only at the run's proxy (plan-v0.7 3.1). */
export const KEY_ROUTES = ['anthropic-api', 'openrouter'] as const;
export type KeyRouteName = (typeof KEY_ROUTES)[number];

export function isKeyRoute(r: string): r is KeyRouteName {
  return (KEY_ROUTES as readonly string[]).includes(r);
}

/** v0.7 (plan-v0.7 §5 `config.ts`): `models.provider` and `models.plan` of the model map. */
export const MODEL_PROVIDERS = ['anthropic', 'openrouter'] as const;
export type ModelProvider = (typeof MODEL_PROVIDERS)[number];
export const MODEL_PLANS = ['api', 'seat'] as const;
export type ModelPlan = (typeof MODEL_PLANS)[number];

/**
 * The route a model map selects (plan-v0.7 3.1): `anthropic` + `api` → `anthropic-api`;
 * `openrouter` + `api` → `openrouter`; `anthropic` + `seat` → `seat` while `seat` is in
 * `MODEL_ROUTES` (until V7-11). Any other pair, or a route no longer listed, is null: `validate`
 * and service start refuse it (V7-2's `route-seat-removed` keys on this).
 */
export function routeOf(provider: string, plan: string): ModelRouteName | null {
  const r =
    provider === 'anthropic' && plan === 'api'
      ? 'anthropic-api'
      : provider === 'openrouter' && plan === 'api'
        ? 'openrouter'
        : provider === 'anthropic' && plan === 'seat'
          ? 'seat'
          : null;
  return r !== null && (MODEL_ROUTES as readonly string[]).includes(r) ? r : null;
}

/** `runs.spend_note`: what a run's model use costs, by route (§8). Seat use is not metered. */
export const SPEND_NOTES = ['seat, uncounted'] as const;
export type SpendNote = (typeof SPEND_NOTES)[number];

// ---- v0.7 (plan-v0.7 3.2 to 3.4, §5): metering and the month ----

/**
 * How a key route's calls are metered (plan-v0.7 3.2). `count` (default): the proxy reads no body;
 * the call cap (`2 × maxTurns`) is the stop and call rows hold no dollars. `usage` (per provider,
 * after spike T-1, `DeployConfig.meter.usage`): the proxy reads `usage` and the service prices
 * each call once. A `seat` run has none (`runs.meter_mode` null).
 */
export const METER_MODES = ['count', 'usage'] as const;
export type MeterMode = (typeof METER_MODES)[number];

/**
 * A run start's class (plan-v0.7 3.3, ours), derived by the service, never by a run:
 * `person-accepted` (a level-holder accepted the brief, or the triage of a level-holder's own
 * request), `alert` (that trigger), `background` (everything else). From 80% of the month only the
 * first two start. v0.8 agentic defence (plan-v0.8-security §4): `security`, written at every run
 * insert: an `alert` run, an `sre` run on a `critical`, `high` or `MAL-` item, and a run of an
 * accepted private item. It is claimed first and starts past 80% as `alert` did. `startClassOf` no
 * longer returns `alert`, which stays for old rows and is claimed as `security`.
 */
export const START_CLASSES = ['person-accepted', 'alert', 'background', 'security'] as const;
export type StartClass = (typeof START_CLASSES)[number];

/**
 * Why the meter or a key route refused a model call (`model.refused {reason}`). `run-cap`: the
 * run's stored dollars reached `maxBudgetUsd` (usage mode); `call-cap`: its calls reached the call
 * cap (count mode); `open-calls`: `MAX_OPEN_CALLS` are open (429; the harness may wait); `drift`:
 * the answer came from another model or provider, or the request asked for a fallback; `key-form`:
 * the key is not the API-key form. `price-modifier` (request ahead-v07-anthropic §2): a request
 * asks for a billed premium no price row holds (fast mode, a pinned geography); decision 42 keeps
 * every multiplier out of `prices`, so it is refused rather than under-counted. `server-tool` (v0.7
 * review fix S1): a request asks the provider to act or fetch on its side (a server tool, a remote
 * MCP server, a container, a URL or file source) or names a field outside the metered allowlist:
 * such work leaves the egress rules and bills outside the four token counts.
 */
export const MODEL_REFUSALS = [
  'run-cap',
  'call-cap',
  'open-calls',
  'drift',
  'key-form',
  'price-modifier',
  'server-tool',
] as const;
export type ModelRefusal = (typeof MODEL_REFUSALS)[number];

/**
 * v0.7 review fix S9: the names a `model_calls` row may hold, the same patterns as the migration's
 * CHECK constraints (`20261206000000000_key_route.sql`; a store test compares them). The proxy and
 * the ledger map any other answer-supplied name to null, so a hostile or odd name never makes a
 * record write fail (which would leave the call open and the step stuck on `open-calls`).
 */
export const MODEL_CALL_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
export const MODEL_CALL_PROVIDER_RE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,127}$/;

/**
 * v0.7 review fixes S2, C2, C3: why a step was deferred instead of failing its work
 * (`run.deferred {why}`): the month not known yet, the month at 100%, the caps and the provider
 * limit disagreeing, or the provider's answer (spend limit or billing, refused key, no upstream).
 */
export const DEFERRED_WHYS = [
  'month-unknown',
  'budget',
  'preflight',
  'answer-budget',
  'answer-auth',
  'answer-queue',
] as const;
export type DeferredWhy = (typeof DEFERRED_WHYS)[number];

/** `name` when it fits `re`, else null. */
export function storableName(name: unknown, re: RegExp): string | null {
  return typeof name === 'string' && re.test(name) ? name : null;
}

/** At most this many model calls of one step are open at once (plan-v0.7 3.2): the overshoot bound. */
export const MAX_OPEN_CALLS = 4;

/**
 * What a model answer means for the run (plan-v0.7 3.1 "Errors, never retried elsewhere";
 * `KeyRoute.classifyAnswer`). `ok`: 2xx. `budget`: the provider's spend limit or credit refused it;
 * the run queues with reason `budget`. `auth`: the key was refused (401); the run queues. `queue`:
 * 403 or 404 (OpenRouter also 503: no provider meets the pin); the run queues. `retryable`: a rate
 * limit or overload; the harness may retry the same pinned call. `refused`: any other 4xx. The
 * proxy never retries a call elsewhere (security 6).
 */
export const ANSWER_CLASSES = ['ok', 'budget', 'auth', 'queue', 'retryable', 'refused'] as const;
export type AnswerClass = (typeof ANSWER_CLASSES)[number];

/** `budget.notice {kind}` and `budget_notices.kind`: a day over its share, 80% and 100% of the month. */
export const BUDGET_NOTICE_KINDS = ['day', 'p80', 'p100'] as const;
export type BudgetNoticeKind = (typeof BUDGET_NOTICE_KINDS)[number];

/** Budget-queued runs are cancelled (`budget`) into the digest after this many days (plan-v0.7 3.3). */
export const BUDGET_QUEUE_DAYS = 14;

/**
 * V1 plan, item 1: how long a queued run whose start was refused is held before it is tried again
 * (`Store.releaseClaim`'s `holdUntil`). `status` gives the refusal as the reason for the hold and a
 * little longer, while the run is tried again (the service's `REFUSAL_GRACE_MS`).
 */
export const START_REFUSED_HOLD_MS = 30_000;

/** A provider limit and tier check (`DeployConfig.modelAccount.checkedOn`) older than this is a "Needs you" line (3.4, ours). */
export const PROVIDER_CHECK_MAX_DAYS = 35;

/** A credential lease ends at step end or after this long; the service renews it up to the run's timeout (3.1). */
export const CREDENTIAL_LEASE_MS = 60 * 60 * 1000;

/** §8 expiry (runtime 8): an unaccepted draft brief and a run waiting on review, in days. */
export const DRAFT_BRIEF_EXPIRY_DAYS = 14;
export const REVIEW_WAIT_EXPIRY_DAYS = 14;
/** A run waiting on CI (a check stuck `pending`, an unreadable PR) is cancelled `expired` after this. */
export const CI_WAIT_EXPIRY_DAYS = 14;
/** v0.8 (identity 8): a run parked on `level` is cancelled `expired` after this. */
export const LEVEL_WAIT_EXPIRY_DAYS = 14;
/** v0.3 §3.1 step 7 (runtime 8): a run parked on `answer` is cancelled `expired` after this. */
export const ANSWER_WAIT_EXPIRY_DAYS = 14;
/** GH-143: a run parked `blocked` is cancelled `expired` after this (the same span as `answer`). */
export const BLOCKED_WAIT_EXPIRY_DAYS = ANSWER_WAIT_EXPIRY_DAYS;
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
 * failed (`isUndecidedItem`), or the owner's `cancel` of any failed item (no run is active).
 * GH-118: `failed → created` is `retry` of an item whose triage failed (no run, no brief): triage
 * runs again from the stored request text. The store refuses it for an item with a run.
 */
export const ITEM_TRANSITIONS: Readonly<Record<ItemState, readonly ItemState[]>> = {
  created: ['triaged', 'failed', 'cancelled'],
  triaged: ['queued', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['in_review', 'queued', 'failed', 'cancelled'],
  in_review: ['running', 'merged', 'failed', 'cancelled'],
  merged: [],
  failed: ['queued', 'cancelled', 'created'],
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
 * The auto-merge switch (decision 68; v0.5 3.6 made it a report only). `mergeTiers.autoMerge.mode`
 * in the factory's own Policy, which only a person's merged pull request changes (the control
 * repo's protected branch; the service never merges a change to `.factory/**`):
 * - `report-only` (the default, and every value that cannot be read): "would auto-merge" is
 *   reported and nothing merges without the owner's approval on the head (inv-43 as v0.5 built it).
 * - `low-risk`: the service also merges a run whose change is in the lowest-risk tier (its report
 *   says "would" at the tier and again, from facts read again, right before the merge), and only
 *   when every check and blocker passes. Every other tier stays report-only.
 * Packs cannot turn it on: under the floor rule a pack policy's `mode` only narrows the base's.
 */
// autonomy AU-5: `agent-reviewed` (least permissive first, so it sits between): every `low-risk`
// condition, and also the review agent's approval of the head, no check-weakening flag, and an item
// accepted by the owner or a standing rule (`gates/auto-merge.ts`).
export const AUTO_MERGE_MODES = ['report-only', 'agent-reviewed', 'low-risk'] as const;
export type AutoMergeMode = (typeof AUTO_MERGE_MODES)[number];
/** The default: the switch is off (decision 68). */
export const AUTO_MERGE_MODE = 'report-only' as const satisfies AutoMergeMode;

/**
 * Decision 75: per-repo opt-out of required reviews, `Policy.apps.<name>.reviews` in the factory's
 * own Policy (a person's merged pull request; a pack policy cannot set `optional`: the subset
 * refuses it and the combine floor drops it). Least permissive first.
 * - `required` (the default, and every value that cannot be read): the §11 check wants one
 *   approval and a code owner's review on the default branch; the auto-merge switch never merges
 *   on the repo (`merge.auto` refused `reviews-required`, expected, not an error). Decision 49.
 * - `optional`: the §11 check accepts a default branch with no required review, and still wants a
 *   pull request, required status checks, no force-push, no deletion, no App bypass and
 *   `CODEOWNERS`; with the switch on, low-risk auto-merge may merge here with no person's click.
 */
export const APP_REVIEWS = ['required', 'optional'] as const;
export type AppReviews = (typeof APP_REVIEWS)[number];
/** The default: reviews required (decision 75). */
export const APP_REVIEWS_DEFAULT = 'required' as const satisfies AppReviews;

/**
 * Why the service did not merge a `low-risk` candidate (decision 68), in this order, each once,
 * on `merge.auto`. Read again right before the merge; any fact that cannot be read refuses.
 * - `report-blocked`: the auto-merge report, judged again on fresh facts, has a blocker (listed
 *   beside it: `no-owner`, `non-member`, `below-ship`, ...).
 * - `not-lowest-tier`: the run's recorded tier, or its report at the tier, was not "would".
 * - `checks-not-green`: the repo's CI on the head SHA is not all finished and green.
 * - `code-health-not-green`: the `code-health` check is missing or not `success` (built in).
 * - `protected-path`: the change touches the factory's own files (`.factory/**`, `.github/**`,
 *   `CODEOWNERS`): only a person merges those, so the switch cannot turn itself on.
 * - `reviews-required`: the branch's rules want more approvals on the head (or a code owner's)
 *   than it holds, or a change was requested. Decision 75: also, alone, on every repo not marked
 *   `apps.<name>.reviews: optional` (expected there: such a repo stays report-only).
 * - `branch-rules`: the rules cannot be read, or the App could bypass them; on a repo marked
 *   `optional`, also a default branch without a pull request, required status checks, or the
 *   force-push and deletion blocks (§11 for such a repo).
 * - `head-moved`: the head changed after the checks were read.
 * - `killed`: the factory is paused or killed, or the app is killed (or that cannot be read).
 * - `not-mergeable`: the forge says it cannot merge (or refused the merge).
 * - `data-unavailable`: a fact the decision needs could not be read.
 */
export const AUTO_MERGE_REFUSALS = [
  'report-blocked',
  'not-lowest-tier',
  'checks-not-green',
  'code-health-not-green',
  'protected-path',
  'reviews-required',
  'branch-rules',
  'head-moved',
  'killed',
  'not-mergeable',
  'data-unavailable',
  // ---- autonomy AU-5, AU-6 (mode `agent-reviewed`) ----
  /** AU-5: the review agent did not approve the head (no review, a request for changes, an error). */
  'agent-review-missing',
  /** AU-6: the diff weakens a check (`checkWeakeningHits`); only a person merges it. */
  'check-weakening',
  /** AU-5: the item's brief was not accepted by the owner or a standing accept rule. */
  'not-accepted',
  // ---- end AU-5, AU-6 ----
  // ---- AU-16 ----
  /**
   * AU-16: the change's effective risk is above `autoMergeMaxRisk` (or unknown), and no authorized
   * person's `/approve` covers the head (`service/src/autopilot/merge-gate.ts`).
   */
  'risk',
  // ---- end AU-16 ----
  /**
   * GitHub sign-in, plan item 10 (decision github-signin §5.5, kept from PRD §5.3): a fix round was
   * started by a request for changes from a person who is not an admin of the app's repository;
   * auto-merge ends for that item and a person's approval merges it. Never written while
   * `access.fromGitHub` is off.
   */
  'fix-by-non-admin',
] as const;
export type AutoMergeRefusal = (typeof AUTO_MERGE_REFUSALS)[number];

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
  /**
   * v0.8 (plan-v0.8 3.2, inv-71): the item was not created by a level-holder (a polled item whose
   * author is not a member, a bot, unknown or unreadable). One-way: set for good on the item.
   */
  'non-member',
  /**
   * v0.8 (plan-v0.8 3.4, inv-75): nobody named for `.factory/**` in `CODEOWNERS` merged a pull
   * request or accepted a brief for `OWNER_ACTIVE_WEEKS`, or the file names nobody.
   */
  'no-owner',
  /**
   * v0.8 *(ours; request ahead-v08-people 1)*: the run's accountable person holds Build, so the
   * change stops at a pull request for someone with Ship (F-005).
   */
  'below-ship',
  /**
   * v0.8 agentic defence (plan-v0.8-security §4, review A6, decision 76): the run's sandbox excepted
   * one version from the package managers' release age (`runs.cooldown_version` is set). Whenever it
   * is written.
   */
  'cooldown-exception',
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

// ---- v1.x MAP (V1x contracts design §4; request ahead-v1x-map §6): cross-app items ----

/** Expand, migrate, contract (onboarding §6): the provider adds, consumers move, the provider removes. */
export const CROSS_APP_PHASES = ['expand', 'migrate', 'contract'] as const;
export type CrossAppPhase = (typeof CROSS_APP_PHASES)[number];

/**
 * One leg = one repo and one phase = one run, one branch and one pull request *(ours)*. `planned` →
 * `running` (its run is live, no pull request yet) → `open` → `merged` | `closed` (closed
 * unmerged). `refused`: its run ended before a pull request existed. `merged` is final.
 */
export const LEG_STATES = ['planned', 'running', 'open', 'merged', 'closed', 'refused'] as const;
export type LegState = (typeof LEG_STATES)[number];

/** Why a cross-app item is flagged on the needs-you list. Codes, never text. */
export const CROSS_APP_FLAGS = ['stalled', 'leg-refused', 'complete-me'] as const;
export type CrossAppFlag = (typeof CROSS_APP_FLAGS)[number];

/** *(ours)* Legs per cross-app item: two phases on a provider plus four consumers. */
export const MAX_CROSS_APP_LEGS = 6;
