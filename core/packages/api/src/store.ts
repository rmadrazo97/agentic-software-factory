// The store port (C3). Service-internal: implemented by @asf/store (WP-1), used by the service
// modules through `ServiceContext.store` (WP-10..14). Doors never use it. It lives in `api`
// only because `store` depends on `api` alone and must be able to `implements Store`.
//
// Invariants every implementation holds:
// - Every state change (item or run) and its `run_log` row commit in one transaction (runtime 8).
//   Methods that move state take the actor and write the log row themselves.
// - A move not allowed by ITEM_TRANSITIONS / RUN_TRANSITIONS, or from a state other than the
//   caller's expected `from`, throws `StoreConflictError` and changes nothing.
// - `run_log` is append-only: the service role has INSERT and SELECT only. v0.4 (§3.5): DELETE of
//   rows older than `LOG_RETENTION_MONTHS` by the database clock, through `pruneLog` only; UPDATE
//   and TRUNCATE stay refused for every role.
// - v0.4 (§3.1 step 2): every `run_log` insert first takes `pg_advisory_xact_lock_shared` on
//   `EXPORT_LOCK`, so `exportBatch` never hands out a bound below a row still to commit.
// - Every `data` is validated with `parseLogEntry` before insert.
// - No method takes or returns a secret (tokens are hashed by the caller).

import type { Actor, LogEntryInput, LogEventName, RunFailCheck, RunLogEntry } from './events.js';
import type { FactoryFormat } from './host.js';
import type { Repo } from './ids.js';
import type { LaunchStore } from './launch-store.js';
import type {
  AdmitRaiseInput,
  AdmitRaiseResult,
  CloseError,
  CloseReason,
  EvidenceState,
  PendingEvidence,
  PersonCloseReason,
  RaisedItemView,
} from './raise.js';
import type {
  AppCheck,
  AppStepReportText,
  AppStepStats,
  Brief,
  BudgetQueuedRun,
  CredentialLease,
  CrossAppLeg,
  FactoryState,
  ModelCall,
  MonthSpend,
  NewModelCall,
  NewRun,
  Run,
  RunMeter,
  RunStep,
  StepEnd,
  StepReportText,
  TakeoverMarker,
  WorkItem,
} from './records.js';
// AU-16
import type { RiskLevel, SensitiveClass } from './risk.js';
import type { AdvisoryEcosystem } from './sre.js';
import type {
  AutoMergeBlocker,
  AutoMergeReportPoint,
  BudgetNoticeKind,
  Containment,
  CrossAppPhase,
  ItemState,
  Lane,
  LegState,
  MeterMode,
  ModelRouteName,
  RunReason,
  RunStartFrom,
  RunState,
  RunTextKind,
  RunTrigger,
  StartClass,
  StepBlockerKind,
  Tier,
  VerifyIncompleteCause,
  WaitKind,
} from './states.js';
import type { BriefBody, BriefUndo, ClassifiedDraft, DraftBrief, RunStepKind } from './steps.js';
import type { AlertFieldValue } from './triggers.js';
import type { IsoWeek } from './week.js';

// ---- v0.8 agentic defence (plan-v0.8-security §4; ported from v1.x TRG): the trigger store port ----

/**
 * The fields of an `alert` run fixed at insert: a `NewRun` without item, brief, branch, trigger or
 * class (the store writes trigger `alert` and class `security`; TRG-4).
 */
export type AlertRunFields = Omit<NewRun, 'workItemId' | 'briefId' | 'trigger' | 'branch' | 'startClass'>;

/**
 * TRG's rows (migration `…_trg.sql`): `hook_deliveries`, `alert_events`. A port of its own, not part
 * of `StoreQueries`: `@asf/store`'s `triggers.ts` implements it (VS-1; a fail-closed stub until
 * then), and its tables stay empty while no hook source exists (inv-X-1).
 */
export interface TriggerStore {
  /**
   * The replay ledger (`DeliveryLedger.claim`): records every key for `source` unless any is
   * present and unexpired. `seen`: nothing recorded; `new`: all recorded; `full`: refused (fail closed).
   */
  claimHookDelivery(i: { source: string; keys: readonly string[]; expiresAt: Date }): Promise<'new' | 'seen' | 'full'>;
  /** Deletes ledger rows past `expiresAt`; returns how many. */
  purgeHookDeliveries(now: Date): Promise<number>;
  /**
   * The alert caps' counts (`HookAlertCaps`), read in the insert's transaction by `insertAlertRun`
   * and here for the digest's `capped` line: alert runs of `(source, rule)` in the sliding hour,
   * of `source` in the sliding hour, and of `source` in the UTC day of `now`.
   */
  alertCounts(i: { source: string; rule: string; now: Date }): Promise<{ ruleHour: number; hour: number; day: number }>;
  /**
   * In one transaction: the caps re-checked (`capped`: nothing written), the `alert_events` row and
   * its `alert` run (no item, brief, branch or pull request; TRG-4; class `security`), and
   * `alert_events.run_id` set (C9: a run can cite only its own alert). `seen`: the
   * `(source, delivery_id)` pair exists already; nothing written.
   */
  insertAlertRun(e: {
    source: string;
    deliveryId: string;
    app: string;
    rule: string;
    fields: Readonly<Record<string, AlertFieldValue>>;
    caps: { perRuleHour: number; perHour: number; perDay: number };
    run: AlertRunFields;
    actor: Actor;
  }): Promise<{ runId: string } | 'seen' | 'capped'>;
  /** The alert an `alert` run was started by; null for any other run. SEC's evidence check reads it. */
  alertOfRun(
    runId: string,
  ): Promise<{ deliveryId: string; source: string; fields: Readonly<Record<string, AlertFieldValue>> } | null>;
  /**
   * Security review 3 (defence-fix §1): forgets the ledger keys of a delivery that did not wake
   * (capped, rejected, ignored, failed). Optional on the port: without it nothing is given back.
   */
  releaseHookDelivery?(i: { source: string; keys: readonly string[] }): Promise<void>;
  /**
   * VS-6: ends a `running` `alert` run `done` once its one `scan` step ended (an alert run has no
   * pull request to wait for, so it never passes `waiting`), with its `run.transition` row. False:
   * not a running alert run (nothing written). v1.x TRG: a `schedule` run's one `scan` step ends
   * the same way.
   */
  endAlertRun?(runId: string): Promise<boolean>;
  /**
   * v1.x TRG (the clock half, D4): when a lane's schedule last fired for an app; null: never. Optional
   * on the port: implemented with the clock (no clock tick runs while `DeployConfig.schedules` is
   * absent, inv-X-1).
   */
  scheduleFired?(app: string, lane: string): Promise<Date | null>;
  markScheduleFired?(app: string, lane: string, at: Date): Promise<void>;
  /**
   * v1.x TRG (wave 1 wiring): one firing of a lane's schedule for an app, in one transaction under
   * the lane's lock: `last_fired_at` moves to `due`, and a `schedule` run is queued with no item, brief, branch or pull
   * request, class `background` (TRG-3: it waits from 80% of the month), and `run.created` is
   * logged. `run` null is the first sight of the schedule: the row is written only when there is
   * none yet, and nothing fires (switching a schedule on starts no burst). `seen`: the row already
   * holds `due` or later (another tick fired it), or (`run` null) a row exists; `live`: a `schedule`
   * run of this app and lane is still queued or running (one at a time: the clock's cap); both
   * write nothing.
   */
  fireSchedule?(e: {
    app: string;
    lane: string;
    due: Date;
    run: AlertRunFields | null;
    actor: Actor;
  }): Promise<{ runId: string | null } | 'seen' | 'live'>;
  /** v1.x TRG: the app and lane whose schedule queued `runId` (`schedules.run_id`); null for any other run. */
  scheduleOfRun?(runId: string): Promise<{ app: string; lane: string } | null>;
}

// ---- v1.x ASK (wave 1 wiring): the `ask` run and its log (`ask_log`, migration `…_ask.sql`) ----

/**
 * The `ask` store port (D3), apart from `StoreQueries`; `@asf/store`'s `ask.ts` implements it. The
 * log half has `@asf/ask`'s `AskLogStore` shape (the cap counted and the row inserted in one locked
 * transaction, ASK-4; masked text only, ASK-3; 30-day expiry). Empty until somebody asks.
 */
