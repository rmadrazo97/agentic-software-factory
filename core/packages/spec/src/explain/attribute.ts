// Where each value of the combined policy came from (v0.4 §3.3). The combine table itself is not
// re-implemented: the policy is combined again over every prefix of its sources (the built-in
// default, then each listed local policy, then each pack policy), with the same `combine` the
// service applies, and a value's origin is the last source that changed it or that states it.
import type { PolicySpec } from '@asf/api';
import { areaKey, combine } from '../combine/table.js';
import type { DocPath } from '../parse.js';
import type { ExplainOrigin } from './rows.js';

/** One combined input: its spec, and how to name a place in it (a file line, or `pack`). */
export interface PolicySource {
  readonly spec: PolicySpec;
  readonly origin: (docPath: DocPath) => ExplainOrigin;
}

/**
 * A segment of a policy path. Areas are a list the table merges by identity (apps and paths), so
 * an area is addressed by that identity, `{ area: key }`, never by its index in one file.
 */
export type PolicySeg = string | { readonly area: string };

interface Leaf {
  readonly value: unknown;
  /** The place in the source document (`['spec', ...]`), with the area's index in that file. */
  readonly docPath: DocPath;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A stable rendering for comparison: object keys sorted, so key order never reads as a change. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

function keyOf(segs: readonly PolicySeg[]): string {
  return segs.map((s) => (typeof s === 'string' ? s : `#area:${s.area}`)).join('\u0000');
}

/** Every node of a policy spec (containers too), keyed by its path; areas by identity. */
function flatten(spec: PolicySpec): Map<string, Leaf> {
  const out = new Map<string, Leaf>();
  const visit = (v: unknown, segs: readonly PolicySeg[], docPath: DocPath): void => {
    if (v === undefined) return;
    out.set(keyOf(segs), { value: v, docPath });
    if (segs.length === 1 && segs[0] === 'areas' && Array.isArray(v)) {
      v.forEach((area, i) => {
        visit(area, [...segs, { area: areaKey(area as Parameters<typeof areaKey>[0]) }], [...docPath, i]);
      });
      return;
    }
    if (isPlainObject(v)) {
      for (const [k, child] of Object.entries(v)) visit(child, [...segs, k], [...docPath, k]);
    }
  };
  for (const [k, v] of Object.entries(spec)) visit(v, [k], ['spec', k]);
  return out;
}

export interface AttributedPolicy {
  /** The combined policy: `combine`'s own result over every source. */
  readonly spec: PolicySpec;
  /** The origin of the value at `segs`, or null when the combined policy has none there. */
  origin(segs: readonly PolicySeg[]): ExplainOrigin | null;
}

/**
 * Combines `builtIn`, `local` and `packs` exactly as `SpecApi.combine` does, and attributes each
 * value. A local file that restates the built-in value is its origin (the file says so); a pack
 * that narrows a list or lowers a number is (origin `pack`).
 */
export function attributePolicy(
  builtIn: PolicySpec,
  local: readonly PolicySource[],
  packs: readonly PolicySpec[],
): AttributedPolicy {
  const localSpecs = local.map((s) => s.spec);
  const steps: PolicySpec[] = [combine({ builtIn, local: [], packs: [] })];
  for (let k = 1; k <= local.length; k++) steps.push(combine({ builtIn, local: localSpecs.slice(0, k), packs: [] }));
  for (let j = 1; j <= packs.length; j++) steps.push(combine({ builtIn, local: localSpecs, packs: packs.slice(0, j) }));
  const sources: (PolicySource | null)[] = [
    null,
    ...local,
    ...packs.map((spec): PolicySource => ({ spec, origin: () => 'pack' })),
  ];
  const stepLeaves = steps.map(flatten);
  const sourceLeaves = sources.map((s) => (s ? flatten(s.spec) : new Map<string, Leaf>()));
  const last = steps.length - 1;
  const final = stepLeaves[last] as Map<string, Leaf>;

  const placeIn = (s: number, segs: readonly PolicySeg[]): DocPath => {
    const own = sourceLeaves[s] as Map<string, Leaf>;
    // The deepest node of the path the source itself states (the line a reviewer would edit).
    for (let n = segs.length; n > 0; n--) {
      const leaf = own.get(keyOf(segs.slice(0, n)));
      if (leaf) return leaf.docPath;
    }
    return ['spec'];
  };

  return {
    spec: steps[last] as PolicySpec,
    origin(segs) {
      const key = keyOf(segs);
      const value = final.get(key);
      if (!value) return null;
      for (let s = last; s > 0; s--) {
        const cur = stepLeaves[s]?.get(key);
        const prev = stepLeaves[s - 1]?.get(key);
        const own = sourceLeaves[s]?.get(key);
        const changed = canon(cur?.value) !== canon(prev?.value);
        if (changed || (own && canon(own.value) === canon(value.value))) {
          return (sources[s] as PolicySource).origin(placeIn(s, segs));
        }
      }
      return 'built-in';
    },
  };
}
