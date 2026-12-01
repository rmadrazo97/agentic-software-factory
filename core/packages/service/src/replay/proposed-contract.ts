// Contract additions V8-10 (`service/src/replay/**`) needs from v0.8 wave A (V8-0), defined here
// because the api, seams, store and context in this tree are v0.7's. Each item names where
// plan-v0.8 §5 and §6 put it. The exact diff is in `core/.build/requests/ahead-v08-replay.md`; once
// V8-0 lands, this file is replaced by imports and `release-replay.ts` by `@asf/release`.

import type { Readable } from 'node:stream';
import type { BuildInput, MeterMode, ModelRouteName, Run, Store } from '@asf/api';
import { z } from 'zod';
import type { Caller, RunStepRequest, RunStepResult } from '../context.js';
import type { ReleaseLevel } from './proposed-ids.js';
import type { ReplayPlan, ReplayRun, ReplayTable } from './release-replay.js';

// ---- packages/api/src/states.ts ----

/** plan-v0.8 §5 `states.ts` (`LEVELS`, renamed) and `ids.ts` (`WorkItemKeySchema` widened). */
export { RELEASE_LEVELS, type ReleaseLevel, TrackerKeySchema } from './proposed-ids.js';

/** plan-v0.8 §5: `RUN_TRIGGERS` gains `replay` (and the three event kinds, not used here). */
export const REPLAY_TRIGGER = 'replay' as const;

/**
 * What a replay run's grade came to (ours; plan §6 says `passed boolean`). `infra`: a sandbox,
 * proxy or install failure, shown apart and never counted as a fail (agents "Scoring: replay").
 */
export const REPLAY_OUTCOMES = ['passed', 'failed', 'infra'] as const;
export type ReplayOutcome = (typeof REPLAY_OUTCOMES)[number];

/** Why a replay set stopped before every run had a result (ours). */
export const REPLAY_END_REASONS = ['scored', 'inputs-expired', 'set-changed', 'killed'] as const;
export type ReplayEndReason = (typeof REPLAY_END_REASONS)[number];

// ---- packages/api/src/actions.ts: `replay {runner}` ----