export interface AskStore {
  /**
   * D3: an ask's `runs` row, recorded before its log row: trigger `ask`, no item, brief, branch or
   * pull request, `running` and claimed by `workerId` (the ask is answered in the caller's request;
   * no worker claims it), class `background` (the first to stop when the month's budget runs low).
   */
  openAskRun(i: { run: AlertRunFields; workerId: string }): Promise<{ runId: string }>;
  /** Ends a running `ask` run `done`, or `failed` with a reason code, with its transition row. */
  endAskRun(
    runId: string,
    end: { state: 'done' } | { state: 'failed'; reason: 'preflight' | 'harness' },
  ): Promise<void>;
  countSince(personId: string, since: Date): Promise<number>;
  admit(i: {
    runId: string;
    personId: string;
    maskedQuestion: string;
    at: Date;
    perDay: number;
  }): Promise<{ admitted: { id: string } } | { refused: 'cap-per-day' }>;
  cited(id: string, paths: readonly string[]): Promise<void>;
  expire(now: Date): Promise<number>;
}

// ---- v0.8 agentic defence (plan-v0.8-security §4): the dependency watch's store port ----

/** One `depwatch_runs` row: the watch's daily run for one app. Counts and fixed-table paths only. */
export interface DepWatchRun {
  app: string;
  ranAt: Date;
  /** Packages queried. */
  packages: number;
  /** The run failed as a whole (the advisory source or the lockfile read). */
  failed: boolean;
  /** Lockfile paths (from the fixed name table, never a repo's own path) the watch could not cover. */
  notWatched: string[];
  /** Packages not checked because the advisory source was unavailable. */
  notChecked: number;
}

/** A `security-update` item the watch opened (`work_items.dep_key` set). */
export interface DepItem {
  workItemId: string;
  key: string;
  app: string;
  depKey: string;
  private: boolean;
  firstSeenAt: Date;
  /** The advisory's publish time, as the source gave it; null when it gave none. */
  publishedAt: Date | null;
  occurrences: number;
}

/**
 * The watch's rows (migration `…_defence.sql`): `depwatch_runs` and the `dep_*` columns of
 * `work_items`. A port of its own, not part of `StoreQueries`: `@asf/store`'s `depwatch.ts`
 * implements it (VS-4; a fail-closed stub until then). Empty while the watch is off (inv-X-1).
 */
export interface DepWatchStore {
  /** Writes one `depwatch_runs` row and `depwatch.ran` (counts only) in one transaction. */
  recordDepWatchRun(r: DepWatchRun): Promise<void>;
  /** The rows with `from <= ranAt < to`, oldest first (the digest). */
  depWatchRuns(i: { from: Date; to: Date }): Promise<DepWatchRun[]>;
  /** The open item (any state but merged and cancelled) of `(app, depKey)`, or null. */
  openDepItem(app: string, depKey: string): Promise<DepItem | null>;
  /** VS-6: the watch item with this ID (open or not), or null: its key and first sighting. */
  depItemOf?(workItemId: string): Promise<DepItem | null>;
  /**
   * The latest item of `(app, depKey)` a person closed with a reason (request VS-4 §4): its reason
   * and time, or null. The watch skips a finding whose item is blocked for `KEY_BLOCK_DAYS[reason]`.
   */
  closedDepItem(app: string, depKey: string): Promise<{ closeReason: CloseReason; closedAt: Date } | null>;
  /**
   * Sets the `dep_*` columns of an event item the watch just recorded (`putItemRef`), once:
   * `dep_key` is one-way and unique per app over open items (`StoreConflictError` 'state' on a
   * second open item). `private` only goes false → true (a `MAL-` record).
   */
  markDepItem(i: {
    workItemId: string;
    depKey: string;
    ecosystem: AdvisoryEcosystem;
    firstSeenAt: Date;
    publishedAt: Date | null;
    private: boolean;
    actor: Actor;
  }): Promise<DepItem>;
  /** A later sighting (the next day's run, a forge alias): one more occurrence; nothing else changes. */
  addDepOccurrence(i: { workItemId: string; at: Date; actor: Actor }): Promise<DepItem>;
  /** The app's runs started from watch items in the UTC day of `day` (the per-app cap, decision 78). */
  depFixRunsOn(app: string, day: Date): Promise<number>;
  /**
   * Security review 2 (defence-fix §1): a `MAL-` record on an open security item: `private` and the
   * flagged version (`dep_denied`), one transaction. Optional on the port: a store without it makes
   * the run guard fail closed.
   */
  markDepMalicious?(i: { workItemId: string; package: string; version: string; actor: Actor }): Promise<DepItem>;
  /** The app's open private watch items with each flagged version (nulls: none recorded). By app, no window. */
  openMaliciousDeps?(app: string): Promise<
    {
      workItemId: string;
      depKey: string;
      ecosystem: AdvisoryEcosystem | null;
      package: string | null;
      version: string | null;
    }[]
  >;
}

// ---- v1.x MAP (request ahead-v1x-map §8): cross-app legs ----

/**
 * MAP's rows (migration `…_map.sql`): `cross_app_legs`. A port of its own, empty until a brief with
 * `crossApp` is accepted (inv-X-1). `insertLegs` writes `crossapp.planned` and `moveLeg` writes
 * `crossapp.leg` in the same transaction; a merged leg is final (the table's trigger refuses).
 */
export interface CrossAppLegStore {
  insertLegs(
    itemId: string,
    legs: readonly { seq: number; phase: CrossAppPhase; apps: readonly string[]; repo: Repo }[],
    actor: Actor,
  ): Promise<void>;
  moveLeg(
    itemId: string,
    seq: number,
    to: { state: LegState; runId?: string; prNumber?: number },
    actor: Actor,
  ): Promise<CrossAppLeg>;
  legs(itemId: string): Promise<CrossAppLeg[]>;
}

// ---- v0.4 (plan-v0.4 §3.1, §3.4, §3.5, §5): export, retention, digest ----

/**
 * The export bound's advisory lock (3.1 step 2, commit order), as `(int, int)` like the
 * sandbox-slot (`'ASF\0'`) and onboarding (`'ASF\1'`) namespaces: `'ASF\2'`, key 1. Every log
 * insert takes it shared for its transaction; `exportBatch` tries it exclusively to read
 * `max(id)` and skips the tick when a writer holds it. The same bound applies when export is off.
 */
export const EXPORT_LOCK = { namespace: 0x41534602, key: 1 } as const;
/** v0.7: `model_calls` rows `modelCallsOf` returns for one step at most (the rest are not exported). */
export const MODEL_CALLS_OF_MAX = 5000;
/** Rows one export tick reads at most (3.1 step 2). */
export const EXPORT_BATCH_MAX = 500;

/**
 * v0.4 review M1: the refusal events the digest counts in SQL (`digestRefusals`), never as rows.
 * `door.auth` counts as the check `door-auth`, by its `count`.
 */
export const DIGEST_REFUSAL_EVENTS = [
  'request.refused',
  'brief.refused',
  'run.start_refused',
  'publish.refused',
  'handover.refused',
  'pack.refused',
  'door.auth',
] as const satisfies readonly LogEventName[];

/** A run's fixed columns, joined to each exported row of the run (3.1 step 2). */
export interface ExportRunColumns {
  runId: string;
  workItemKey: string;
  app: string;
  agent: string;
  lane: Lane;
  trigger: RunTrigger;
  harnessType: string;
  /** `runs.route`: with `models.provider` it gives `provider_plan` (`anthropic/seat`). */
  route: ModelRouteName;
  modelId: string;
  appCommit: string;
  factoryCommit: string;
  /**
   * The requester's forge ID (`work_items.requester_id`). Never exported: the mapper sends the
   * owner's opaque ID (`opaqueId`) as `user.id`, and nothing for anyone else (3.1 step 6).
   */
  requesterForgeId: number;
  /**
   * v0.7: `runs.meter_mode` (null on `seat` or before the run's start). In usage mode the step's
   * per-call generations come from `model_calls` (`modelCallsOf`), and the harness-result
   * generation carries no dollars (request V7-9 §2: no double count).
   */
  meterMode?: MeterMode | null;
}

/** The `run_steps` row of a `step.ended` row (the step span and its `generation`, 3.1 step 4). */
export interface ExportStepColumns {
  stepId: string;
  kind: RunStepKind;
  startedAt: Date;
  /** Null only if the step row was never ended (the log row says it was: treat as `startedAt`). */
  endedAt: Date | null;
  /** `build`, `fix` or `undo` with a commit: `commitsExported` 1, else 0. */
  commitSha: string | null;
}

/** One run-log row as the export tick reads it, with what the mapper joins to it. */
export interface ExportRow {
  entry: RunLogEntry;
  /** The row's item key (`session.id` for run-less rows); null when the row names no item. */
  workItemKey: string | null;
  /** The row's run's fixed columns; null for a run-less row. */
  run: ExportRunColumns | null;
  /** Set for a `step.ended` row (its step), null otherwise. */
  step: ExportStepColumns | null;
}

