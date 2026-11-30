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
import type { AppCheck, Brief, FactoryState, NewRun, Run, RunStep, StepEnd, WorkItem } from './records.js';
import type { ItemState, RunReason, RunState, RunTextKind, Tier, WaitKind } from './states.js';
import type { DraftBrief, StepKind } from './steps.js';

/** Thrown when an expected state, version or lock does not hold. Nothing was written. */
export class StoreConflictError extends Error {
  override readonly name = 'StoreConflictError';
  constructor(
    readonly code: 'state' | 'version' | 'sha' | 'unique' | 'not-found',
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
   * `waiting` with `waitKind: 'review'` (§8: the review wait expires after
   * `REVIEW_WAIT_EXPIRY_DAYS`); optional otherwise. Omitted or null clears it, so a claim lease
   * never reads as a review deadline.
   */
  expiresAt?: Date | null;
  actor: Actor;
  /**
   * Also move the run's item, in the same transaction (e.g. run `failed` → item `failed`).
   * The item's own `item.transition` row is written too.
   */
  item?: { from: ItemState | readonly ItemState[]; to: ItemState };
}

/** Non-state run fields the service fills in as the run goes. */
export type RunPatch = Partial<
  Pick<Run, 'harnessVersion' | 'appCommit' | 'branch' | 'headSha' | 'prNumber' | 'turns' | 'wallMs'>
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
   * brief per item.
   */
  acceptBrief(i: {
    briefId: string;
    version: number;
    sha256: string;
    acceptedBy: number;
    at: Date;
    run: Omit<NewRun, 'briefId' | 'trigger'>;
    actor: Actor;
  }): Promise<{ brief: Brief; run: Run }>;
  /** Drafts past `expires_at` whose item is still `triaged`. */
  listExpiredDrafts(now: Date): Promise<Brief[]>;

  // ---- runs ----
  /** `retry`: a new queued run from the item's accepted brief; item `failed → queued`. Logs `run.created`. */
  createRetryRun(i: { workItemId: string; run: Omit<NewRun, 'briefId' | 'trigger'>; actor: Actor }): Promise<Run>;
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
  moveRun(id: string, m: RunMove): Promise<Run>;
  updateRun(id: string, patch: RunPatch): Promise<Run>;
  /** Runs whose first step started at or after `since` (the daily run cap). */
  countRunsStartedSince(since: Date): Promise<number>;
  /** Runs of an app with a pull request and state `running` or `waiting` (lane `maxOpenPRs`). */
  countOpenRunPrs(app: string): Promise<number>;
  /**
   * Start-up recovery: every `running` step becomes `failed`, every `running` run becomes
   * `failed (interrupted)` and its item `failed`. Returns the runs moved.
   */
  failInterrupted(actor: Actor): Promise<Run[]>;

  // ---- steps ----
  /** Starts a step (`running`), seq = next for the item; logs `step.started`. `runId` null for triage. */
  startStep(i: {
    runId: string | null;
    workItemId: string;
    kind: StepKind;
    mcpTokenHash: string | null;
    actor: Actor;
  }): Promise<RunStep>;
  /** Ends a step; logs `step.ended` with the same facts. Refuses a step that is not `running`. */
  finishStep(id: string, end: StepEnd, actor: Actor): Promise<RunStep>;
  setStepCommit(id: string, commitSha: string): Promise<void>;
  getStep(id: string): Promise<RunStep | null>;
  listSteps(f: { runId?: string; workItemId?: string }): Promise<RunStep[]>;
  /** The one `running` step, if any (the sandbox slot allows at most one). */
  getRunningStep(): Promise<RunStep | null>;
  /** A `running` step whose token hash equals `hash` (MCP run tokens work only while running). */
  findRunningStepByTokenHash(hash: string): Promise<RunStep | null>;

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
