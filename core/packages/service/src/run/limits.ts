// Time and count bounds of a run (plan §12 "Limits", invariant 8). Pure.
import type { EffectiveConfig, Run } from '@asf/api';

const MINUTE_MS = 60_000;

/** The run's wall-clock limit: `timeoutMinutes`, never above the Policy ceiling. */
export function runTimeoutMs(config: EffectiveConfig): number {
  return Math.min(config.runner.timeoutMinutes, config.policy.ceilings.timeoutMinutes) * MINUTE_MS;
}

/** What is left of the run's wall clock (summed over its steps). Zero or less: the limit is reached. */
export function remainingBudgetMs(run: Pick<Run, 'wallMs'>, config: EffectiveConfig): number {
  return runTimeoutMs(config) - run.wallMs;
}

/** `--max-turns` for build and fix: `limits.maxTurns`, never above the Policy ceiling. */
export function stepMaxTurns(config: EffectiveConfig): number {
  return Math.min(config.runner.maxTurns, config.policy.ceilings.maxTurns);
}

/** Open run pull requests the request lane allows: `maxOpenPRs`, never above the ceiling. */
export function laneOpenPrLimit(config: EffectiveConfig): number {
  return Math.min(config.lane.maxOpenPRs, config.policy.ceilings.maxOpenPRs);
}

/** Start of the UTC day of `now` (the daily run cap counts runs started since then). */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** The model ID the Runner's tier maps to; null when the tier is unmapped or not allowed. */
export function runnerModelId(config: EffectiveConfig): string | null {
  if (!config.policy.ceilings.models.includes(config.runner.model)) return null;
  return config.models.tiers[config.runner.model] ?? null;
}
