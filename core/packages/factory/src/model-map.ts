// plan-ofs WP2b: a copy of the S/model-map.ts parts that outlive the legacy file: the effective model
// map and the write-once check (S12). `x-asf.models` is the legacy `models.yaml` minus `plan`, which
// is derived from `workerDefaults.harness.auth.source` (§5.5); `seat` (the extra-usage attestation)
// never reaches `EffectiveModels`. The legacy `loadModelMap` (it reads `.factory/models.yaml`) is not
// copied: the file is gone in profile 1.
// v0.7 (plan-v0.7 §5): `prices` and `monthlyBudgetUsd`, optional with `plan: api` (decision 59:
// budgets are record-only; dollars only where a price row is given) and ignored (left out of the
// effective map) with `plan: seat`; the route follows from provider and plan (model-route.ts).
import type { EffectiveModels, ModelPlan, ModelProvider } from '@asf/api';
import { pricesSchemaFor } from '@asf/api';
import type { FactoryDiagnostic } from './diagnostics.js';
import type { ModelMapV07 } from './model-route.js';
import { problem, quote } from './problems.js';

/** Where `x-asf.models.tiers` is written. */
export const MODELS_FILE = 'factory.yaml';

/** The api's `EffectiveModels`. */
export type EffectiveModelMap = EffectiveModels;

/** Thrown when a map the subset layer accepted does not fit the api's types: a bug, never input. */
export class ModelMapError extends Error {}

/**
 * Call only on a map the subset layer accepted (provider, plan and prices checked there). With
 * `plan: seat` the prices and the monthly cap are left out (ignored). With `plan: api` the price
 * rows are parsed by the api's own `pricesSchemaFor`, the service's rule set, so the two cannot
 * disagree: a map it refuses throws here rather than reaching a meter.
 */
export function toEffectiveModelMap(map: ModelMapV07): EffectiveModelMap {
  const provider = map.provider as ModelProvider;
  const plan = map.plan as ModelPlan;
  // Only the legacy keys: `x-asf.models.seat` never reaches the effective map.
  const out: EffectiveModelMap = { provider, plan, tiers: { ...map.tiers } };
  if (plan === 'seat') return out;
  if (map.prices !== undefined) {
    const parsed = pricesSchemaFor(provider).safeParse(map.prices);
    if (!parsed.success) throw new ModelMapError('validated model map has prices the api refuses');
    out.prices = structuredClone(parsed.data);
  }
  if (map.monthlyBudgetUsd !== undefined) out.monthlyBudgetUsd = map.monthlyBudgetUsd;
  return out;
}

/**
 * Write-once check for apply. `previous` must be every tier the service has ever applied
 * (`factory_state.model_map`); removing a tier is refused as well, so a removed tier can never
 * come back with another model ID.
 */
export function checkModelMap(
  previous: Readonly<Record<string, string>>,
  next: Readonly<Record<string, string>>,
  file: string = MODELS_FILE,
  line: number | null = null,
): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  for (const [tier, id] of Object.entries(previous)) {
    if (!Object.hasOwn(next, tier)) {
      out.push(
        problem(
          'model-map.tier-removed',
          file,
          line,
          `tier ${quote(tier)} was applied with model ${quote(id)} and is missing now; tier IDs are write-once`,
          `Restore ${quote(tier)}: ${quote(id)}; use a new tier name for another model.`,
        ),
      );
    } else if (next[tier] !== id) {
      out.push(
        problem(
          'model-map.tier-changed',
          file,
          line,
          `tier ${quote(tier)} changes from ${quote(id)} to ${quote(next[tier])}; tier IDs are write-once`,
          `Keep ${quote(id)} and add a new tier name for the new model.`,
        ),
      );
    }
  }
  return out;
}
