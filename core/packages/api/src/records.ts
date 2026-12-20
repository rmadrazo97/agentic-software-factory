// Stored records as the service sees them (plan §8). camelCase of the §8 columns; the store
// maps rows to these. Text columns hold masked text only; `run_text` bodies are fetched
// separately so a record never carries free text by accident.

// AU-1: the request origin an item is recorded with.
import type { RequestOrigin } from './auto-accept.js';
import type { HarnessErrorCode } from './events.js';
import type { Repo } from './ids.js';
import type { CloseReason, EvidenceState } from './raise.js';
import type {
  AutoMergeBlocker,
  BriefStatus,
  Containment,
  CrossAppPhase,
  EventKind,
  ItemOrigin,
  ItemRoute,
  ItemState,
  Lane,
  LegState,
  MeterMode,
  ModelRouteName,
  RunReason,
  RunState,
  RunTextKind,
  RunTrigger,
  SpendNote,
  StartClass,
  StepState,
  Tier,
  VerifyIncompleteCause,
  WaitKind,
} from './states.js';
import type { BriefBody, RunStepKind } from './steps.js';

export interface WorkItem {
  id: string;
  key: string;
  app: string;
  /**
   * The requester's forge ID. v0.5 §3.1 step 4: null for an agent-raised item until a person
   * accepts it (the accepter becomes requester, once; the database refuses any other change).
   * v0.8 (inv-70): the login and the request text are gone (decision 56's end); the item's words
   * live in the tracker, and a polled item has none until a member accepts it.
   */
  requesterId: number | null;
  state: ItemState;
  /** Triage's route, or (v0.3) the service's `onboard`; null before triage ends. */
  route: ItemRoute | null;
  /**
   * v0.8 (inv-70): an onboarding item's repository (`work_items.onboard_repo`), set when the item
   * is created and never after; null on every other item. It replaces the request text that held
   * the repository URL. Absent: a record built before v0.8 (read as null).
   */
  onboardRepo?: Repo | null;
  /**
   * Why the item ended: set by every move into `failed` or `cancelled`, null otherwise. A failed
   * triage has no run, so this is where its reason lives (`status`, `needs-you`).
   */
  reason: RunReason | null;
  /** v0.3 §3.2: the Program item this child was made from (`work_items.parent_id`); null otherwise. */
  parentId: string | null;
  /**
   * v0.8 §6 (3.2): the item's tracker ID (`work_items.tracker_id`, unique); null for an item made
   * before the tracker door (Ring 0's `ASF-n` items until the export) or before `create` answered.
   * Absent: a record built before v0.8 (read as null).
   */
  trackerId?: string | null;
  /**
   * v0.8 §6 (inv-71): a polled item no level-holder created. One-way in the database: triage only
   * until a member accepts the brief, and the `non-member` auto-merge blocker for good. Absent: false.
   */
  gated?: boolean;
  /** v0.8 §6 (3.6): the event kind of an `sre` item, null otherwise. Absent: null. */
  eventKind?: EventKind | null;
  /**
   * v0.8 §6 (3.5): the requester as an opaque ID (`person_ids.opaque_id`); `requesterLogin` is
   * gone (V8-14) and `requesterId` stays until the forge IDs leave the store. Null for an event item, an
   * undecided agent item, or after `forgetPerson`. Absent: a record built before v0.8.
   */
  requester?: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * v0.5 §6: who made the item. One-way in the database. Absent: a record built before v0.5, read
   * as `person`. Every v0.5 reader treats an absent `origin` as `person` and every v0.5 store sets it.
   */
  origin?: ItemOrigin;
  /** v0.5 §6: set exactly on an agent item (`origin` `agent`); absent or null on a person's. */
  raise?: WorkItemRaise | null;
  /**
   * AU-1 (`work_items.requester_kind`): who asked for the item, set at intake and never after.
   * Absent or null: an item recorded before AU-1, or by a path that does not set it (a raised item
   * reads as `raised` from `origin`, an event item as `other`: `requestOriginOf`). A rule never
   * accepts an item whose origin is unknown.
   */
  requestOrigin?: RequestOrigin | null;
}

/**
 * v0.5 §6: the raise columns of an agent item. Never the title, text, dedupe key or evidence:
 * those stay in the `raised` text row and the store (`RaiseStore`).
 */
