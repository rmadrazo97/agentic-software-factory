// The model map `.factory/models.yaml` (plan §9, decision D11): provider, plan and tier → model
// ID. Deployment config under an always-human path, read from the control repo's protected head.
// A tier's model ID is write-once: apply refuses a commit that changes or drops one.
import type { SpecProblem } from '@asf/api';
import type { ModelMap } from './generated/models.js';
import { decode, parseYaml } from './parse.js';
import { problem, quote, tidy } from './problems.js';
import { validateSchema } from './schemas.js';
import { checkSubset } from './subset.js';
import type { Tree } from './tree.js';

export const MODELS_FILE = '.factory/models.yaml';

export interface EffectiveModelMap {
  provider: 'anthropic';
  plan: 'seat';
  tiers: Record<string, string>;
}

export type ModelMapResult = { ok: true; models: EffectiveModelMap } | { ok: false; problems: SpecProblem[] };

/** Loads `.factory/models.yaml` alone: parse, schema and the v0.1 subset (provider, plan). */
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
  return { ok: true, models: toEffectiveModelMap(parsed.parsed.value as ModelMap) };
}

/** Call only on a map the subset layer accepted (provider and plan checked there). */
export function toEffectiveModelMap(map: ModelMap): EffectiveModelMap {
  return { provider: 'anthropic', plan: 'seat', tiers: { ...map.tiers } };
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

