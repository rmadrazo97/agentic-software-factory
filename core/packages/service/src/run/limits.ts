// Time and count bounds of a run (plan §12 "Limits", invariant 8). Pure.
import { type EffectiveConfig, type Run, STEP_LIMITS } from '@asf/api';
import { defaultDailyRunCap } from '../config.js';
import type { ServiceContext } from '../context.js';

const MINUTE_MS = 60_000;
const KIB = 1024;
/** GH-104 spec 2: a diff up to this size gets verify's base turns. */
const VERIFY_BASE_DIFF_BYTES = 32 * KIB;
/** GH-104 spec 2: each started step of this size above the base adds `VERIFY_TURNS_PER_STEP` turns. */
const VERIFY_STEP_DIFF_BYTES = 16 * KIB;
const VERIFY_TURNS_PER_STEP = 5;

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

/**
 * GH-104 spec 2: verify's turns for a diff of `diffBytes` UTF-8 bytes (the diff given to verify,
 * after the `diffBytes` cut). `STEP_LIMITS.verifyTurns` up to 32 KiB, plus 5 for each started 16 KiB
 * above it; never above `STEP_LIMITS.verifyTurnsMax` nor the Policy ceiling, never below
 * `STEP_LIMITS.verifyTurns`. Always an integer from `verifyTurns` to `verifyTurnsMax`.
 */
export function verifyTurnsFor(diffBytes: number, config: EffectiveConfig): number {
  const over = Math.max(0, diffBytes - VERIFY_BASE_DIFF_BYTES);
  const grown = STEP_LIMITS.verifyTurns + Math.ceil(over / VERIFY_STEP_DIFF_BYTES) * VERIFY_TURNS_PER_STEP;
  const capped = Math.min(grown, STEP_LIMITS.verifyTurnsMax, config.policy.ceilings.maxTurns);
  return Math.max(STEP_LIMITS.verifyTurns, Math.floor(capped));
}

/** Changes in progress the request lane allows each app: `maxOpenPRs`, never above the ceiling. */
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

/**
 * plan-ofs WP7a (§7.1a): the daily run cap in force. On an OFS install it is the applied code's
 * `x-asf.operations.dailyRunCap`, taking effect at apply (absent: the mode's default, as start
 * gives); on a legacy install the service config's, as before.
 */
export function dailyRunCapOf(ctx: Pick<ServiceContext, 'config' | 'factory'>): number {
  const ops = ctx.factory.operations?.() ?? null;
  if (ops === null) return ctx.config.dailyRunCap;
  return typeof ops.dailyRunCap === 'number' ? ops.dailyRunCap : defaultDailyRunCap(ctx.config.deploy?.mode);
}
