// v0.8 (plan-v0.8 §5 `store.ts`, §6): the store port's launch queries. `StoreQueries` extends this
// interface; @asf/store implements it (V8-1; wave A leaves placeholders that throw). Kept in its own
// file so the port's v0.7 and v0.8 additions do not interleave. Invariants (beside store.ts'):
// - `work_items` stays the one item table (no second one): `putItemRef` and `itemRef` are over it.
//   An item ref holds key, tracker ID, app, gate and event kind: no title, no text (inv-70).
// - `gated` is one-way in the database (inv-71): `putItemRef` never clears it.
// - Every stored actor is opaque from v0.8 on: `opaqueIdFor` creates the link row; `forgetPerson`
//   deletes it and leaves the text-free log rows (C7, 12 months).
// AU-1: the request origin `putItemRef` records.
import type { RequestOrigin } from './auto-accept.js';
import type { Actor } from './events.js';
import type { OwnerActivity } from './heartbeat.js';
import type { ReplayEndReason, ReplayOutcome } from './launch.js';
import type { EventKind, ItemOrigin, ItemState, Lane, MeterMode, ModelRouteName, RunState } from './states.js';

/** One item as `work_items` holds it for the tracker door: no title, no text (3.2). */
export interface ItemRef {
  workItemId: string;
  key: string;
  /** Null for a Ring 0 `ASF-n` item not yet exported to the tracker. */
  trackerId: string | null;
  /**
   * v0.8 correctness review 7: the tracker's own key (`work_items.tracker_key`) when it differs from
   * `key`: a mapped Ring 0 item keeps `ASF-n` as `key` and is `GH-n` in the tracker. Null: `key` is
   * the tracker's.
   */
  trackerKey: string | null;
  app: string;
  /** One-way (inv-71). */
  gated: boolean;
  eventKind: EventKind | null;
  /** The requester's opaque ID; null for an event item, an undecided agent item, or a forgotten person. */
  requester: string | null;
}

/** A tracker item the service records (a door's `create` answered, or the poll found it). */
export interface PutItemRef {
  key: string;
  trackerId: string;
  app: string;
  /** True for a polled item no level-holder created; true is kept for good. */
  gated: boolean;
  eventKind: EventKind | null;
  requester: string | null;
  /**
   * v0.8 (V8-14): the forge ID of the person a door created the item for (the configured owner),
   * kept as v0.1's items kept it so every requester check reads one field. Absent or null: a polled
   * item, an event item. Only a new row takes it; a gated item never has one.
   */
  requesterId?: number | null;
  /**
   * AU-1: who asked (`work_items.requester_kind`), set on a new row only. Absent or null: not
   * recorded (a rule never accepts such an item).
   */
  requestOrigin?: RequestOrigin | null;
  actor: Actor;
}

// ---- replay (3.6, inv-80; request ahead-v08-replay 4) ----

/**
 * One merged item as the store reads it for a replay set (`replayCandidates`): the newest merged
 * items of the window, with the run that merged them. `mergedFiles` is the merged change's changed
 * paths (the service picks the test files); `private` is the item's own flag.
 */
export interface ReplayCandidateRow {
  key: string;
  app: string;
  agent: string;
  mergedAt: Date | null;
  private: boolean;
  cancelled: boolean;
  /** The accepted brief the merging run read; null when there was none or it is gone. */
  briefId: string | null;
  /** `run.app_commit` of the merging run. */
  appCommit: string | null;
  /** The merge commit on the default branch. */
  mergeCommit: string | null;
  mergedFiles: string[];
}

/**
 * An item the service left out before planning: its app is no longer in the config, or it has no
 * build brief. (Decision 61: the grader runs the locked pack's `detect` and `baseline`, so no item is
 * left out for lack of a stored test command.)
 */
export interface ServiceExclusion {
  key: string;
  reason: 'unknown-app' | 'no-build-brief';
}

/**
 * The fixed plan as the store keeps it (`replay_sets.plan`, `release`'s `ReplayPlan`): the store
 * reads its set ID, runner, incumbent and time; the replay module re-derives and re-hashes the runs
 * on every read (`release`'s `checkReplayRun`), so an edited row never runs.
 */
