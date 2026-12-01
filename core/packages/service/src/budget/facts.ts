// What the budget reads of the applied model map and the deployment config (plan-v0.7 3.2 to 3.4):
// the route a map selects, the meter mode per provider, and a run's meter facts fixed at its start
// (inv-67). Pure. The mode is never a run's or a pack's choice: only `DeployConfig.meter.usage`,
// set after spike T-1 passed for that provider, turns usage mode on; anything else is count mode.
import {
  type DeployConfig,
  type EffectiveConfig,
  type MeterMode,
  type ModelProvider,
  type ModelRouteName,
  type RunMeter,
  routeOf,
  STEP_LIMITS,
  type StartClass,
} from '@asf/api';
import type { Refusal } from '@asf/seams';
import { callCap } from './admit.js';

/** Usage mode only where deployment config says T-1 passed for the provider; else count mode. */
export function meterModeOf(deploy: DeployConfig | undefined, provider: ModelProvider): MeterMode {
  return deploy?.meter?.usage?.[provider] === true ? 'usage' : 'count';
}

/** The route the applied model map selects (`routeOf`); null when the pair names no route. */
export function configRoute(cfg: EffectiveConfig): ModelRouteName | null {
  return routeOf(cfg.models.provider, cfg.models.plan);
}

/** The line a person changes to raise the month (the 100% notice names it, plan 3.3). */
export const MONTH_LINE = '.factory/models.yaml: monthlyBudgetUsd';

/**
 * A run's meter facts at its start (`Store.setRunMeter`, inv-67), from the applied config: count
 * mode's cap `2 × maxTurns`, usage mode's `limits.maxBudgetUsd`. A key-route run needs
 * `limits.maxBudgetUsd` in either mode (fail closed: `run-budget-missing`).
 */
export function runMeterOf(
  cfg: EffectiveConfig,
  deploy: DeployConfig | undefined,
  startClass: StartClass,
): { ok: true; meter: RunMeter } | { ok: false; refusal: Refusal } {
  const budgetUsd = cfg.runner.limits?.maxBudgetUsd;
  if (budgetUsd === undefined) {
    return {
      ok: false,
      refusal: { rule: 'run-budget-missing', message: 'runner.limits.maxBudgetUsd is required on a key route.' },
    };
  }
  const meterMode = meterModeOf(deploy, cfg.models.provider);
  return {
    ok: true,
    meter: {
      meterMode,
      startClass,
      budgetUsd,
      callCap: meterMode === 'count' ? callCap(cfg.runner.maxTurns) : null,
    },
  };
}

/** Triage's caps (plan 3.2, ours): 2 × `triageTurns` calls in count mode, the runner's `maxBudgetUsd` in usage mode. */
export function triageCaps(cfg: EffectiveConfig): { callCap: number; maxBudgetUsd: number | null } {
  return { callCap: callCap(STEP_LIMITS.triageTurns), maxBudgetUsd: cfg.runner.limits?.maxBudgetUsd ?? null };
}
