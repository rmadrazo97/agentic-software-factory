// The fixed blueprint (plan-ofs §6.4, A3, WP3). Profile 1's blueprint is the union of the pinned
// packs' fragments (`x-asf/packs/<pack>/blueprint.yaml`): core supplies the root (`worker`,
// `start`), the pipeline and the core entry stages; an add-on supplies only entry stages. A tree's
// `blueprint` must equal that union structurally, or A3 reports `blueprint-differs`.
//
// The comparison ignores the inert text (stage `displayName`, `description`, `inputs`, `outputs`;
// gate `prompt`, `outputs`). It is order-sensitive for edge lists, gates and `compose`, and
// order-insensitive for stage keys (and for the keys of any other mapping). Values come in parsed:
// this package reads no YAML (rule `factory-npm-only-its-three`).
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** One pack's fragment, as parsed from its `blueprint.yaml`. */
export interface BlueprintFragment {
  readonly pack: string;
  readonly blueprint: unknown;
}

/** Stage fields that are text for people (§6.2): never compared. */
export const INERT_STAGE_KEYS = ['displayName', 'description', 'inputs', 'outputs'] as const;
/** Gate fields that are text for people (§6.2): never compared. */
export const INERT_GATE_KEYS = ['prompt', 'outputs'] as const;

export const BLUEPRINT_DIFFERS_FIX = "run `factory install --frozen`; profile 1's pipeline is fixed";

type Rec = Record<string, unknown>;

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every stage name an edge list (a string or `[{stage, when}]`) leads to, in order. */
function targets(to: unknown): string[] {
  if (typeof to === 'string') return [to];
  if (!Array.isArray(to)) return [];
  return to.flatMap((e) => (isRecord(e) && typeof e.stage === 'string' ? [e.stage] : []));
}

/**
 * The union of the fragments, in install's order: the root keys of the fragment that has them,
 * then the stages reachable from `start` in the fragments' order (the pipeline), then every other
 * stage by name (the entry stages). A stage named by two fragments, or a root given by none or by
 * two, is reported (`blueprint-differs`): the union is then not defined and nothing can equal it.
 */
export function blueprintUnion(fragments: readonly BlueprintFragment[]): {
  blueprint: Rec | null;
  diagnostics: FactoryDiagnostic[];
} {
  const out: FactoryDiagnostic[] = [];
  const at = (pack: string) => `x-asf/packs/${pack}/blueprint.yaml`;
  const roots = fragments.filter((f) => isRecord(f.blueprint) && ('worker' in f.blueprint || 'start' in f.blueprint));
  if (roots.length !== 1) {
    out.push(
      diag(
        'blueprint-differs',
        roots[1] ? at(roots[1].pack) : 'factory.yaml',
        `exactly one pinned pack must give the blueprint's root (worker, start); ${roots.length} do`,
        BLUEPRINT_DIFFERS_FIX,
        { path: 'blueprint' },
      ),
    );
  }
  const stages = new Map<string, unknown>();
  const order: string[] = [];
  for (const f of fragments) {
    const fs = isRecord(f.blueprint) && isRecord(f.blueprint.stages) ? f.blueprint.stages : {};
    for (const [name, stage] of Object.entries(fs)) {
      if (stages.has(name)) {
        out.push(
          diag(
            'blueprint-differs',
            at(f.pack),
            `stage \`${name}\` is given by two pinned packs`,
            BLUEPRINT_DIFFERS_FIX,
            {
              path: `blueprint.stages.${name}`,
            },
          ),
        );
        continue;
      }
      stages.set(name, stage);
      order.push(name);
    }
  }
  if (out.length > 0) return { blueprint: null, diagnostics: out };
  const root = roots[0]?.blueprint as Rec;
  // The pipeline: the stages reachable from `start`, in the fragments' own order.
  const reached = new Set<string>();
  const queue = targets(isRecord(root.start) ? root.start.to : undefined);
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (name === 'end' || reached.has(name) || !stages.has(name)) continue;
    reached.add(name);
    const stage = stages.get(name);
    queue.push(...targets(isRecord(stage) ? stage.to : undefined));
  }
  const pipeline = order.filter((n) => reached.has(n));
  const entries = order.filter((n) => !pipeline.includes(n)).sort();
  const union: Rec = { worker: root.worker, start: root.start, stages: {} };
  for (const name of [...pipeline, ...entries]) (union.stages as Rec)[name] = stages.get(name);
  return { blueprint: union, diagnostics: [] };
}

