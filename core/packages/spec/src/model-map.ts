// The model map `.factory/models.yaml` (plan §9, decision D11): provider, plan and tier → model
// ID. Deployment config under an always-human path, read from the control repo's protected head.
// A tier's model ID is write-once: apply refuses a commit that changes or drops one.
// v0.7 (plan-v0.7 §5): `prices` and `monthlyBudgetUsd`, optional with `plan: api` (decision 59:
// budgets are record-only; dollars only where a price row is given) and ignored (left out of the
// effective map) with `plan: seat`; the route follows from provider and plan (model-route.ts).
import type { EffectiveModels, ModelPlan, ModelProvider, SpecProblem } from '@asf/api';
import { pricesSchemaFor } from '@asf/api';
import type { ModelMapV07 } from './model-route.js';
import { decode, parseYaml } from './parse.js';
import { problem, quote, tidy } from './problems.js';
import { validateSchema } from './schemas.js';
import { checkSubset } from './subset.js';
import type { Tree } from './tree.js';

export const MODELS_FILE = '.factory/models.yaml';

/** The api's `EffectiveModels` (kept as a name for callers of v0.1). */
export type EffectiveModelMap = EffectiveModels;

export type ModelMapResult = { ok: true; models: EffectiveModelMap } | { ok: false; problems: SpecProblem[] };

/**
 * Loads `.factory/models.yaml` alone: parse, schema and the subset rows (provider, plan, tier IDs,
 * prices when given). Decision 59: a key route needs no prices or monthly cap (record-only).
 * The factory's budget fields are checked with the whole tree (`load`), not here.
 */
export function loadModelMap(bytes: Buffer | null, file: string = MODELS_FILE): ModelMapResult {
  if (bytes === null) {
    return {
      ok: false,
      problems: [
        problem('subset', 'required-in-v0.1', file, null, 'the model map is missing', 'Add provider, plan and tiers.'),
      ],
    };
  }
  const decoded = decode(file, bytes);
  if (!decoded.ok) return { ok: false, problems: decoded.problems };
  const parsed = parseYaml(file, decoded.text);
  if (!parsed.ok) return { ok: false, problems: parsed.problems };
  const schema = validateSchema('models', file, parsed.parsed);
  if (schema.length > 0) return { ok: false, problems: schema };
  const manifest = { path: file, kind: 'models' as const, fileName: null, parsed: parsed.parsed, body: null };
  const tree: Tree = {
    mode: 'factory',
    base: '',
    factory: null,
    models: manifest,
    lock: null,
    pack: null,
    policies: new Map(),
    agents: new Map(),
    skills: new Map(),
    manifests: [manifest],
  };
  const subset = checkSubset(tree);
  if (subset.problems.length > 0) return { ok: false, problems: tidy(subset.problems) };
  return { ok: true, models: toEffectiveModelMap(parsed.parsed.value as ModelMapV07) };
}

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
): SpecProblem[] {
  const out: SpecProblem[] = [];
  for (const [tier, id] of Object.entries(previous)) {
    if (!Object.hasOwn(next, tier)) {
      out.push(
        problem(
          'guardrails',
          'model-map.tier-removed',
          file,
          null,
          `tier ${quote(tier)} was applied with model ${quote(id)} and is missing now; tier IDs are write-once`,
          `Restore ${quote(tier)}: ${quote(id)}; use a new tier name for another model.`,
        ),
      );
    } else if (next[tier] !== id) {
      out.push(
        problem(
          'guardrails',
          'model-map.tier-changed',
          file,
          null,
          `tier ${quote(tier)} changes from ${quote(id)} to ${quote(next[tier])}; tier IDs are write-once`,
          `Keep ${quote(id)} and add a new tier name for the new model.`,
        ),
      );
    }
  }
  return out;
}