/**
 * `exportBatch`'s answer. `busy`: a log writer held `EXPORT_LOCK`, so no bound could be read; the
 * tick does nothing. `batch`: the rows with `cursor < id <= upTo`, ascending, at most `limit`;
 * `upTo` is where the cursor may move once they are handled (the last row's ID when the batch is
 * full, else the bound `max(id)` read under the lock, so an empty batch lets the cursor follow
 * the log).
 */
export type ExportBatch = { kind: 'busy' } | { kind: 'batch'; cursor: number; upTo: number; rows: ExportRow[] };

/**
 * Thrown when an expected state, version or lock does not hold. Nothing was written.
 * v0.3: `attempts`, a requeue past `MAX_ATTEMPTS`; `incomplete`, answers that do not take every
 * open question exactly once.
 */
export class StoreConflictError extends Error {
  override readonly name = 'StoreConflictError';
  constructor(
    readonly code: 'state' | 'version' | 'sha' | 'unique' | 'not-found' | 'attempts' | 'incomplete',
    message: string,
  ) {
    super(message);
  }
}

export interface ItemMove {
  /** Expected current state(s). */
  from: ItemState | readonly ItemState[];
  to: ItemState;
  reason?: RunReason | null;
  actor: Actor;
}

export interface RunMove {
  from: RunState | readonly RunState[];
  to: RunState;
  /** Required when `to` is `waiting`; cleared otherwise. */
  waitKind?: WaitKind | null;
  /** Required when `to` is `failed` or `cancelled`. */
  reason?: RunReason | null;
  /**
   * `runs.expires_at` after the move, written in the same transaction. Required when `to` is
   * `waiting` (§8: the review wait expires after `REVIEW_WAIT_EXPIRY_DAYS`, the CI wait after
   * `CI_WAIT_EXPIRY_DAYS`, so no wait holds a lane slot forever); optional otherwise. Omitted or
   * null clears it, so a claim lease never reads as a wait deadline.
   */
  expiresAt?: Date | null;
  /**
   * Refuse the move (StoreConflictError 'state', nothing written) when the factory is paused.
   * The flag is read under a share lock on `factory_state`, so a concurrent `setPaused` commits
   * either before the move (refused) or after it (the run is already live when pause looks).
   */
  unlessPaused?: boolean;
  actor: Actor;
  /**
   * Also move the run's item, in the same transaction (e.g. run `failed` → item `failed`).
   * The item's own `item.transition` row is written too.
   */
  item?: { from: ItemState | readonly ItemState[]; to: ItemState };
  /**
   * Issue #12: the service check that failed the run, written as the `run.transition` row's
   * `check`. Only with `to: 'failed'` (`StoreConflictError` 'state' otherwise).
   */
  check?: RunFailCheck;
}

/**
 * v0.2 §3.5: where a new run starts, recorded on its `run.created` row. `startFrom` defaults to
 * `base` and `sessionPr` to null (v0.1 behaviour); `session-head` requires `sessionPr`, and the run's
 * `appCommit` is then that pull request's head. The store refuses `session-head` without a pull
 * request number and `base` with one (`StoreInputError`).
 */
export interface RunStart {
  startFrom?: RunStartFrom;
  sessionPr?: number | null;
}

/**
 * Non-state run fields the service fills in as the run goes. v0.3: `controlPrNumber` (requests
 * V3-12, V3-14: the onboarding run's control-repo pull request) and `specsTextId` (request V3-14:
 * a Program run's stored specs).
 */
export type RunPatch = Partial<
  Pick<
    Run,
    | 'harnessVersion'
    | 'appCommit'
    | 'branch'
    | 'headSha'
    | 'prNumber'
    | 'controlPrNumber'
    | 'specsTextId'
    | 'onboardReportTextId'
    | 'turns'
    | 'wallMs'
  >
> & {
  tier?: Tier | null;
  fixSteps?: number;
  /** GH-104: why verify did not finish (`runs.verify_incomplete`); null clears it. */
  verifyIncomplete?: VerifyIncompleteCause | null;
  /** GH-104: the `wallMs` the run's time budget restarted from (`runs.budget_from_ms`); null clears it. */
  budgetFromMs?: number | null;
  /** v0.6 §6: set once, at the run's first sandboxed step (`runs.containment`). */
  containment?: Containment;
};

// ---- v0.6 (plan-v0.6 §5, §6): sandbox and egress ----

/** `StoreQueries.setStepSandbox`'s input: what the step runs in, for the reaper and recovery. */
export interface StepSandbox {
  /** `SandboxHandle.id`. */
  sandboxId: string;
  /** `ProxyHandle.id`; null when the step has no proxy (none in v0.6: every step has one). */
  proxyId: string | null;
  /** `Sandbox.adapter` (e.g. `e2b`). */
  adapter: string;
}

/**
 * One denied destination as the denial reader hands it to `addDenials`: `host` already through
 * `deniedHostLabel` (masked, capped), `count` the new denials since the last read (> 0).
 */
export interface DenialInput {
  host: string;
  port: number;
  internal: boolean;
  count: number;
}

/** A `running` step and the sandbox and proxy it holds (the reaper's "owned" set). */
export interface LiveStep {
  stepId: string;
  runId: string | null;
  workItemId: string;
  sandboxId: string | null;
  proxyId: string | null;
  adapter: string | null;
  startedAt: Date;
}

/** The digest's denied-egress counts over a window (`DigestView.deniedEgress`). */
export interface DeniedDigest {
  total: number;
  internal: number;
  runs: number;
}

// ---- v0.5 (plan-v0.5 §3.1 to §3.3, §5, §6): raise ----

/**
 * The raise part of the store port (V5-1 implements it over Postgres; `@asf/raise/testing` holds an
 * in-memory reference, and `@asf/raise/contract`'s `raiseStoreContract` checks both). It replaces
 * plan §5's `admitRaise, addOccurrence, raiseCounts, ..., raisedDigestRows` (request
 * ahead-v05-raise §3): a count read by one call and an insert by another is the race the review
 * found, so there is none. Invariants every implementation holds:
 *
 * 1. **One lock, one transaction.** `admitRaise` takes `RAISE_LOCK` (`pg_advisory_xact_lock`)
 *    first, reads the whole `RaiseSnapshot` in that transaction, calls `decide` exactly once,
 *    applies the decision and its log rows, and commits. No count is read outside it, so
 *    concurrent raises at a cap admit exactly the remainder (inv-39). Snapshot reads: `runAdmitted`
 *    = an item with `raised_run_id = run` or a `raise_occurrences` row with `run_id = run`;
 *    `refusalsLogged` = the run's `raise.refused` rows; `matches` = items with the same `(app,
 *    private, dedupe_key)`, any state, plus those of the other `private` a person closed with a
 *    reason (review F7: a block on either flag refuses both); `admittedToday` = agent items with `raised_by = agent`, the
 *    same `private`, `created_at` in the UTC day of `now`; `undecided` = agent items that are
 *    undecided (`isUndecidedItem`: `UNDECIDED_ITEM_STATES`, or `failed` with no requester, review
 *    F1) with the same `private`.
 * 2. **Backstops.** `UNIQUE (raised_run_id)`, `raise_occurrences UNIQUE (run_id)`, the triggers
 *    that keep a run from both making an item and adding an occurrence, and the partial unique
 *    index on open `(app, private, dedupe_key)` hold even if a caller skips the lock; a violation
 *    is a refusal (`one-per-run`) or a retry, never a second item.
 * 3. **Bounded log.** A refusal writes `raise.refused {check}` only when `decision.log` is true
 *    (first time for that run and code); a cap refusal also writes `raise.cap_hit {cap}`. An
 *    admitted raise writes `raise.admitted {evidence, private, occurrence}` (`run_id` the raiser's
 *    run). A new item writes no `item.created` (that event names a person). Codes and counts only.
 * 4. **Evidence is set once.** `setEvidence` writes only where `evidence IS NULL` (else
 *    `StoreConflictError('state')`) and writes `evidence.checked {kind, result}`. Only the check calls it.
 * 5. **One-way flags.** `origin` never changes; `private` never goes true to false; the requester,
 *    once set (at accept), never changes (database trigger).
 * 6. **Text stays inside.** Title, text and evidence are stored as one `run_text` row of kind
 *    `raised` (`{title, text, evidence}` JSON, masked) against the raiser's run. No method here
 *    returns them except `pendingEvidence` (the evidence, to the check) and `raisedTriageText`
 *    (`raisedRequestText` of the title and text, to the item's triage step). v0.8 (inv-70): no
 *    `request` text row is written; the `raised` row is the item's only text and expires as before.
 * 7. **State moves log as usual.** `closeRaised` and `expireRaised` move the item to `cancelled` with
 *    its `item.transition` row and a `raise.closed {reason}` row in the same transaction.
 */