export interface WorkItemRaise {
  /** The raising agent, `<pack>:<agent>` (the run's `agent`). */
  raisedBy: string;
  raisedRunId: string;
  /** One-way: never goes true to false (§13 call 5). */
  private: boolean;
  /** NULL until the check has run, then set once (inv-40). */
  evidence: EvidenceState | null;
  /** 1 plus the occurrences other runs added while it was open. */
  occurrences: number;
  /** Set when a person closed it, or the daily tick expired it (state `cancelled`). */
  closeReason: CloseReason | null;
  closedAt: Date | null;
  /** The merged item this one regresses (a raise whose key matched a merged item). */
  regressionOf: string | null;
}

export interface Brief {
  id: string;
  workItemId: string;
  version: number;
  status: BriefStatus;
  /**
   * The masked draft as triage produced it (validated against `DraftBriefSchema`), or (v0.3) a
   * service-written body: an onboarding estimate (route `onboard`), a Program child's draft, or a
   * `spec` step's changed criteria (§3.1 step 6). Always valid against `BriefBodySchema`.
   */
  body: BriefBody;
  /** SHA-256 of the canonical JSON of `body` (`briefSha256`); `accept` must name it. */
  sha256: string;
  acceptedBy: number | null;
  acceptedAt: Date | null;
  expiresAt: Date;
  /**
   * v0.4 §3.4 step 2: when the expiry sweep redacted the body. Then `body` is `{}`, or
   * `{ undo }` of an accepted undo (not a valid `BriefBody`, whatever its type says): every reader
   * checks this first and answers `text-expired` (`brief`, `get_step_input`, `retry`). `sha256`, version and acceptor stay.
   * Absent: a record built before v0.4 (read as null).
   */
  redactedAt?: Date | null;
  /**
   * AU-1: when the version was written (`briefs.created_at`). An accept signal on the item's issue
   * counts only at or after it (the owner accepts what was drafted). Absent: unknown (no tracker accept).
   */
  createdAt?: Date;
}

