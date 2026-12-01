// Contract pieces that plan-v0.5 §5 puts in `@asf/api` and `service/src/context.ts` (wave V5-0).
// They do not exist there yet, so this build-ahead package defines them locally. The coordinator
// moves them at V5-0 (the exact diff is in `core/.build/requests/ahead-v05-health.md`); this file
// then re-exports from `@asf/api` and the rest of the package is unchanged.
import { NEVER_AUTO_MERGE_PATHS, type Tier, type TierReason } from '@asf/api';

/** api `states.ts`: the name of the ratchet's check run (code health §2). */
export const CODE_HEALTH_STATUS = 'code-health' as const;

/** api `states.ts`: the status the diff-coverage job posts (plan-v0.5 3.5). */
export const DIFF_COVERAGE_STATUS = 'diff-coverage' as const;

/**
 * api `states.ts`: report only. A constant with no config or flag behind it (plan-v0.5 3.6,
 * inv-43): nothing in the factory reads it to decide a merge.
 */
export const AUTO_MERGE_MODE = 'report-only' as const;

/** api `states.ts`: who created a work item (plan-v0.5 §6 `work_items.origin`). */
export const ITEM_ORIGINS = ['person', 'agent'] as const;
export type ItemOrigin = (typeof ITEM_ORIGINS)[number];

/**
 * api `states.ts`: why a change would not auto-merge. Ordered as `autoMergeReport` checks; the
 * report lists every one that applies, in this order.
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

/**
 * api `paths.ts`: dependency manifests and lockfiles. Security allows them to auto-merge only on
 * the `dependency-update` and `security-update` triggers, which do not exist yet, so the
 * `dependency-manifest` blocker is unconditional (plan-v0.5 3.6).
 *
 * It is the very list `NEVER_AUTO_MERGE_PATHS['dependency-manifest']` already holds, so the two
 * cannot drift. Note: the plan says v0.1's never-auto-merge list leaves manifests out; the built
 * v0.1 list holds them, so a manifest change is already full review by the tier. The blocker is
 * reported independently of the tier, so it still shows (and still blocks) if a later rung moves
 * manifests out of the never-auto-merge list for the update triggers.
 */
export const DEPENDENCY_MANIFEST_PATHS: readonly string[] = NEVER_AUTO_MERGE_PATHS['dependency-manifest'];

/** api `config.ts`: `EffectivePolicy.autoMerge` (plan-v0.5 §5). */
export interface EffectiveAutoMerge {
  /** App names. Null: the field was omitted, which the spec reads as every app. */
  apps: string[] | null;
  paths: string[];
  maxLines: number;
  require: string[];
}

/** service `context.ts`: the result of `Gates.autoMergeReport`. `would` holds only with no blocker. */
export interface AutoMergeReport {
  would: boolean;
  blockers: AutoMergeBlocker[];
}

/** service `context.ts` (exists today): the tier decision. Mirrored here to keep this package below the service. */
export interface TierDecision {
  tier: Tier;
  reasons: TierReason[];
}