export interface RaiseStore {
  admitRaise(input: AdmitRaiseInput): Promise<AdmitRaiseResult>;
  /** Agent items whose `evidence` is NULL and whose `evidence_tries < EVIDENCE_TRIES`, oldest first. */
  pendingEvidence(limit: number): Promise<PendingEvidence[]>;
  /** A check was cut short (pause, kill, the reaper): `evidence_tries + 1`, returned. Refuses a set label. */
  evidenceInterrupted(itemId: string): Promise<{ tries: number }>;
  /**
   * v0.8 (inv-70): an agent item's triage input, `raisedRequestText` of its `raised` row's title and
   * text; null when the item is not an agent item or the row has expired (triage then fails `expired`).
   */
  raisedTriageText(itemId: string): Promise<string | null>;
  /** Sets the label once; writes `evidence.checked {kind, result}` (kind `none` when there was no evidence). */
  setEvidence(itemId: string, state: EvidenceState): Promise<void>;
  /**
   * `close {key, reason}`: under the item's row lock, refuses `not-found`, `not-agent-raised` and
   * `already-decided` (not `isUndecidedItem`), else moves it to `cancelled` with the reason
   * and `closed_at = now` (see invariant 7). The caller maps the refusals to `V05_ACTION_ERRORS`.
   */
  closeRaised(i: CloseRaisedInput): Promise<{ ok: true } | { ok: false; error: CloseError }>;
  /**
   * The daily tick: non-private undecided (`isUndecidedItem`) agent items created at or before `cutoff` (`now −
   * RAISED_EXPIRY_DAYS`) close as `expired`, actor `service`. Private items never expire.
   */
  expireRaised(i: { cutoff: Date; now: Date }): Promise<{ expired: number }>;
  /** Every agent item, for the digest and "needs you" (rendering filters; nothing textual is returned). */
  raisedItems(): Promise<RaisedItemView[]>;
}

/** `RaiseStore.closeRaised`'s input (v0.5 3.3). */
export interface CloseRaisedInput {
  key: string;
  reason: PersonCloseReason;
  now: Date;
  actor: Actor;
}

/** v0.5 3.6: one auto-merge report, as `setAutoMergeReport` stores and logs it. */
export interface AutoMergeReportRecord {
  would: boolean;
  /** Each at most once, in `AUTO_MERGE_BLOCKERS` order; empty exactly when `would`. */
  blockers: AutoMergeBlocker[];
  at: AutoMergeReportPoint;
}

export interface StoreQueries extends RaiseStore, LaunchStore {
  // ---- work items ----
  // v0.8 (inv-70, decision 56's end): no method creates a person's item from text. A door's
  // `request` creates the tracker item and records it with `putItemRef` (`LaunchStore`).
  getWorkItem(id: string): Promise<WorkItem | null>;
  getWorkItemByKey(key: string): Promise<WorkItem | null>;
  /** Newest first. `requester` (v1.x CHT): the opaque person ID of the items' requester. */
  listWorkItems(f: {
    states?: readonly ItemState[];
    app?: string;
    requester?: string;
    limit?: number;
  }): Promise<WorkItem[]>;
  /**
   * Inbox `history`: items in `states`, the most recently moved first, after `before` (a `cursor`
   * this method returned). Each row's `cursor` keeps the database's own precision, so no row is
   * skipped or repeated at a page's edge.
   */
  listFinishedItems(f: {
    states: readonly ItemState[];
    app?: string;
    before?: string;
    limit: number;
  }): Promise<{ item: WorkItem; cursor: string }[]>;
  moveItem(id: string, m: ItemMove): Promise<WorkItem>;
  setItemRoute(id: string, route: WorkItem['route']): Promise<void>;

  // ---- briefs ----
  /**
   * Stores a draft (masked, validated) as the next version, marks older drafts `superseded`,
   * moves the item `created → triaged` and logs `brief.drafted`. One transaction.
   */
  insertDraftBrief(i: {
    workItemId: string;
    /** AU-16: with `kind` and `risk` while classification is offered (`ClassifiedDraft`). */
    body: DraftBrief | ClassifiedDraft;
    sha256: string;
    expiresAt: Date;
    actor: Actor;
    /** AU-16: the service's floor and effective risk, logged as `brief.classified` (classified bodies only). */
    classified?: { floor: RiskLevel; risk: RiskLevel; classes: SensitiveClass[] };
  }): Promise<Brief>;
  getBrief(id: string): Promise<Brief | null>;
  /** Highest version, any status. */
  getLatestBrief(workItemId: string): Promise<Brief | null>;
  getAcceptedBrief(workItemId: string): Promise<Brief | null>;
  /** Every merged undo with what its accepted brief takes back, the newest merge first. */
  mergedUndos(): Promise<{ key: string; undo: BriefUndo }[]>;
  /**
   * Accept: the brief must be the latest `draft`, at `version`, with `sha256`, unexpired. Marks it
   * `accepted`, creates the run (`queued`), moves the item `triaged → queued`, logs
   * `brief.accepted`, `run.created` and both transitions. One transaction. At most one accepted
   * brief per item. v0.2: `run.created` carries `startFrom` and `sessionPr` (see `RunStart`).
   * v0.5 §3.1 step 5: on an item with no requester yet (an agent item, a polled tracker item), the
   * acceptor becomes the requester in the same transaction (`requester_id = acceptedBy`, and the
   * opaque `requester` when the acceptor has a link row). An item that has a requester keeps it.
   */
  acceptBrief(
    i: {
      briefId: string;
      version: number;
      sha256: string;
      acceptedBy: number;
      at: Date;
      run: Omit<NewRun, 'briefId' | 'trigger'>;
      actor: Actor;
      /** v1.x ACC: `page` when the accept completed on the accept page (`brief.accepted.via`). */
      /** AU-1: `rule` (a standing rule, with `rule`) or `tracker` (the owner on the item's issue). */
      via?: 'page' | 'rule' | 'tracker';
      /** AU-1: the standing rule that accepted (`via: 'rule'` only): its index and the control commit. */
      rule?: { index: number; commit: string };
      /**
       * GH-115 part 2: a console accept's GitHub sign-in time (`brief.accepted.signedInAt`). Retiring
       * (GitHub sign-in plan item 14).
       */
      signedInAt?: Date;
      /**
       * GH-115 part 3: an `adjust { mode: 'accept' }`: the draft's questions and the owner's answers,
       * masked JSON in the parked formats (`ParkedQuestionsSchema`, `StoredAnswersSchema`). Stored as
       * the new run's `question` and `answer` text rows (`question_text_id`, `answer_text_id`), so
       * the run's first step reads them as settled answers, as after `answer`; `count` is logged as
       * `brief.accepted.answers`. Absent: a plain accept, unchanged.
       */
      answers?: { maskedQuestionsJson: string; maskedAnswersJson: string; count: number; textExpiresAt: Date };
    } & RunStart,
  ): Promise<{ brief: Brief; run: Run }>;
  /**
   * v0.8 (3.6, decision 50; request V8-4 §1): accepts an event item's service-built brief (the
   * item's latest draft, `work_items.event_kind` set) and queues its run in one transaction: brief
   * `accepted` with no person, run trigger = the item's `event_kind`, item `triaged → queued`,
   * `brief.accepted` (acceptorId null) and `run.created`. Refused (`StoreConflictError` 'state') on
   * any item without `event_kind`.
   */
  acceptEventBrief(
    i: { briefId: string; sha256: string; at: Date; run: Omit<NewRun, 'briefId' | 'trigger'>; actor: Actor } & RunStart,
  ): Promise<{ brief: Brief; run: Run }>;
  /** Drafts past `expires_at` whose item is still `triaged`. */
  listExpiredDrafts(now: Date): Promise<Brief[]>;