/**
 * The comparable form of a blueprint value: inert text dropped, every mapping's keys sorted, and
 * each `gates` mapping turned into its ordered list of `[name, gate]` (gate order counts). Arrays
 * keep their order (edge lists, `compose`).
 */
export function canonicalBlueprint(v: unknown, place: 'root' | 'stage' | 'gate' | 'other' = 'root'): unknown {
  if (Array.isArray(v)) return v.map((x) => canonicalBlueprint(x, 'other'));
  if (!isRecord(v)) return v;
  const drop: readonly string[] = place === 'stage' ? INERT_STAGE_KEYS : place === 'gate' ? INERT_GATE_KEYS : [];
  const out: Rec = {};
  for (const key of Object.keys(v).sort()) {
    if (drop.includes(key)) continue;
    const x = v[key];
    if (key === 'stages' && (place === 'root' || place === 'stage') && isRecord(x)) {
      const stages: Rec = {};
      for (const name of Object.keys(x).sort()) stages[name] = canonicalBlueprint(x[name], 'stage');
      out[key] = stages;
    } else if (key === 'gates' && place === 'stage' && isRecord(x)) {
      out[key] = Object.entries(x).map(([name, gate]) => [name, canonicalBlueprint(gate, 'gate')]);
    } else {
      out[key] = canonicalBlueprint(x, 'other');
    }
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A3: the tree's `blueprint` (from `factory.yaml`) against the union of the pinned packs'
 * fragments. One `blueprint-differs` per root key or stage that differs, is missing or is extra.
 */
export function checkBlueprint(i: {
  blueprint: unknown;
  fragments: readonly BlueprintFragment[];
  file?: string;
}): FactoryDiagnostic[] {
  const file = i.file ?? 'factory.yaml';
  const { blueprint: union, diagnostics } = blueprintUnion(i.fragments);
  if (!union) return diagnostics;
  const out: FactoryDiagnostic[] = [];
  const differs = (path: string, message: string) =>
    out.push(diag('blueprint-differs', file, message, BLUEPRINT_DIFFERS_FIX, { path }));
  const FROM = "the pinned packs' fragments";
  if (!isRecord(i.blueprint)) {
    differs('blueprint', `the blueprint is not a mapping; it must equal ${FROM}`);
    return out;
  }
  const want = canonicalBlueprint(union) as Rec;
  const got = canonicalBlueprint(i.blueprint) as Rec;
  for (const key of [...new Set([...Object.keys(want), ...Object.keys(got)])].sort()) {
    if (key === 'stages') continue;
    if (!same(want[key], got[key])) differs(`blueprint.${key}`, `the blueprint's \`${key}\` differs from ${FROM}`);
  }
  const ws = isRecord(want.stages) ? want.stages : {};
  const gs = isRecord(got.stages) ? got.stages : {};
  for (const name of [...new Set([...Object.keys(ws), ...Object.keys(gs)])].sort()) {
    const path = `blueprint.stages.${name}`;
    if (!(name in gs)) differs(path, `stage \`${name}\` of ${FROM} is missing`);
    else if (!(name in ws)) differs(path, `stage \`${name}\` is in none of ${FROM}`);
    else if (!same(ws[name], gs[name])) differs(path, `stage \`${name}\` differs from ${FROM}`);
  }
  return out;
}
