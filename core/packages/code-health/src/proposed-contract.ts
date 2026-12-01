// The contract pieces of plan-v0.5 §5 this package needs. V5-0 moved them to `@asf/api` (request
// ahead-v05-health §1 to §3), so this file re-exports them; the rest of the package is unchanged.
// `AutoMergeReport` and `TierDecision` are the service's (`service/src/context.ts`); they are
// mirrored here, structurally equal, to keep this package below the service.
import type { AutoMergeBlocker, Tier, TierReason } from '@asf/api';

export {
  AUTO_MERGE_BLOCKERS,
  AUTO_MERGE_MODE,
  type AutoMergeBlocker,
  CODE_HEALTH_STATUS,
  DEPENDENCY_MANIFEST_PATHS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  ITEM_ORIGINS,
  type ItemOrigin,
} from '@asf/api';

/** service `context.ts`: the result of `Gates.autoMergeReport`. `would` holds only with no blocker. */
export interface AutoMergeReport {
  would: boolean;
  blockers: AutoMergeBlocker[];
}

/** service `context.ts`: the tier decision. Mirrored here to keep this package below the service. */
export interface TierDecision {
  tier: Tier;
  reasons: TierReason[];
}