  // ---- runs ----
  /**
   * `retry`: a new queued run from the item's accepted brief; item `failed → queued`, or (v0.2)
   * `cancelled → queued`. Refused (`StoreConflictError` 'state', nothing written) unless the item
   * has an accepted brief and at least one earlier run, so a declined or expired draft stays
   * `cancelled`. Logs `run.created` with `startFrom` and `sessionPr` (see `RunStart`).
   */
  createRetryRun(
    i: { workItemId: string; run: Omit<NewRun, 'briefId' | 'trigger'>; actor: Actor } & RunStart,
  ): Promise<Run>;
  getRun(id: string): Promise<Run | null>;
  /** The item's run in `queued`, `running` or `waiting`, if any (at most one). */
  getActiveRun(workItemId: string): Promise<Run | null>;
  /** Newest first. */
  listRuns(f: {
    states?: readonly RunState[];
    workItemId?: string;
    app?: string;
    waitKind?: WaitKind;
    limit?: number;
  }): Promise<Run[]>;
  /**
   * Claims the oldest unclaimed (or lease-expired) `queued` run with `FOR UPDATE SKIP LOCKED`,
   * sets `claimed_by/claimed_at/expires_at`, logs `run.claimed`. v0.7 review fix C1 (plan 3.3,
   * resume order): runs whose stored start class is `person-accepted` go first, by accept time;
   * then the rest by creation. The run stays `queued` until the
   * start checks pass and the caller moves it to `running`. Two workers never claim one row.
   */
  claimNextRun(i: { workerId: string; now: Date; leaseMs: number }): Promise<Run | null>;
  /**
   * Clears the claim (start checks failed; the run stays queued). No-op if another worker holds it.
   * V1 plan: with `holdUntil` the run is not claimed again before that time (the caller's clock, as
   * `claimNextRun`'s `now`): the claim stays `workerId`'s and ends then, so `releaseClaims` at
   * start-up clears the hold too.
   */
  releaseClaim(runId: string, workerId: string, holdUntil?: Date): Promise<void>;
  /**
   * v0.8 agentic defence (inv-86, VS-3): the one excepted version, set once, before the sandbox files
   * name it; logs `cooldown.excepted {runs}`. Refused (`StoreConflictError` 'state') unless a live
   * `maintenance` run of trigger `security-update` on a non-private item.
   */
  setCooldownVersion(i: { runId: string; version: string; actor: Actor }): Promise<{ written: boolean; runs: number }>;
  /** `runs.cooldown_version`; null: none written, or no such run. */
  cooldownVersion(runId: string): Promise<string | null>;
  /** Start-up: clears every claim `workerId` holds on a `queued` run (a restart reclaims at once). */
  releaseClaims(workerId: string): Promise<number>;
  moveRun(id: string, m: RunMove): Promise<Run>;
  /** The run, read with a row lock (`FOR UPDATE`) held to the end of the caller's `tx`. */
  lockRun(id: string): Promise<Run | null>;
  updateRun(id: string, patch: RunPatch): Promise<Run>;
  /**
   * Runs whose first step started at or after `since` (the daily run cap). v0.3: a run's later
   * steps after an `answer`, a re-accept or a requeue never count it again (its first step did).
   */
  countRunsStartedSince(since: Date): Promise<number>;
  /**
   * Runs of a lane, any app, with a pull request and state `running` or `waiting` (lane
   * `maxOpenPRs`). Pull requests left open by ended runs are counted from the forge by the caller.
   */
  countOpenRunPrs(lane: Lane): Promise<number>;
  /**
   * Start-up recovery: every `running` step becomes `failed` (its wall time since start added to
   * its run), every `running` run becomes `failed (interrupted)` and its item `failed`. Returns
   * the runs moved. v0.3 §3.3: no longer called at start-up (the crash sweep, `Recovery.sweep`,
   * is the only restart handling); kept for v0.2 callers until V3-10 removes them.
   */
  failInterrupted(actor: Actor): Promise<Run[]>;

  // ---- steps ----
  /**
   * Starts a step (`running`), seq = next for the item; logs `step.started`. `runId` null for
   * triage and (v0.2 §3.3) for a session review's `verify` step, which must then name the head it
   * reviews in `commitSha` (stored as the step's `commit_sha`). The database refuses a run-less
   * step of any other kind, and a run-less `verify` step without a head.
   */
  startStep(i: {
    runId: string | null;
    /** v0.8 (request V8-1 §4): null only for a replay run's build step (`runId` of a `replay` run). */
    workItemId: string | null;
    kind: RunStepKind;
    mcpTokenHash: string | null;
    /** v0.2: the reviewed head of a run-less `verify` step; omit otherwise. */
    commitSha?: string;
    /** v0.3 §3.5: the core pack the step runs with (a locked commit, or `builtin`); logged on `step.started`. */
    pack?: string;
    /** Decision 93: the sandbox slot the step holds (1 to 4; default 1). */
    slot?: number;
    actor: Actor;
  }): Promise<RunStep>;
  /**
   * v0.3 §3.3: the executor's heartbeat for a `running` step (`seen_at = now()`). A no-op for a
   * step that is not `running`. A step lost to a crash is charged up to its last beat only.
   */
  touchStep(id: string): Promise<void>;
  /**
   * Ends a step; logs `step.ended` with the same facts and adds `wallMs` and `turns` to its run,
   * all in one transaction. Refuses a step that is not `running`.
   */
  finishStep(id: string, end: StepEnd, actor: Actor): Promise<RunStep>;
  /**
   * Ends a `running` step whose executor is gone (its end was never recorded) as `failed`. The
   * wall time added to its run is from its start to its last heartbeat (`seen_at`; nothing before
   * the first beat), never the downtime after it, and at most `capMs` when given.
   * Null when the step is not `running`.
   */
  failOrphanStep(id: string, actor: Actor, capMs?: number): Promise<RunStep | null>;
  setStepCommit(id: string, commitSha: string): Promise<void>;
  /**
   * Publish's push record (v0.3 lifecycle review L1): the run's `head_sha` and the step's
   * `commit_sha` set to `commitSha` in one transaction, so a crash never leaves the head recorded
   * without the step that pushed it. Refuses a step that is not the run's.
   */
  recordPushedCommit(runId: string, stepId: string, commitSha: string): Promise<void>;
  /**
   * Stores what a step reported, already masked by the caller: one `report` text row and the step's
   * pointer to it, in one transaction, so no text is left without its step. Stored again, the newer
   * one counts and the older row expires by itself. `expiresAt` is at most `now + TEXT_TTL_DAYS`.
   * No log row. Refuses (`StoreConflictError` 'not-found') a step that is not the run's.
   */
  setStepReport(i: { runId: string; stepId: string; maskedReport: string; expiresAt: Date }): Promise<void>;
  /** The stored reports of a run's steps, in `seq` order. A step with none, or an expired one, is left out. */
  listStepReports(runId: string): Promise<StepReportText[]>;
  /**
   * The context browser: the unexpired step reports of `app`'s runs, newest first (the text's
   * `created_at`, then the step's `seq`), at most `limit` (1 to 1,000). Another app's are never read.
   */
  listAppStepReports(app: string, o: { limit: number }): Promise<AppStepReportText[]>;
  /**
   * The pipeline screen: `app`'s steps that started at or after `since` or are running, grouped by
   * kind, whether they have a run and the run's agent (replay runs left out). `recent` (1 to 50) caps
   * each group's states. With the count of the app's runs waiting on review now. Another app's steps
   * and runs are never read.
   */
  appStepStats(app: string, o: { since: Date; recent: number }): Promise<AppStepStats>;
  getStep(id: string): Promise<RunStep | null>;
  listSteps(f: { runId?: string; workItemId?: string }): Promise<RunStep[]>;
  /**
   * Each item's harness-reported step cost (`step.ended.reportedCostUsd`, list price, not a bill),
   * summed over all its steps (triage included), in one query. An item none of whose steps reported
   * a cost is left out. Ids that are not UUIDs are ignored.
   */
  reportedCostByItem(workItemIds: readonly string[]): Promise<Map<string, number>>;
  /** The `running` step of the lowest slot, if any (with one slot, the one running step). */
  getRunningStep(): Promise<RunStep | null>;
  /** Decision 93: every `running` step, at most one per sandbox slot, by slot. */
  getRunningSteps(): Promise<RunStep[]>;
  /** A `running` step whose token hash equals `hash` (MCP run tokens work only while running). */
  findRunningStepByTokenHash(hash: string): Promise<RunStep | null>;
  /**
   * v0.2 §3.3: the run-less `verify` steps (session review attempts) of an item on one head, any
   * state, oldest first. Two of them is the per-head attempt bound.
   */
  listSessionVerifySteps(workItemId: string, commitSha: string): Promise<RunStep[]>;
  /**
   * v0.2 §3.3: run-less `verify` steps started at or after `since`, any state. The daily run cap
   * counts them with `countRunsStartedSince` (each attempt costs one run).
   */
  countSessionVerifyStepsSince(since: Date): Promise<number>;