export interface Run {
  id: string;
  workItemId: string;
  /**
   * The accepted brief snapshot this run reads (invariant 13). Changes only by a CLI accept of a
   * changed-criteria version (v0.3 §3.1 step 6, `resumeWithBrief`), never otherwise.
   */
  briefId: string;
  app: string;
  lane: Lane;
  /** `core:implementer` in v0.1. */
  agent: string;
  trigger: RunTrigger;
  state: RunState;
  waitKind: WaitKind | null;
  reason: RunReason | null;
  route: ModelRouteName;
  /**
   * `seat, uncounted` on route seat; null on a key route (v0.7: the column stays, unread; the spend
   * fields below replace it, plan-v0.7 §5).
   */
  spendNote: SpendNote | null;
  /** `poc-vm` in v0.1 (decision 55). */
  isolationDelivered: string;
  /** `open` in v0.1 (decision 55). */
  egressDelivered: string;
  harnessType: string;
  harnessVersion: string;
  modelTier: string;
  modelId: string;
  factoryCommit: string;
  appCommit: string;
  branch: string;
  headSha: string | null;
  prNumber: number | null;
  tier: Tier | null;
  fixSteps: number;
  turns: number;
  wallMs: number;
  claimedBy: string | null;
  claimedAt: Date | null;
  /** The claim lease while `queued`; the review deadline while `waiting` on review (`RunMove.expiresAt`). */
  expiresAt: Date | null;
  /** v0.3 §3.3: crash requeues so far, 0 to `MAX_ATTEMPTS` (`runs.attempts`). */
  attempts: number;
  /** v0.3 §3.1: the `question` text row of the parked questions (masked JSON); null once expired or never parked. */
  questionTextId: string | null;
  /** v0.3 §3.1: the `answer` text row (masked JSON); null before `answer` or once expired. */
  answerTextId: string | null;
  /**
   * GH-143: the `blocker` text row of a run parked `blocked` (the masked, capped reason); null
   * when never blocked or once expired. Absent: null.
   */
  blockerTextId?: string | null;
  /** v0.3 §3.4: an onboarding run's control-repo pull request; null otherwise. */
  controlPrNumber: number | null;
  /**
   * v0.3 §3.2 (request V3-14): a Program run's `report` text row holding its validated, masked
   * specs (`ProgramSpecsSchema` JSON), written before publish; null otherwise or once expired.
   */
  specsTextId: string | null;
  /**
   * v0.8 §6 (3.6, inv-80): the replay set of a `replay` run (`runs.replay_set_id`), null otherwise.
   * Replay runs are not `Run` records in wave A: the store keeps them apart until V8-1 and V8-10
   * land them (`ReplayStepRequest` in the service). Absent: null.
   */
  replaySetId?: string | null;
  /**
   * v0.3 §3.4 (lifecycle review M3): an onboarding run's `onboard_report` text row (the masked
   * report its control pull request was rendered from), reused when the run is redone after a crash.
   */
  onboardReportTextId?: string | null;
  /**
   * v1.x MAP: the cross-app leg this run is (`runs.cross_app_leg`, 1 to 6); null for every other
   * run. Absent: a record built before MAP (read as null).
   */
  crossAppLeg?: number | null;
  createdAt: Date;
  /**
   * v0.5 3.6: the latest auto-merge report (`runs.would_auto_merge`, `auto_merge_blockers`); null
   * before the tier was chosen. Report only (inv-43): nothing reads it to merge. Absent: a record
   * built before v0.5 (read as null).
   */
  wouldAutoMerge?: boolean | null;
  autoMergeBlockers?: AutoMergeBlocker[] | null;
  /**
   * v0.6 §6: how the run's harness was contained (`runs.containment`); null for a run before
   * v0.6 or before its first step. Absent: a record built before v0.6 (read as null).
   */
  containment?: Containment | null;
  /** v0.6 §6: requests the run's proxy denied (`runs.egress_denied`). Absent: read as 0. */
  egressDenied?: number;
  /**
   * v0.7 §6 (plan-v0.7 3.2, 3.3): fixed at the run's start (`setRunMeter`), null before it and on
   * `seat`. `meterMode` how calls are metered; `startClass` the class the service derived;
   * `budgetUsd` the run's `maxBudgetUsd`; `callCap` count mode's `2 × maxTurns`. Absent: a record
   * built before v0.7 (read as null).
   */
  meterMode?: MeterMode | null;
  startClass?: StartClass | null;
  budgetUsd?: number | null;
  callCap?: number | null;
  /**
   * v0.7: the stored sum of the run's priced calls (`runs.spend_usd`, only grows; inv-58) and its
   * admitted-and-recorded calls (`runs.calls`). Absent: read as 0.
   */
  spendUsd?: number;
  calls?: number;
  /**
   * v0.7 (count mode): the harness-reported dollars, evidence from inside the sandbox
   * (`runs.reported_usd`); never part of `spendUsd`. Null when none was reported.
   */
  reportedUsd?: number | null;
  /** v0.7 (3.3): when `mayStart` held the queued run for the month; null when not budget-queued. */
  budgetQueuedAt?: Date | null;
  /**
   * GH-104: why the run's verify did not finish (`runs.verify_incomplete`), set while the run is
   * parked in its review wait with tier `full-review`; null otherwise. Absent: read as null.
   */
  verifyIncomplete?: VerifyIncompleteCause | null;
  /**
   * GH-104: the run's `wallMs` at which an owner action restarted its time budget
   * (`runs.budget_from_ms`); null: the budget counts from the start of the run. Absent: read as null.
   */
  budgetFromMs?: number | null;
}

/**
 * A passed takeover check of the owner's `factory start` (v0.2 review M1 kept under OAuth): a
 * `session.takeover` run-log row. The `/session` brief read honours it until `expiresAt`, for
 * `ownerId` only, while the item is `failed` or `cancelled` and `runId` is its latest run, itself
 * `failed` or `cancelled`.
 */
export interface TakeoverMarker {
  workItemId: string;
  runId: string;
  ownerId: number;
  expiresAt: Date;
  recordedAt: Date;
}

export interface RunStep {
  id: string;
  /** Null for triage (decision 23: triage has no run row). */
  runId: string | null;
  workItemId: string;
  seq: number;
  kind: RunStepKind;
  state: StepState;
  exitCode: number | null;
  turns: number | null;
  reportedCostUsd: number | null;
  commitSha: string | null;
  /** SHA-256 hex of the step's MCP run token; null for triage. */
  mcpTokenHash: string | null;
  startedAt: Date;
  endedAt: Date | null;
  /**
   * v0.3 §3.3 (lifecycle review M1): the last time the service saw the step running (its
   * executor's heartbeat); null before the first beat. A step lost to a crash is charged its time
   * from `startedAt` to here, never the downtime after it.
   */
  seenAt?: Date | null;
  /**
   * v0.6 §6 (`store.setStepSandbox`): the step's sandbox handle ID, its proxy handle ID and the
   * sandbox adapter's name, for the reaper and restart recovery; null until set or for a step
   * with no sandbox. Absent: a record built before v0.6 (read as null).
   */
  sandboxId?: string | null;
  proxyId?: string | null;
  adapter?: string | null;
  /**
   * Decision 93: the sandbox slot the step held (1 to 4; one Lima VM each in local mode). Absent: a
   * record built before decision 93 (read as 1).
   */
  slot?: number;
  /**
   * The `report` text row of what the step reported (masked); null when none was stored or once the
   * 30-day wipe deleted it, so a pointer does not prove a readable text: read `store.listStepReports`.
   * Absent: null. For later steps of the run only, and for the context browser: no door but the
   * `contextFiles` and `contextFile` actions (`cli` and `console` only) shows it, and no status or log.
   */
  reportTextId?: string | null;
}