export const ReplayInputSchema = z
  .object({
    runner: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    /** Show this set instead of the runner's open (or a new) one. */
    set: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
export type ReplayInput = z.infer<typeof ReplayInputSchema>;

/**
 * The `replay` action's output. `planned`: the set is fixed and no run has a result yet; the
 * worst-case cost is the first line a door prints. `running`: some results are in; `waiting` says
 * why the next run has not started. `scored`: every run has a result and `table` is set. `ended`:
 * stopped early (`ended`), with the table of what was graded. Keys only: no title, no person.
 */
export interface ReplayView {
  readonly phase: 'planned' | 'running' | 'scored' | 'ended';
  readonly setId: string;
  readonly runner: string;
  readonly incumbent: string;
  readonly fixedAt: string;
  readonly items: number;
  readonly runs: number;
  readonly graded: number;
  readonly worstCaseUsd: number;
  readonly advisory: boolean;
  readonly tooFewItems: boolean;
  /** Counts per exclusion reason (planner's and the service's own, e.g. `no-test-command`). */
  readonly excluded: readonly { readonly reason: string; readonly count: number }[];
  readonly waiting: ReplayWait | null;
  readonly ended: Exclude<ReplayEndReason, 'scored'> | null;
  readonly table: ReplayTable | null;
}

/** Why the next replay run has not started. */
export type ReplayWait = 'paused' | 'live-work' | 'budget' | 'month-unknown' | 'unpriced' | 'runner-gone';

// ---- packages/api/src/store.ts (V8-1) ----

/**
 * One merged item as the store reads it for a replay set (`replayCandidates`): the newest merged
 * items of the window, with the run that merged them. `mergedFiles` is the merged change's changed
 * paths (the service picks the test files); `private` is the item's own flag.
 */
export interface ReplayCandidateRow {
  readonly key: string;
  readonly app: string;
  readonly agent: string;
  readonly mergedAt: Date | null;
  readonly private: boolean;
  readonly cancelled: boolean;
  /** The accepted brief the merging run read; null when there was none or it is gone. */
  readonly briefId: string | null;
  /** `run.app_commit` of the merging run. */
  readonly appCommit: string | null;
  /** The merge commit on the default branch. */
  readonly mergeCommit: string | null;
  readonly mergedFiles: readonly string[];
}

/** An item the service left out before planning (ours: the app has no baseline test command). */
export interface ServiceExclusion {
  readonly key: string;
  readonly reason: 'no-test-command' | 'no-build-brief';
}

/** The fixed set as stored (`replay_sets`): exactly what `replaySetId` hashes, plus the plan's reads. */
export interface StoredReplaySet {
  readonly plan: ReplayPlan;
  readonly serviceExcluded: readonly ServiceExclusion[];
  readonly endedAt: Date | null;
  readonly ended: ReplayEndReason | null;
}

/** One graded run (`replay_results`). Written only by the service's grader. */
export interface StoredReplayResult {
  readonly setId: string;
  /** `ReplayRun.id`: `<set16>:<key>:<runner>:<n>`. Unique per set. */
  readonly planRunId: string;
  /** The `runs` row of the replay run (trigger `replay`, no work item, no brief). */
  readonly runId: string;
  readonly key: string;
  readonly runner: string;
  readonly n: 1 | 2 | 3;
  readonly outcome: ReplayOutcome;
  readonly usd: number;
}

/** The `runs` row of a replay run (§6: trigger `replay`, `replay_set_id`, no item and no brief). */
export interface NewReplayRun {
  readonly setId: string;
  readonly planRunId: string;
  readonly app: string;
  readonly agent: string;
  readonly runner: ReplayRunnerFacts;
  readonly appCommit: string;
}

export interface ReplayStoreAdditions {
  /** Merged items with `merged_at >= since`, newest first, at most `limit`. */
  replayCandidates(i: { since: Date; limit: number }): Promise<ReplayCandidateRow[]>;
  /** Stores a fixed set once (`replay_sets`, primary key `setId`); `created` false if it exists. */
  putReplaySet(plan: ReplayPlan, serviceExcluded: readonly ServiceExclusion[]): Promise<{ created: boolean }>;
  getReplaySet(setId: string): Promise<StoredReplaySet | null>;
  /** Sets not ended, oldest first (normally zero or one per runner). */
  openReplaySets(): Promise<StoredReplaySet[]>;
  /** Ends a set once; a set already ended keeps its first reason. */
  endReplaySet(setId: string, reason: ReplayEndReason, at: Date): Promise<void>;
  /**
   * Creates the replay run's `runs` row, state `running`, `work_item_id` and `brief_id` NULL (the
   * migration's CHECK allows NULL only with trigger `replay`), unique on (set, plan run ID): a
   * second call for the same plan run returns `null`.
   */
  createReplayRun(r: NewReplayRun): Promise<{ runId: string } | null>;
  /** The replay runs rows of a set: plan run ID, `runs.id` and state. */
  replayRunsOf(setId: string): Promise<{ planRunId: string; runId: string; state: Run['state'] }[]>;
  /** Ends a replay run's row (`done` or `failed`, never `waiting`: there is no pull request). */
  endReplayRun(runId: string, state: 'done' | 'failed'): Promise<void>;
  /** Adds a result once (unique on set and plan run ID): `added` false on a repeat. */
  putReplayResult(r: StoredReplayResult): Promise<{ added: boolean }>;
  replayResults(setId: string): Promise<StoredReplayResult[]>;
}

/** What replay reads and writes of the store: v0.7's methods it uses, and §6's additions. */
export type ReplayStore = Pick<Store, 'listRuns' | 'getBrief' | 'spendOf' | 'withSandboxSlot'> & ReplayStoreAdditions;

// ---- packages/spec (V8-2): `runners.next` ----

/**
 * A registered runner as the applied config resolves it: the incumbent is `default`, a candidate
 * `next` (plan §4 `runners.next`). Route, tier and model are fixed per run as v0.7 fixes them.
 */
export interface ReplayRunnerFacts {
  readonly name: string;
  readonly route: ModelRouteName;
  readonly modelTier: string;
  readonly modelId: string;
  readonly harness: { readonly type: string; readonly version: string };
  /** The meter mode a run of it would get (`DeployConfig.meter.usage[provider]`, v0.7). */
  readonly meterMode: MeterMode;
  /** `limits.maxBudgetUsd` under `ceilings.maxBudgetUsd` (the replay's worst case per run). */
  readonly maxBudgetUsd: number;
  /** The run's wall clock (`timeoutMinutes`). */
  readonly timeoutMs: number;
}

// ---- service/src/context.ts: `RunStepRequest` gains the replay form ----

/**
 * The replay form of `RunStepRequest` (plan §5 last line). No work item, no publish, no `raise`, no
 * branch: `replay` is the planned `ReplayRun`, whose literals say so. The executor (V8-9, `run/**`)
 * must, for this form: read the run row named by `runId` (trigger `replay`), check
 * `checkReplayRun` again, mint a run token whose MCP tools exclude `raise`, check out
 * `replay.start.appCommit` minus `replay.deny` and the applied `dataBoundaries.deny`, and return the
 * worktree; it never calls `holdLive`, the publisher's `publishStep` or the forge.
 */
export interface ReplayStepRequest extends Omit<RunStepRequest, 'workItemId' | 'input' | 'kitFiles' | 'writeScope'> {
  readonly workItemId: null;
  readonly runId: string;
  readonly kind: 'build';
  readonly input: BuildInput;
  readonly replay: ReplayRun;
}

/** `StepExecutor.runStep` taking the replay form (V8-0 widens `RunStepRequest` to the union). */
export interface ReplayExecutor {
  runStep(i: ReplayStepRequest): Promise<RunStepResult>;
}

// ---- V8-8 people ----

/** The caller's level, read now from host teams; null for a non-member or a forge error (inv-78). */
export interface ReplayPeople {
  levelOf(caller: Caller): Promise<ReleaseLevel | null>;
}

// ---- what wiring (V8-14) hands the replay module ----

/** The pack's fixed build sentence for a run of `agent` (the locked pack's `stdin.build`). */
export type ReplayStdin = (agent: string) => Promise<string>;

/** The app's repo and its baseline test command (onboarding step 2, merged by a person); null: none. */
export interface ReplayAppFacts {
  readonly repo: { readonly owner: string; readonly name: string };
  readonly testCommand: string | null;
}

/** The checkout reader (`Publisher.checkout`): a read of the mirror, never a forge write. */
export type ReplayCheckout = (i: {
  repo: { owner: string; name: string };
  commit: string;
  deny: readonly string[];
}) => Promise<Readable>;
