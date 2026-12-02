// MAP's contract (plan-v1.x §4 "MAP"). The api half landed with the v1.x wave 2 contracts
// (V1x contracts design §4; request ahead-v1x-map §4 to §8) and is re-exported here; what stays
// local is the seams half (reader folder and caps, the cross-app tracker label and facts), which
// the MAP wiring pull request lands with its adapter changes, and the module's own names.
//
// Ours (marked *(ours)* in the request): the `readers/` step folder, the reader caps, leg states,
// the leg scheduler's phase gate, the cross-app label and `MAX_CROSS_APP_LEGS`.
import type { EffectiveConfig, PublishCheck, StartCheck, Tier, TierReason } from '@asf/api';

export {
  CROSS_APP_FLAGS,
  CROSS_APP_PHASES,
  type CrossAppFlag,
  type CrossAppLeg,
  type CrossAppPhase,
  type CrossAppPlan,
  CrossAppPlanSchema,
  LEG_STATES,
  type LegState,
  MAX_CROSS_APP_LEGS,
} from '@asf/api';

/** The module ID every MAP refusal and start-up problem carries (inv-X-4: names itself). */
export const MAP_MODULE = 'MAP';

// ---- api `config.ts` (landed): `EffectiveConfig.apps.*.{path, environment}`, `EffectivePolicy.apps.*.readers` ----

/** `Factory.apps.<name>` after the spec layer; `path`/`environment` absent or null read as v0.8. */
export type EffectiveAppV1x = EffectiveConfig['apps'][string];
/** `Policy.apps.<name>` after the combine; `readers` absent means none (MAP-2). */
export type EffectivePolicyAppV1x = EffectiveConfig['policy']['apps'][string];
/** The config MAP reads: api's `EffectiveConfig`, which carries the three fields since wave 2. */
export type MapConfig = EffectiveConfig;

/** `readers: ["*"]`: every app's runs may read this one (onboarding §6: shared context). */
export { READER_WILDCARD } from '@asf/api';

/**
 * The step folder gains `readers/<app>/`: one read-only folder per reader app in another repo.
 * It sits beside `worktree/`, never inside it, so nothing there is exported or published, and it
 * is no parent of the cwd, so no harness loads instructions from it. *(ours)*
 */
export const STEP_DIRS_V1X = { worktree: 'worktree', harness: 'harness', readers: 'readers' } as const;
export const READERS_DIR_FROM_CWD = '../readers';

/** *(ours)* At most this many reader mounts per run; each mount within `WORKTREE_TAR_CAPS`. */
export const READER_MOUNT_CAPS = { maxReaders: 8, maxTotalBytes: 400 * 1024 * 1024 } as const;

// ---- api `events.ts` (landed): the checks MAP writes, as subsets of api's lists ----

/** MAP's start checks (in `START_CHECKS`). */
export const MAP_START_CHECKS = [
  /** A reader app's protected head could not be read or checked out: the run does not start. */
  'reader-unavailable',
  /** `apps.<name>.environment` is missing or denied at the app commit, or the adapter cannot boot it. */
  'environment-missing',
  /** The leg's apps no longer match the config (an app removed, its repo moved, its trigger gone). */
  'cross-app-plan',
] as const satisfies readonly StartCheck[];
export type MapStartCheck = (typeof MAP_START_CHECKS)[number];

/** MAP's publish check (in `PUBLISH_CHECKS`): a change outside the run's app roots. */
export const MAP_PUBLISH_CHECKS = ['outside-app'] as const satisfies readonly PublishCheck[];
export type MapPublishCheck = (typeof MAP_PUBLISH_CHECKS)[number];

// ---- MAP's own ----

/** Why a cross-app plan is refused (at accept and again at each leg's start). */
export const CROSS_APP_PLAN_PROBLEMS = [
  'malformed',
  'not-cross-app',
  'too-many-legs',
  'unknown-app',
  'trigger-not-allowed',
  'split-repo-leg',
  'duplicate-leg',
  'duplicate-app',
  'contract-without-expand',
  'item-app-missing',
] as const;
export type CrossAppPlanProblem = (typeof CROSS_APP_PLAN_PROBLEMS)[number];

/** MAP's run-log rows (api `LOG_EVENTS`): `crossapp.planned`, `crossapp.leg`, `crossapp.flagged`. */
export const CROSS_APP_EVENT_NAMES = ['crossapp.planned', 'crossapp.leg', 'crossapp.flagged'] as const;

// ---- seams half (the MAP wiring pull request: `layout.ts`, `types.ts`) ----

/** The fixed label the service puts on a cross-app item's tracker issue. *(ours)* */
export const CROSS_APP_LABEL = 'factory:cross-app';

/**
 * v0.8's `ItemFacts` gains `crossApp`, and `Tracker` gains `setCrossApp`. There is still no
 * `complete` method: the service never completes an item (inv-73), and a cross-app item is not
 * completed by the release step either (decision 21): MAP-3.
 */
export interface ItemFactsV1x {
  key: string;
  status: 'open' | 'merged' | 'completed' | 'cancelled';
  crossApp: boolean;
}

/** What the release step (`packs/kit/ci/release-mark.mjs`) does for one deployed key. */
export type ReleaseMarkAction = 'complete' | 'comment' | 'none';

// ---- service/src/context.ts ----

/** `TierDecision` and the tier function's input, as the service has them today. */
export interface TierDecisionLike {
  tier: Tier;
  reasons: TierReason[];
}
export interface TierInputLike {
  app: string;
  pr: { files: readonly string[]; additions: number; deletions: number } | null;
  checks: readonly { name: string; status: string }[] | null;
  config: EffectiveConfig | null;
  diffTruncated: boolean;
  route?: unknown;
}
export type ChooseTier = (i: TierInputLike) => TierDecisionLike;