/** A step's stored report, read through the step that points to it (`store.listStepReports`). */
export interface StepReportText {
  stepId: string;
  seq: number;
  kind: RunStepKind;
  /** Masked text, as `setStepReport` got it. */
  body: string;
}

/**
 * A step's stored report with its run and dates, for the context browser (`store.listAppStepReports`).
 * `key` is the run's item key; `createdAt` and `expiresAt` are the text row's.
 */
export interface AppStepReportText extends StepReportText {
  runId: string;
  key: string;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * The pipeline screen (`store.appStepStats`): one app's steps grouped by what the store records of
 * them. `inRun` false: a step with no run (triage, a session review); `agent` is the run's
 * (`runs.agent`) only where it tells a stage apart: `core:sre` on a build or fix step (an event
 * run's) and the agent of a `scan` step; null otherwise and with no run. `started`: steps that started at
 * or after `since`; `running`: running now (whenever they started); `medianMs`: the median duration of
 * the window's ended steps (null: none); `recent`: the states of the last steps (the window's and the
 * running ones), oldest first.
 */
export interface AppStepStatsGroup {
  kind: RunStepKind;
  inRun: boolean;
  agent: string | null;
  started: number;
  running: number;
  medianMs: number | null;
  recent: StepState[];
}

/** `store.appStepStats`: the groups, and the app's runs waiting on review now (`waiting`, `review`). */
export interface AppStepStats {
  groups: AppStepStatsGroup[];
  reviewWaits: number;
}

export interface RunText {
  id: string;
  kind: RunTextKind;
  /** Masked text. */
  body: string;
  expiresAt: Date;
}

export interface FactoryState {
  controlRepo: Repo | null;
  appliedCommit: string | null;
  lastFailedCommit: string | null;
  paused: boolean;
  /** A code: `owner`, `kill-all`, or a start-up reason. Never free text. */
  pauseReason: string | null;
  /** Tier → model ID. Write-once per tier (§9). */
  modelMap: Record<string, string>;
  /**
   * v0.8 §6 (3.1, inv-82): the last passed `factory-admin restore --check`; null until one has, and
   * until then no lane but `session` starts (`install-incomplete`). Absent: read as null.
   */
  restoreCheckedAt?: Date | null;
  /** v0.8 §6: when the last nightly dump reached the `DumpStore`; null before the first. */
  lastDumpAt?: Date | null;
  /**
   * v0.8 (request ahead-v08-ops 4): the last dump's name and its row counts per table, counted in
   * the dump's own snapshot; the restore check compares a restore against them. Null with `lastDumpAt`.
   */
  lastDumpName?: string | null;
  lastDumpCounts?: Readonly<Record<string, number>> | null;
  /**
   * v0.8 §6 (3.6, OP-2; decision 63): the last release offered to this install, and when
   * (`patch.stale` counts from it): the image digest the update bot's open pull request pins, as the
   * service read it through the forge (a release name `<n>.<n>.<n>` stays valid).
   */
  lastOfferedRelease?: string | null;
  offeredAt?: Date | null;
  /**
   * plan-ofs WP7a (§7.4): present only when the applied tree is OFS (absent on every legacy install,
   * whose `paused` is the flag alone, as before). There `paused` is the **effective** pause: the
   * emergency flag OR the applied code's `x-asf.operations.paused`; `pauseReason` is the flag's code,
   * or `code` when only the code holds the stop.
   */
  operations?: FactoryOperationsState;
}

/** plan-ofs WP7a (§7.4): the two halves of an OFS install's stop, as the store holds them. */
export interface FactoryOperationsState {
  /** The emergency flag (`factory_state.paused`), set by `pause` and `kill --all`. */
  emergency: boolean;
  /** The applied code says `operations.paused` (anything but an absent or false value is paused). */
  codePaused: boolean;
  /** The applied code's `operations.pausedApps`. */
  codePausedApps: readonly string[];
}

export interface AppCheck {
  app: string;
  checkName: string;
  /** Tree SHA of `.github` at the protected head the check ran against. */
  treeSha: string;
  result: 'pass' | 'fail';
  /** `file:line rule fix` items for a failure. */
  details: { file: string; line: number | null; rule: string; fix: string }[];
  at: Date;
}

/** Fields of a run fixed when it is created (accept or retry). */
export interface NewRun {
  workItemId: string;
  briefId: string;
  app: string;
  lane: Lane;
  agent: string;
  trigger: RunTrigger;
  route: ModelRouteName;
  /** `seat, uncounted` on `seat`; null on a key route (v0.7). */
  spendNote: SpendNote | null;
  isolationDelivered: string;
  egressDelivered: string;
  harnessType: string;
  harnessVersion: string;
  modelTier: string;
  modelId: string;
  factoryCommit: string;
  appCommit: string;
  branch: string;
  /**
   * v0.8 agentic defence (plan-v0.8-security §4, review B4): the run's start class, written at
   * insert (`insertRun`, `acceptBrief`, `acceptEventBrief`, the launch), so the claim can order by
   * it. Derived by the service (`startClassOf`), never by a run.
   */
  startClass: StartClass;
}

/** Step-end facts written by `finishStep`; mirrors the `step.ended` event. */
export interface StepEnd {
  state: Exclude<StepState, 'running'>;
  exitCode: number | null;
  timedOut: boolean;
  turns: number | null;
  reportedCostUsd: number | null;
  permissionDenials: number;
  errorCode: HarnessErrorCode | null;
  wallMs: number;
}

// ---- v0.7 (plan-v0.7 §5, §6): model calls, the month, leases ----

/**
 * One model call as the meter stores it (`model_calls`, insert-only; inv-58). Keyed by
 * `(stepId, seq)`: `seq` comes from `Meter.admit`, so a replayed record counts once. `runId` null:
 * triage. `micros` the price in micro-dollars, computed once with the row in force (`priceRef`:
 * `<model-map commit>:<model>`), never recomputed; `priced` false in count mode and for a lost
 * count. `drift` the proxy ended the call because the answer came from another model or provider.
 */
export interface NewModelCall {
  runId: string | null;
  stepId: string;
  seq: number;
  model: string | null;
  provider: string | null;
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  micros: bigint;
  priced: boolean;
  priceRef: string;
  drift: boolean;
}

export interface ModelCall extends NewModelCall {
  at: Date;
}

/** `setRunMeter`'s input: fixed once at the run's start (inv-67). */
export interface RunMeter {
  meterMode: MeterMode;
  startClass: StartClass;
  /** `limits.maxBudgetUsd`; null in count mode only if none is configured (a key route needs it, V7-5). */
  budgetUsd: number | null;
  /** `2 × maxTurns` in count mode; null in usage mode. */
  callCap: number | null;
}

/**
 * The month's sums (3.3), UTC calendar month of `at`, triage included, in micro-dollars: `micros`
 * from `model_calls.usd` (usage mode), `reportedMicros` from `runs.reported_usd` (count mode:
 * "reported, not counted"), and `dayMicros` the UTC day of `at` from `model_calls`.
 */
export interface MonthSpend {
  micros: bigint;
  reportedMicros: bigint;
  dayMicros: bigint;
}

/** A run waiting in the budget queue (3.3), for `resumeOrder` and the 14-day expiry. */
export interface BudgetQueuedRun {
  runId: string;
  workItemId: string;
  startClass: StartClass;
  /** When a level-holder accepted the brief; null when nobody did. */
  acceptedAt: Date | null;
  queuedAt: Date;
}

/** One credential lease (`credential_leases`): names only, never a value (identity 7, 9). */
export interface CredentialLease {
  id: string;
  runId: string | null;
  stepId: string;
  /** The SDS secret name. */
  name: string;
  host: string;
  issuedAt: Date;
  endedAt: Date | null;
}

/** v1.x MAP: one `cross_app_legs` row. */
export interface CrossAppLeg {
  workItemId: string;
  /** 1-based, phase order then app order; fixed at accept. */
  seq: number;
  phase: CrossAppPhase;
  /** Sorted; all in `repo`. */
  apps: string[];
  repo: Repo;
  state: LegState;
  runId: string | null;
  prNumber: number | null;
}