export interface ReplayPlanRecord {
  readonly setId: string;
  readonly runner: string;
  readonly incumbent: string;
  readonly fixedAt: string;
}

/** The fixed set as stored (`replay_sets`). */
export interface StoredReplaySet<P extends ReplayPlanRecord = ReplayPlanRecord> {
  plan: P;
  serviceExcluded: ServiceExclusion[];
  endedAt: Date | null;
  ended: ReplayEndReason | null;
}

/** One graded run (`replay_results`). Written only by the service's grader (agents 4). */
export interface StoredReplayResult {
  setId: string;
  /** `ReplayRun.id`: `<set16>:<key>:<runner>:<n>`. Unique per set. */
  planRunId: string;
  /** The `runs` row of the replay run (trigger `replay`, no work item, no brief, no branch). */
  runId: string;
  key: string;
  runner: string;
  n: 1 | 2 | 3;
  outcome: ReplayOutcome;
  usd: number;
}

/**
 * A registered runner as the applied config resolves it (`default`, the candidate `next`; V8-2's
 * `runners.next`). Route, tier, model and harness are fixed per run as v0.7 fixes them.
 */
export interface ReplayRunnerFacts {
  name: string;
  route: ModelRouteName;
  modelTier: string;
  modelId: string;
  harness: { type: string; version: string };
  /** The meter mode a run of it gets (v0.7 `DeployConfig.meter.usage`). */
  meterMode: MeterMode;
  /** `limits.maxBudgetUsd` under `ceilings.maxBudgetUsd`: the replay's worst case per run. */
  maxBudgetUsd: number;
  /** The run's wall clock (`timeoutMinutes`). */
  timeoutMs: number;
}

/** The `runs` row of a replay run (§6: trigger `replay`, `replay_set_id`, no item, brief or branch). */
export interface NewReplayRun {
  setId: string;
  planRunId: string;
  app: string;
  agent: string;
  /** `development`: a replay re-runs build work, measured, never published. */
  lane: Lane;
  runner: ReplayRunnerFacts;
  appCommit: string;
  /** The applied configuration's commit, as a live run records it (`config.commit`; request V8-1 §2). */
  factoryCommit: string;
  /** What the sandbox delivers now (`Sandbox.delivers()`): a row never claims more than it knows. */
  isolationDelivered: string;
  egressDelivered: string;
}

/**
 * One item `factory-admin tracker export` looks at (Ring 0's migration, 3.2). `requestText` is the
 * item's stored, masked request text while the database still holds it: the export runs before
 * V8-14's `request_text_out` migration (which refuses to run until it has), so the words reach the
 * tracker before the service drops them; null after that migration, or once the text expired.
 */
export interface ExportCandidate {
  workItemId: string;
  key: string;
  app: string;
  origin: ItemOrigin;
  requesterId: number | null;
  private: boolean;
  trackerId: string | null;
  requestText: string | null;
}

/** `factory_state`'s operations columns (3.1, 3.6). Only the fields given change. */
export interface OpsStatePatch {
  restoreCheckedAt?: Date;
  /** A dump's three facts are set together (`factory_state_dump_triple`). */
  lastDump?: { at: Date; name: string; counts: Readonly<Record<string, number>> };
  /** Decision 63: a release name (`<n>.<n>.<n>`) or the offered image digest (`sha256:<64 hex>`). */
  lastOfferedRelease?: string;
  offeredAt?: Date;
}