  // ---- text ----
  /** Stores masked text; returns its id. v0.4: `expiresAt` is at most `now + TEXT_TTL_DAYS`. */
  putText(kind: RunTextKind, maskedBody: string, expiresAt: Date): Promise<string>;
  /** Null when absent or expired. */
  getText(id: string): Promise<string | null>;
  /**
   * Deletes `run_text` rows past `expires_at` at `now`. v0.4 (§3.4 step 1): also every row whose
   * `created_at` is more than `TEXT_TTL_DAYS` before the database's own `now()`, whatever its
   * `expires_at` (a backstop that needs no caller to be right). References are `ON DELETE SET
   * NULL`. Returns the rows deleted.
   */
  deleteExpiredTexts(now: Date): Promise<number>;

  // ---- factory state ----
  getFactoryState(): Promise<FactoryState>;
  setPaused(i: { paused: boolean; reason: string | null; killLive: boolean; actor: Actor }): Promise<FactoryState>;
  /** Records an applied `.factory/` commit. Refuses (StoreConflictError 'version') a changed model ID for an existing tier. */
  setApplied(i: {
    controlRepo: Repo;
    commit: string;
    modelMap: Record<string, string>;
    actor: Actor;
  }): Promise<FactoryState>;
  setLastFailed(i: { commit: string; problems: number; rules: string[]; actor: Actor }): Promise<FactoryState>;
  /**
   * plan-ofs WP6b (§7.1a, §11.2): the applied tree's format (`legacy` while unset, as on every
   * install before the first OFS apply) and the code half of the service config the last OFS apply
   * stored (null while unset).
   */
  getFactoryFormat(): Promise<{ format: FactoryFormat; appliedSettings: unknown }>;
  /**
   * plan-ofs WP6b: `setApplied` for an OFS tree, also writing `format = 'ofs'` and the validated code
   * half (`applied_settings`) in the same transaction. The legacy `setApplied` never writes either.
   */
  setAppliedOfs(i: {
    controlRepo: Repo;
    commit: string;
    modelMap: Record<string, string>;
    appliedSettings: Readonly<Record<string, unknown>>;
    actor: Actor;
  }): Promise<FactoryState>;
  /**
   * plan-ofs WP7a (§7.4, the reconcile rule): drops one scope's emergency stop because the applied
   * code holds it. In one transaction, under the `factory_state` row lock (so no apply lands between
   * the check and the write): only when the stored applied tree is OFS and its operations say paused
   * for the scope. `factory`: clears `paused` (only if set) and writes no run-log row (never
   * `factory.resumed {}`, which would lift every app block). `app`: logs `factory.resumed {app}` as
   * the caller (the service), which lifts that app's block in the log. False: nothing written. Optional:
   * a store without it never reconciles (the flag stays; fail closed).
   */
  reconcilePause?(i: { scope: 'factory' } | { scope: 'app'; app: string }, actor: Actor): Promise<boolean>;
  /**
   * plan-ofs WP7a (§7.4): `factory_state.pause_pr`, the stop and resume pull requests per scope (null
   * while unset, and on a store before the `emergency_pause` migration).
   */
  getPausePrs?(): Promise<unknown>;
  /**
   * plan-ofs WP7a: replaces `pause_pr` with `update(current)` in one transaction under the row lock
   * (null clears it). Throws on a store before the `emergency_pause` migration.
   */
  updatePausePrs?(update: (current: unknown) => Record<string, unknown> | null): Promise<void>;

  // ---- v0.3 (plan-v0.3 §3.1 to §3.4): parked runs, requeue, onboarding, Program children ----

  /**
   * Parks a `running` run (§3.1): `running → waiting` with `wait.kind`, `runs.expires_at =
   * expiresAt`; the item stays `running`. One transaction.
   * - `answer`: stores the masked questions JSON as one `question` text row (`run_text`, expiring
   *   with the wait), sets `question_text_id`, logs `run.parked { count }`.
   * - `accept` (step 6): stores `draft` as the item's next brief version (`draft`, expiring at
   *   `draftExpiresAt`), logs `brief.drafted` and `brief.changed { version }`. The accepted
   *   version stays accepted until `resumeWithBrief`.
   * Logs `run.transition` too. Refuses (`StoreConflictError` 'state') a run not `running`.
   */
  parkRun(i: {
    runId: string;
    wait:
      | { kind: 'answer'; maskedQuestionsJson: string; count: number }
      | { kind: 'accept'; draft: BriefBody; sha256: string; draftExpiresAt: Date };
    expiresAt: Date;
    actor: Actor;
  }): Promise<Run>;
  /**
   * GH-143 (spec GH-121/3): parks a `running` run whose `build` or `fix` step reported a blocker:
   * stores `maskedReason` (already masked and capped by the caller) as one `blocker` text row
   * expiring with the wait, sets `blocker_text_id`, logs `run.blocked { step, kind }` (no text) and
   * moves the run `running → waiting (blocked)` with `runs.expires_at = expiresAt`. The item is
   * not moved. One transaction. Refuses (`StoreConflictError` 'state') a run not `running`.
   */
  blockRun(i: {
    runId: string;
    stepId: string;
    step: 'build' | 'fix';
    kind: StepBlockerKind;
    maskedReason: string;
    expiresAt: Date;
    actor: Actor;
  }): Promise<Run>;
  /**
   * `answer` (§3.1 step 3): the run must be `waiting` on `answer`. `count` must equal the parked
   * question count (else `StoreConflictError` 'incomplete'; the service checks each `n` is taken
   * once). Stores the masked answers JSON as one `answer` text row, sets `answer_text_id`, moves
   * the run `waiting → queued` (claim and expiry cleared) and the item `running → queued`, logs
   * `run.answered { count }` and both transitions. One transaction. The caller checks the
   * requester and masks the text first.
   */
  answerRun(i: {
    runId: string;
    maskedAnswersJson: string;
    count: number;
    textExpiresAt: Date;
    actor: Actor;
  }): Promise<Run>;
  /**
   * Accept of a waiting run's changed-criteria draft (§3.1 step 6; CLI only, §3.8): the brief must
   * be the item's latest `draft` at `version` with `sha256`, unexpired, and the run `waiting` on
   * `accept`. Marks the old accepted brief `superseded` and this one `accepted`, sets the run's
   * `brief_id`, moves the run `waiting → queued` and the item `running → queued`, logs
   * `brief.accepted` and both transitions. One transaction. The accepted criteria are the stored
   * draft's, never re-read from `SPEC.md`.
   */
  resumeWithBrief(i: {
    runId: string;
    briefId: string;
    version: number;
    sha256: string;
    acceptedBy: number;
    at: Date;
    actor: Actor;
    /** GH-115 part 2: a console accept's GitHub sign-in time (`brief.accepted.signedInAt`). Retiring (plan item 14). */
    signedInAt?: Date;
  }): Promise<{ brief: Brief; run: Run }>;
  /**
   * The crash sweep's requeue (§3.3 step 2): the run must be `running` with `attempts <
   * MAX_ATTEMPTS` (else `StoreConflictError` 'attempts', nothing written). Ends the run's
   * `running` step `killed`, adding `min(seen_at − started_at, stepCapMs)` to its wall time (the
   * step's time up to its last heartbeat: the downtime after a crash is not charged); moves the
   * run `running → queued` with `attempts + 1` (claim cleared) and the item `running → queued`;
   * logs `step.ended`, `run.requeued { attempt, fromSha }` and both transitions. One transaction.
   * The caller has checked the forge branch head equals `head_sha` (or neither exists).
   * `adoptSha` (lifecycle review L1): the forge holds one more commit of this run's own on top of
   * `fromSha` (pushed, then the crash came before `head_sha` was recorded); it becomes the run's
   * head in the same transaction, so the pushed work is kept.
   */
  requeueRun(i: {
    runId: string;
    fromSha: string | null;
    adoptSha?: string;
    stepCapMs: number;
    now: Date;
    actor: Actor;
  }): Promise<Run>;
  /**
   * `onboard` (§3.4 step 1): creates an item for app `name` (not yet in `factory.yaml`) in
   * `triaged`, route `onboard`, with its repository in `onboard_repo` (the onboarding run reads it
   * back from there; v0.8 inv-70: no request text) and `brief` as draft version 1. Logs
   * `item.created`, `brief.drafted` and the transition. One transaction.
   */
  createOnboardItem(i: {
    app: string;
    repo: Repo;
    requesterId: number;
    brief: BriefBody;
    sha256: string;
    expiresAt: Date;
    actor: Actor;
  }): Promise<{ item: WorkItem; brief: Brief }>;
  /**
   * Program children (§3.2), idempotent per run: when the parent item already has children,
   * returns them and writes nothing. Otherwise one item per entry, `triaged`, route `brief`, the
   * parent's requester and app, `parent_id` set, each with its draft brief (version 1); logs
   * `item.created`, `brief.drafted` and the transition per child and `program.spawned { count }`
   * on the parent run. One transaction.
   */
  createChildItems(i: {
    parentRunId: string;
    children: readonly { body: DraftBrief; sha256: string }[];
    expiresAt: Date;
    actor: Actor;
  }): Promise<WorkItem[]>;

