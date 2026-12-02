// Campaign planning types (v1.x CMP). The `RecipeRunner` port and its request and result types moved
// to `@asf/seams` with the wave 1 contracts (V1x contracts design §3); they are re-exported here for
// this package's callers. These two stay here: they are planning inputs built from existing facts
// (no new `DeployConfig` key: absence is the switch, plan v1.x §8 call 4), not contracts.
export type {
  RecipeChange,
  RecipeRef,
  RecipeRunner,
  RecipeRunRequest,
  RecipeRunResult,
  ResolvedModule,
} from '@asf/seams';

/**
 * The facts that switch campaigns on, all from existing human-merged sources. Off unless configured:
 * with no attached `migrate` skill and no scan schedule, campaigns are off and nothing is planned.
 */
export interface CampaignSwitchInput {
  /** The `migrate` skill is attached to the accepting lane (pack lock + lane config). */
  migrateAttached: boolean;
  /** TRG's `DeployConfig.schedules[<scan lane>]`, a cron string; absent means no scan. */
  scanSchedule: string | undefined;
  /** `EffectivePolicy.approveMerge`: the one-click size bound, or null (everything full review). */
  approveMerge: { maxLines: number } | null;
  /** `EffectivePolicy.ceilings.maxOpenPRs`. */
  ceilingMaxOpenPRs: number;
}

/**
 * Owner call 10 (plan v1.x §8): either a `migrate` step may open several pull requests for one item
 * (the one service rule, `service/src/gates/sweep.ts`), or each run opens one and the item gets one
 * run per batch (decision 34 untouched). The planner supports both; the caller passes the one chosen.
 */
export type SweepMode = 'several-prs-per-run' | 'one-pr-per-run';
