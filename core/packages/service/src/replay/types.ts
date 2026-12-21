// The replay module's ports (plan-v0.8 3.6, §5, §6; V8-10). The data shapes, the store queries and
// the step's replay form are V8-0's (`@asf/api` `launch.ts`, `launch-store.ts`; `context.ts`
// `ReplayStepRequest`), the planning and scoring rules `@asf/release`'s. What is left here is the
// narrowing this module takes of them, and the four facts wiring (V8-14) hands it.
import type { Readable } from 'node:stream';
import {
  ACTIONS,
  type ActionInput,
  type StoredReplaySet as ApiStoredReplaySet,
  type PersonLevel,
  type Store,
} from '@asf/api';
import type { ReplayPlan } from '@asf/release';
import type { Caller, People, ReplayStepRequest, RunStepResult } from '../context.js';

export type {
  NewReplayRun,
  ReplayCandidateRow,
  ReplayEndReason,
  ReplayOutcome,
  ReplayRunnerFacts,
  ReplayView,
  ReplayWait,
  ServiceExclusion,
  StoredReplayResult,
} from '@asf/api';
export type { ReplayStepRequest } from '../context.js';

/** plan-v0.8 §5: the `RUN_TRIGGERS` value of a replay run. */
export const REPLAY_TRIGGER = 'replay' as const;

/** The `replay {runner, set?}` action's input (the catalogue's own schema). */
export const ReplayInputSchema = ACTIONS.replay.input;
export type ReplayInput = ActionInput<'replay'>;

/**
 * A stored set as this module reads it: the store keeps the whole `ReplayPlan` (`replay_sets.plan`;
 * api names only `ReplayPlanRecord`'s four fields); every read is re-hashed (`replaySetId`) before
 * anything runs, so an edited row ends the set `set-changed`.
 */
export type StoredReplaySet = ApiStoredReplaySet<ReplayPlan>;

type ReplayQueries =
  | 'replayCandidates'
  | 'putReplaySet'
  | 'endReplaySet'
  | 'createReplayRun'
  | 'replayRunsOf'
  | 'endReplayRun'
  | 'putReplayResult'
  | 'replayResults';

/** What replay reads and writes of the store: v0.7's methods it uses and V8-0's replay queries. */
export type ReplayStore = Pick<Store, 'listRuns' | 'getBrief' | 'spendOf' | 'withSandboxSlot' | ReplayQueries> & {
  getReplaySet(setId: string): Promise<StoredReplaySet | null>;
  /** Sets not ended, oldest first (normally zero or one per runner). */
  openReplaySets(): Promise<StoredReplaySet[]>;
};

/** The store as replay reads it: the stored plan is the whole `ReplayPlan` (re-hashed on every read). */
export function replayStoreOf(store: Pick<Store, keyof ReplayStore>): ReplayStore {
  return store as unknown as ReplayStore;
}

/** `StepExecutor.runStep` on the replay form only (V8-9 builds it; the context's executor takes it). */
export interface ReplayExecutor {
  runStep(i: ReplayStepRequest): Promise<RunStepResult>;
}

/** The caller's level, read now from the forge (decision 60); null for a non-member or a forge error (inv-78). */
export interface ReplayPeople {
  levelOf(caller: Caller): Promise<PersonLevel | null>;
}

/**
 * `ReplayPeople` over V8-8's `People`, for the acting person (v0.8 security review 1): a caller the
 * door bound to a person (`Caller.person`) holds the level the door read for this very call; a call
 * with no person (the owner's door token) is read again with `authorize(owner, 'replay')` (Ship).
 */
export function replayPeopleOf(people: Pick<People, 'authorize'>): ReplayPeople {
  return {
    async levelOf(caller) {
      if (caller.person) return caller.person.level;
      const a = await people.authorize(caller.owner.id, 'replay');
      return a.ok ? a.person.level : null;
    },
  };
}

// ---- what wiring (V8-14) hands the replay module ----

/** The pack's fixed build sentence for a run of `agent` (the locked pack's `stdin.build`). */
export type ReplayStdin = (agent: string) => Promise<string>;

/**
 * The app's repo. Decision 61: no stored test command; the grader runs the locked pack's `detect`
 * and `baseline` steps on the graded tree, as onboarding step 2 ran them.
 */
export interface ReplayAppFacts {
  readonly repo: { readonly owner: string; readonly name: string };
}

/** Decision 61: the locked pack's onboarding scripts the grader runs (`detect`, then `baseline`). */
export interface ReplayScripts {
  readonly detect: string;
  readonly baseline: string;
}

/** The locked pack's `detect` and `baseline` (`CorePack.onboardScripts`); throws when there is no lock. */
export type ReplayScriptsSource = () => Promise<ReplayScripts>;

/** The checkout reader (`Publisher.checkout`): a read of the mirror, never a forge write. */
export type ReplayCheckout = (i: {
  repo: { owner: string; name: string };
  commit: string;
  deny: readonly string[];
}) => Promise<Readable>;