  // ---- the takeover marker (v0.2 review M1 kept under OAuth; request V3-7 coordinator note) ----

  /**
   * `takeover` (CLI only, after `factory start`'s takeover check passed): appends a
   * `session.takeover` run-log row for the item and run, actor `person:<owner's opaque ID>@cli`
   * (v0.8; the row holds no forge ID). In one
   * transaction, under the item's row lock: the item must be `failed` or `cancelled` and `runId`
   * its latest run, itself `failed` or `cancelled` (else `StoreConflictError` 'state'; an unknown
   * item or a run of another item is 'not-found'); `expiresAt` must be after `now` and at most
   * `TAKEOVER_MARKER_MAX_MS` later (else a `StoreInputError`). Nothing else changes: no state
   * move, no run is resumed.
   */
  recordTakeover(i: {
    workItemId: string;
    runId: string;
    ownerId: number;
    now: Date;
    expiresAt: Date;
  }): Promise<TakeoverMarker>;
  /**
   * The newest marker of item `workItemId` recorded by `ownerId`, if it is unexpired at `now`;
   * null otherwise (an older, unexpired marker never stands in for a newer expired one). The
   * reader checks v0.2's conditions again at read time: a later run, a retry or a merge revokes it.
   */
  findTakeover(i: { workItemId: string; ownerId: number; now: Date }): Promise<TakeoverMarker | null>;

  // ---- CI credential check cache ----
  getAppCheck(app: string, checkName: string, treeSha: string): Promise<AppCheck | null>;
  putAppCheck(c: AppCheck): Promise<void>;

  // ---- v0.4: export, retention, digest (plan-v0.4 §4 store row) ----

  /**
   * 3.1 step 2: reads `factory_state.export_cursor`, then, under `pg_try_advisory_xact_lock` on
   * `EXPORT_LOCK` (exclusive, not waiting), the bound `max(id)` of `run_log`; `busy` when a writer
   * holds the lock. Then up to `limit` (≤ `EXPORT_BATCH_MAX`) rows above the cursor and at or below
   * the bound, ascending, each joined to its item key, its run's fixed columns and (for
   * `step.ended`) its step. Reads only: the cursor moves with `advanceExportCursor`.
   */
  exportBatch(i: { limit: number }): Promise<ExportBatch>;
  /**
   * Moves `factory_state.export_cursor` to `to`, never backwards (`GREATEST`); returns the cursor
   * after. Called after a successful flush, a permanent failure (the rows are counted lost), or
   * an empty batch, with the batch's `upTo`.
   */
  advanceExportCursor(to: number): Promise<number>;
  /**
   * The backlog for health and the digest (3.1): the cursor, the rows above it, and the `at` of
   * the oldest of them (null with none). Computed on read.
   */
  exportBacklog(): Promise<{ cursor: number; rows: number; oldestAt: Date | null }>;
  /**
   * 3.1 step 6: the opaque `person_ids` ID of `forgeId`, created on first use (stable under
   * concurrent first use: one row per forge ID) with a `person.created` log row in the same
   * transaction. Only for the configured owner: when `forgeId !== ownerId` it answers null,
   * creates nothing and logs nothing, so a refused stranger never gets an ID.
   */
  opaqueId(i: { forgeId: number; ownerId: number }): Promise<{ id: string; created: boolean } | null>;
  /**
   * 3.4 step 2: sets `body = '{}'` and `redacted_at = now()` on every not-yet-redacted brief whose
   * `created_at` is before `olderThan`, or more than `TEXT_TTL_DAYS` before the database's `now()`
   * (a backstop, review m3), and whose item has no run in `BRIEF_HOLDING_RUN_STATES` (*ours*, plan
   * §13 call 3: a running or waiting run's brief waits until the run ends; a queued run's does
   * not, review m3). An accepted undo keeps `{ undo }`, which holds no text: `mergedUndos` reads
   * it. `sha256`, version and acceptor stay. Returns the briefs redacted. The caller
   * writes `text.expired` when this or `deleteExpiredTexts` changed anything.
   */
  redactBriefs(i: { olderThan: Date }): Promise<number>;
  /**
   * 3.5: deletes `run_log` rows whose `at` is more than `LOG_RETENTION_MONTHS` before the
   * database's `now()` (the trigger's clock), sent or not; `unsent` counts those above the export
   * cursor. When `rows > 0`, writes `log.pruned { rows, unsent }` in the same transaction.
   */
  pruneLog(): Promise<{ rows: number; unsent: number }>;
  /**
   * 3.2: the run-log rows with `from <= at < to`, ascending by ID, optionally only `events`, at
   * most `limit` (default 50,000). Reads only; the digest is computed from these, the item table
   * (`listWorkItems`) and the forge mirror, and nothing is stored.
   */
  digestRows(i: { from: Date; to: Date; events?: readonly LogEventName[]; limit?: number }): Promise<RunLogEntry[]>;
  /**
   * 3.2, v0.4 review M1: refusals with `from <= at < to`, counted in SQL per check (most first,
   * ties by check), so a flooded log never reaches the service as rows. The checks are the
   * `data.check` of the `DIGEST_REFUSAL_EVENTS` rows; `door.auth` rows other than `ok` count as
   * `door-auth`, each for its `count` (absent: one). Callers keep only the checks they know.
   */
  digestRefusals(i: { from: Date; to: Date }): Promise<{ check: string; count: number }[]>;
  /**
   * 3.2 (Slack door, `digest { claimPost: true }`): writes `digest.posted { week }` (decision
   * `info`) unless a row for `week` exists, under a transaction advisory lock so two callers cannot
   * both write it. True when this call wrote it.
   */
  claimDigestPost(i: { week: IsoWeek; actor: Actor }): Promise<boolean>;

  // ---- v0.5: the auto-merge report (plan-v0.5 3.6); the raise queries are `RaiseStore` above ----

  /**
   * Stores the run's latest report (`runs.would_auto_merge`, `auto_merge_blockers`) and writes
   * `automerge.report {would, blockers, at}` (decision `info`) in one transaction. Report only
   * (inv-43): it changes no tier, state or merge. Refuses (`StoreInputError`) a report whose
   * `would` disagrees with its blockers, or a blocker twice or out of order.
   */
  setAutoMergeReport(runId: string, report: AutoMergeReportRecord, actor: Actor): Promise<void>;

  // ---- v0.6 (plan-v0.6 §5, §6): sandbox and egress (V6-1) ----
  /**
   * Records a `running` step's sandbox handle, proxy handle and adapter (`run_steps.sandbox_id`,
   * `proxy_id`, `adapter`). Set once per step: refuses a step that is not `running` or already has
   * them (`StoreConflictError('state')`).
   */
  setStepSandbox(stepId: string, s: StepSandbox): Promise<void>;
  /**
   * The denial reader's batch for one run, in one transaction: upserts `egress_denials (run_id,
   * host, port)` adding `count` (first_at kept), adds the batch's total to `runs.egress_denied`,
   * and writes one `egress.denied {host, port, internal}` row per pair seen for the first time in
   * the run. Safe under concurrent callers (no lost count, no second row for a pair). Refuses a
   * host that fails `DeniedHostSchema` or a count ≤ 0 (`StoreInputError`). `added`: new pairs.
   */
  addDenials(runId: string, rows: readonly DenialInput[], actor: Actor): Promise<{ added: number }>;
  /** Every `running` step with its sandbox and proxy IDs (the reaper's owned set; runtime 7). */
  liveSteps(): Promise<LiveStep[]>;
  /**
   * Denied egress for the digest, over the denials first seen in `[from, to)` (`egress_denials.first_at`): the sum of
   * counts, of those `internal`, and the runs with any. Counts only, never a host.
   */
  deniedDigestRows(i: { from: Date; to: Date }): Promise<DeniedDigest>;