export interface LaunchStore {
  /**
   * Ring 0 export (3.2; requests V8-1 §5, V8-4 §2): the open item `workItemId`, whose key is
   * `legacyKey`, is the tracker item `key` with `trackerId`. Set once; idempotent for the same
   * mapping, any other is a conflict (`StoreConflictError`) and writes nothing. The row keeps its
   * `ASF-n` key; `itemRef` answers to either key.
   */
  mapLegacyItem(i: { workItemId: string; legacyKey: string; key: string; trackerId: string }): Promise<void>;
  /**
   * Items in `states`, oldest first, as the export needs them (`ExportCandidate`). Reads only
   * columns both sides of V8-14's removal hold, so `factory-admin tracker export` runs before it.
   */
  exportCandidates(states: readonly ItemState[]): Promise<ExportCandidate[]>;
  /** The item with this key or (Ring 0 mapping) legacy key; null when none. */
  itemRef(key: string): Promise<ItemRef | null>;
  /** The item with this tracker ID; null when none. */
  itemRefByTrackerId(trackerId: string): Promise<ItemRef | null>;
  /**
   * Records a tracker item in `work_items` (state `created`, an `item.created` row) or, for a key
   * already recorded, returns it unchanged except that `gated: true` is kept. Never stores text.
   */
  putItemRef(i: PutItemRef): Promise<{ ref: ItemRef; created: boolean }>;
  /** The poll's cursor (`tracker_cursor`); null before the first poll. */
  trackerCursor(): Promise<string | null>;
  /** Moves the cursor; written in the same transaction as the poll's item rows. */
  setTrackerCursor(cursor: string): Promise<void>;
  /** Merged items with `merged_at >= since`, newest first, at most `limit` (3.6: 30 days). */
  replayCandidates(i: { since: Date; limit: number }): Promise<ReplayCandidateRow[]>;
  /** Stores a fixed set once (primary key `plan.setId`); `created` false if it exists. */
  putReplaySet(plan: ReplayPlanRecord, serviceExcluded: readonly ServiceExclusion[]): Promise<{ created: boolean }>;
  getReplaySet(setId: string): Promise<StoredReplaySet | null>;
  /** Sets not ended, oldest first (normally zero or one per runner). */
  openReplaySets(): Promise<StoredReplaySet[]>;
  /** Ends a set once; a set already ended keeps its first reason. */
  endReplaySet(setId: string, reason: ReplayEndReason, at: Date): Promise<void>;
  /**
   * Creates the replay run's `runs` row, state `running` (never queued, so no claim ever takes it),
   * `work_item_id`, `brief_id` and `branch` NULL; unique on (set, plan run ID): a repeat returns null.
   */
  createReplayRun(r: NewReplayRun): Promise<{ runId: string } | null>;
  /** The replay runs rows of a set: plan run ID, `runs.id` and state. */
  replayRunsOf(setId: string): Promise<{ planRunId: string; runId: string; state: RunState }[]>;
  /** Ends a replay run's row (`done` or `failed`, never `waiting`: there is no pull request). */
  endReplayRun(runId: string, state: 'done' | 'failed'): Promise<void>;
  /** Adds a result once (unique on set and plan run ID): `added` false on a repeat. */
  putReplayResult(r: StoredReplayResult): Promise<{ added: boolean }>;
  replayResults(setId: string): Promise<StoredReplayResult[]>;
  /**
   * Acts that keep an owner of `.factory/**` active since `since` (3.4, inv-75): merges with a
   * person actor and `brief.accepted` rows, as opaque IDs. Bots and the service never appear.
   */
  ownerActivity(since: Date): Promise<OwnerActivity[]>;
  /**
   * The opaque ID of `forgeId`, created on first use (one row per forge ID under concurrent first
   * use) with a `person.created` row in the same transaction (3.5: any level-holder, not only the
   * owner; v0.4's owner-only `opaqueId` stays until V8-14). Callers pass level-holders only, so a
   * refused stranger never gets an ID.
   */
  personId(forgeId: number): Promise<{ id: string; created: boolean }>;
  /** The forge ID behind an opaque ID; null once forgotten (or never known). Never creates. */
  forgeIdOf(opaqueId: string): Promise<number | null>;
  /**
   * The opaque ID `forgeId` already has; null when it has none (never linked, or forgotten). Never
   * creates and writes nothing, so a refusal can name a person the factory already knows without
   * giving a stranger an ID (inv-78; spec SA/RV SA-7).
   */
  knownPersonId(forgeId: number): Promise<string | null>;
  /**
   * `factory-admin forget <id>` (C7): deletes the `person_ids` row, clears that forge ID from
   * `work_items.requester_id` and `briefs.accepted_by` (V8-14), and writes `person.forgotten`
   * (actor `service`) in one transaction, so the opaque ID no longer names anyone and no forge ID
   * of the person stays in either table; text-free log rows stay their 12 months. False: no such
   * row, nothing written.
   */
  forgetPerson(opaqueId: string): Promise<boolean>;
  /** Sets `factory_state`'s operations columns (restore check, dump, offered release). */
  setOpsState(p: OpsStatePatch): Promise<void>;
}
