// The store port (C3). Service-internal: implemented by @asf/store (WP-1), used by the service
// modules through `ServiceContext.store` (WP-10..14). Doors never use it. It lives in `api`
// only because `store` depends on `api` alone and must be able to `implements Store`.
//
// Invariants every implementation holds:
// - Every state change (item or run) and its `run_log` row commit in one transaction (runtime 8).
//   Methods that move state take the actor and write the log row themselves.
// - A move not allowed by ITEM_TRANSITIONS / RUN_TRANSITIONS, or from a state other than the
//   caller's expected `from`, throws `StoreConflictError` and changes nothing.
// - `run_log` is append-only: the service role has INSERT and SELECT only.
// - Every `data` is validated with `parseLogEntry` before insert.
// - No method takes or returns a secret (tokens are hashed by the caller).
import type { Actor, LogEntryInput, RunLogEntry } from './events.js';
import type { Repo } from './ids.js';
import type {
  AppCheck,
  Brief,
  FactoryState,
  NewRun,
  Run,
  RunStep,
  StepEnd,
  TakeoverMarker,
  WorkItem,
} from './records.js';
import type { ItemState, Lane, RunReason, RunStartFrom, RunState, RunTextKind, Tier, WaitKind } from './states.js';
import type { BriefBody, DraftBrief, StepKind } from './steps.js';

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
> & { tier?: Tier | null; fixSteps?: number };

export interface StoreQueries {
  // ---- work items ----
  /**
   * Creates an item in `created` with a new key (`ASF-<n>`, from a sequence), stores the masked
   * request text in `run_text` (kind `request`), and logs `item.created`.
   */
  createWorkItem(i: {
    app: string;
    requesterId: number;
    requesterLogin: string;
    maskedRequestText: string;
    textExpiresAt: Date;
    actor: Actor;
  }): Promise<WorkItem>;
  getWorkItem(id: string): Promise<WorkItem | null>;
  getWorkItemByKey(key: string): Promise<WorkItem | null>;
  /** Newest first. */
  listWorkItems(f: { states?: readonly ItemState[]; app?: string; limit?: number }): Promise<WorkItem[]>;
  moveItem(id: string, m: ItemMove): Promise<WorkItem>;
  setItemRoute(id: string, route: WorkItem['route']): Promise<void>;

  // ---- briefs ----
  /**
   * Stores a draft (masked, validated) as the next version, marks older drafts `superseded`,
   * moves the item `created → triaged` and logs `brief.drafted`. One transaction.
   */
  insertDraftBrief(i: {
    workItemId: string;
    body: DraftBrief;
    sha256: string;
    expiresAt: Date;
    actor: Actor;
  }): Promise<Brief>;
  getBrief(id: string): Promise<Brief | null>;
  /** Highest version, any status. */
  getLatestBrief(workItemId: string): Promise<Brief | null>;
  getAcceptedBrief(workItemId: string): Promise<Brief | null>;
  /**
   * Accept: the brief must be the latest `draft`, at `version`, with `sha256`, unexpired. Marks it
   * `accepted`, creates the run (`queued`), moves the item `triaged → queued`, logs
   * `brief.accepted`, `run.created` and both transitions. One transaction. At most one accepted
   * brief per item. v0.2: `run.created` carries `startFrom` and `sessionPr` (see `RunStart`).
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
    } & RunStart,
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
   * sets `claimed_by/claimed_at/expires_at`, logs `run.claimed`. The run stays `queued` until the
   * start checks pass and the caller moves it to `running`. Two workers never claim one row.
   */
  claimNextRun(i: { workerId: string; now: Date; leaseMs: number }): Promise<Run | null>;
  /** Clears the claim (start checks failed; the run stays queued). No-op if another worker holds it. */
  releaseClaim(runId: string, workerId: string): Promise<void>;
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
    workItemId: string;
    kind: StepKind;
    mcpTokenHash: string | null;
    /** v0.2: the reviewed head of a run-less `verify` step; omit otherwise. */
    commitSha?: string;
    /** v0.3 §3.5: the core pack the step runs with (a locked commit, or `builtin`); logged on `step.started`. */
    pack?: string;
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
  getStep(id: string): Promise<RunStep | null>;
  listSteps(f: { runId?: string; workItemId?: string }): Promise<RunStep[]>;
  /** The one `running` step, if any (the sandbox slot allows at most one). */
  getRunningStep(): Promise<RunStep | null>;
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
  /** Stores masked text; returns its id. */
  putText(kind: RunTextKind, maskedBody: string, expiresAt: Date): Promise<string>;
  /** Null when absent or expired. */
  getText(id: string): Promise<string | null>;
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
   * `triaged`, route `onboard`, with the canonical repo URL (`https://github.com/<owner>/<name>`)
   * as its request text (the onboarding run reads its repo back from there) and `brief` as draft
   * version 1. Logs `item.created`, `brief.drafted` and the transition. One transaction.
   */
  createOnboardItem(i: {
    app: string;
    repoUrl: string;
    requesterId: number;
    requesterLogin: string;
    brief: BriefBody;
    sha256: string;
    expiresAt: Date;
    textExpiresAt: Date;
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
   * `session.takeover` run-log row for the item and run, actor `owner:<ownerId>@cli`. In one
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

  // ---- run log ----
  appendLog(entry: LogEntryInput): Promise<number>;
  /** Ascending by id. `afterId` pages forward (for `status --watch` and door polling). */
  listLog(f: { workItemId?: string; runId?: string; afterId?: number; limit?: number }): Promise<RunLogEntry[]>;
}

export interface Store extends StoreQueries {
  /** Runs `fn` in one transaction. Calls on `q` join it; a nested `tx` joins the outer one. */
  tx<T>(fn: (q: StoreQueries) => Promise<T>): Promise<T>;
  /**
   * Holds the `sandbox-slot` advisory lock (on its own connection) while `fn` runs. Every step,
   * triage included, runs inside it. With `wait: false`, returns `{ acquired: false }` at once
   * when another holder has it.
   */
  withSandboxSlot<T>(
    fn: () => Promise<T>,
    opts: { wait: boolean },
  ): Promise<{ acquired: true; value: T } | { acquired: false }>;
  /** `SELECT 1` for health. */
  ping(): Promise<void>;
  close(): Promise<void>;
}