  // ---- v0.7 (plan-v0.7 §5, §6): the meter, the month, the budget queue, leases (V7-1) ----
  /**
   * Fixes the run's meter facts at its start (`runs.meter_mode`, `start_class`, `budget_usd`,
   * `call_cap`). Set once: the same values again are a no-op; others throw `StoreConflictError`
   * (inv-67: a model-map change mid-run changes no running rule).
   */
  setRunMeter(runId: string, m: RunMeter): Promise<void>;
  /**
   * Inserts one call (insert-only: a trigger refuses UPDATE and DELETE) and, when it has a run,
   * adds its dollars to `runs.spend_usd` and one to `runs.calls`, in one transaction. A second
   * `(stepId, seq)` changes nothing and returns `added: false` (a replayed record counts once).
   * Refuses negative counts or micros (`StoreInputError`). Caps read these rows, never traces.
   */
  addCall(c: NewModelCall): Promise<{ added: boolean }>;
  /**
   * The stored calls and dollars of a run (`runs.calls`, `spend_usd`) or of a run-less step
   * (triage: summed from `model_calls`), for the meter's `admit`.
   */
  spendOf(of: { runId: string } | { stepId: string }): Promise<{ calls: number; micros: bigint }>;
  /** Count mode: adds harness-reported dollars to `runs.reported_usd` (evidence; never `spend_usd`). */
  addReportedUsd(runId: string, micros: bigint): Promise<void>;
  /**
   * v0.7 review fix S3/C4: count mode's harness-reported dollars of one step (triage included),
   * already capped by the budget, dated `at`: `run_steps.reported_usd` set once, and for a
   * count-mode run added to `runs.reported_usd` in the same transaction. The month and the day sum
   * these. A second call for the step changes nothing and returns `added: false`.
   */
  setStepReported(stepId: string, micros: bigint, at: Date): Promise<{ added: boolean }>;
  /**
   * v0.7 review fix S4: an admitted call, written at admit before it is forwarded (insert-only; the
   * same `(stepId, seq)` twice is a no-op), so a call never recorded or closed is still charged.
   */
  admitCall(a: { stepId: string; seq: number; runId: string | null; mode: MeterMode }): Promise<void>;
  /**
   * Admitted calls with no `model_calls` row, admitted before `olderThan`, of steps no longer
   * running (ended, or orphaned by a crash), oldest first, at most `limit`: the sweep charges them.
   */
  unclosedAdmissions(i: {
    olderThan: Date;
    limit: number;
  }): Promise<{ stepId: string; seq: number; runId: string | null; mode: MeterMode }[]>;
  /** The month's and day's sums for `at` (UTC), triage included (3.3). */
  monthSpend(at: Date): Promise<MonthSpend>;
  /**
   * Records a notice as sent (`budget_notices (period, kind)`; `period` `YYYY-MM-01`, or the day
   * for `day`) and writes `budget.notice {kind}`. True only for the caller that inserted it, so two
   * callers never both send one (inv-60).
   */
  putNotice(n: { period: string; kind: BudgetNoticeKind; actor: Actor }): Promise<boolean>;
  /**
   * v0.7 (request V7-8 §2): the notices sent in the UTC month `month` (`YYYY-MM`): every row of
   * `budget_notices` whose `period` falls in it, ordered by period then kind (`ConfigView.budget.notices`).
   */
  noticesOf(month: string): Promise<{ period: string; kind: BudgetNoticeKind }[]>;
  /**
   * v0.7 (request V7-9 §2): the step's `model_calls` rows by `seq`, at most `MODEL_CALLS_OF_MAX`
   * (the exporter's per-call generations; usage mode). Empty for an unknown or malformed step.
   */
  modelCallsOf(stepId: string): Promise<ModelCall[]>;
  /**
   * Puts a `queued` run in the budget queue (`runs.budget_queued_at = now()`, set once while
   * queued) and writes `run.budget_queued {startClass}`; or, with `held: false`, takes it out
   * (a resume). Refuses a run that is not `queued` (`StoreConflictError('state')`).
   */
  setBudgetHold(runId: string, h: { held: boolean; startClass: StartClass; actor: Actor }): Promise<void>;
  /** Runs in the budget queue, any order (the caller sorts with `resumeOrder`). */
  budgetQueued(): Promise<BudgetQueuedRun[]>;
  /**
   * Cancels every budget-queued run held since before `olderThan` (14 days, `BUDGET_QUEUE_DAYS`)
   * with reason `budget`, moving its item too, each with its `run.transition` row. Returns them.
   */
  expireBudgetQueued(i: { olderThan: Date; actor: Actor }): Promise<string[]>;
  /** Records a lease issued (or renewed) and writes `credential.issued {name, host}`; names only. */
  issueLease(l: { runId: string | null; stepId: string; name: string; host: string }): Promise<CredentialLease>;
  /** Ends every open lease of the step and writes `credential.ended` for each. Idempotent. */
  endLeases(stepId: string): Promise<number>;

  // ---- run log ----
  /** v0.4: takes `EXPORT_LOCK` shared for its transaction before the insert (3.1 step 2). */
  appendLog(entry: LogEntryInput): Promise<number>;
  /** Ascending by id. `afterId` pages forward (for `status --watch` and door polling). */
  listLog(f: { workItemId?: string; runId?: string; afterId?: number; limit?: number }): Promise<RunLogEntry[]>;
  /**
   * GH-136: the item's newest log row of `event` (highest id), of `stepId` when given and whose
   * `data` holds every field of `data` when given; null when it has none. Read from the newest
   * row back, so it does not depend on how many older rows the item has.
   */
  latestItemLog(f: {
    workItemId: string;
    event: LogEventName;
    stepId?: string;
    data?: Readonly<Record<string, string>>;
  }): Promise<RunLogEntry | null>;
  /**
   * GH-144: the run's newest log row of `event` (highest id); null when it has none. Read from the
   * newest row back, so it does not depend on how long the run's log is. `has`: the newest one whose
   * `data` has that field.
   */
  latestRunLog(f: { runId: string; event: LogEventName; has?: string }): Promise<RunLogEntry | null>;
  // AU-12 (#22): batched reads for the digest, one query where it read once per item or run.
  /** The runs with these IDs, in no order; unknown or malformed IDs are left out. At most 1000 IDs. */
  getRuns(ids: readonly string[]): Promise<Run[]>;
  /** The items with these IDs, in no order; unknown or malformed IDs are left out. At most 1000 IDs. */
  getWorkItems(ids: readonly string[]): Promise<WorkItem[]>;
  /**
   * `listLog({ workItemId, limit })` (or `runId`) for each ID at once: each ID's first `limit`
   * rows (at most 1000), ascending by id. Exactly one of the two lists; at most 1000 IDs.
   */
  listLogMany(f: {
    workItemIds?: readonly string[];
    runIds?: readonly string[];
    limit?: number;
  }): Promise<RunLogEntry[]>;
  // end AU-12
  /**
   * SA-4 (security & access spec §5.1, `accessDecisions`): of the newest `window` rows of the whole
   * log by ID (default and at most 20,000), those whose event is one of `events`, newest first, at
   * most `limit` (default and at most 1000). Both counts are at least 1 (a smaller one is raised to
   * 1); one that is not a finite number is refused. The window bounds the scan before the filter, so a
   * matching row older than the window is never read, however few rows match inside it. Unknown
   * events are refused; an empty list answers `[]`. Reads only; no index of its own.
   */
  recentLog(f: { events: readonly LogEventName[]; window?: number; limit?: number }): Promise<RunLogEntry[]>;
}

/** Decision 93: how `withSandboxSlot` takes a slot. */
export interface SandboxSlotOptions {
  /** Wait for a free slot, or answer `{ acquired: false }` at once. */
  wait: boolean;
  /** How many slots exist (`run.maxLiveSteps`; default 1, the one slot of plan §8). */
  slots?: number;
  /** Exactly this slot (1-based) rather than any free one. */
  slot?: number;
  /** A free one of these slots only (none given: `{ acquired: false }` at once). */
  among?: readonly number[];
  /** Every slot at once, never waiting (the reaper); `fn` gets 0. */
  all?: boolean;
}

export interface Store extends StoreQueries {
  /** Runs `fn` in one transaction. Calls on `q` join it; a nested `tx` joins the outer one. */
  tx<T>(fn: (q: StoreQueries) => Promise<T>): Promise<T>;
  /**
   * Holds a `sandbox-slot` advisory lock (on its own connection) while `fn` runs, and gives `fn`
   * its slot number (1-based). Every step, triage included, runs inside one. With `wait: false`,
   * returns `{ acquired: false }` at once when no slot asked for is free. Decision 93: there are
   * `slots` of them (default 1, the one lock of plan §8).
   */
  withSandboxSlot<T>(
    fn: (slot: number) => Promise<T>,
    opts: SandboxSlotOptions,
  ): Promise<{ acquired: true; value: T } | { acquired: false }>;
  /** `SELECT 1` for health. */
  ping(): Promise<void>;
  close(): Promise<void>;
}
