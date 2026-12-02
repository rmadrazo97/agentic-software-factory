// Readers (onboarding §6, MAP-1 and MAP-2).
//
// MAP-1: a run reads its own apps, plus the apps whose `Policy.apps.<name>.readers` list one of
// them (or `"*"`). Default: none. Nothing else is mounted.
// MAP-2: a pack cannot widen `readers`. The combine table's floor rule already drops a pack's
// readers where the local policy sets none; `combineReaders` below is the same rule made aware of
// `"*"` (a literal intersect turns `["*"]` ∩ `["web"]` into `[]`, safe but wrong), and
// `readersWidening` is the check run after the combine: any grant the local policies did not
// make is a start-up refusal (inv-X-4), whatever path produced it.
import { type MapConfig, READER_WILDCARD } from './contract.js';

/** True when `readers` lets a run on any of `runApps` read the app that lists it. */
export function grantsRead(readers: readonly string[] | undefined, runApps: readonly string[]): boolean {
  if (readers === undefined) return false;
  return readers.includes(READER_WILDCARD) || runApps.some((a) => readers.includes(a));
}

export type Readable =
  | { ok: true; apps: string[] }
  /** A run app with no `Factory.apps` entry: nothing is mounted at all. */
  | { ok: false; unknown: string[] };

/**
 * The apps a run on `runApps` may read besides its own, sorted (MAP-1). An app with no
 * `Policy.apps` entry, or an entry without `readers`, is read by nobody.
 */
export function readableApps(config: Pick<MapConfig, 'apps' | 'policy'>, runApps: readonly string[]): Readable {
  const unknown = runApps.filter((a) => !Object.hasOwn(config.apps, a));
  if (unknown.length > 0 || runApps.length === 0) return { ok: false, unknown };
  const apps = Object.keys(config.apps)
    .filter((name) => !runApps.includes(name))
    .filter((name) => {
      const gate = Object.hasOwn(config.policy.apps, name) ? config.policy.apps[name] : undefined;
      return grantsRead(gate?.readers, runApps);
    })
    .sort();
  return { ok: true, apps };
}

function dedupe(list: readonly string[]): string[] {
  return [...new Set(list)];
}

/**
 * The combine table's `intersect` for `readers`, aware of `"*"`: `"*"` ∩ X = X. Unset adds no
 * constraint.
 */
export function intersectReaders(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): string[] | undefined {
  if (a === undefined) return b === undefined ? undefined : dedupe(b);
  if (b === undefined) return dedupe(a);
  if (a.includes(READER_WILDCARD)) return dedupe(b);
  if (b.includes(READER_WILDCARD)) return dedupe(a);
  return dedupe(a.filter((x) => b.includes(x)));
}

/**
 * The floor rule for a pack policy's `readers` against the local result: where the local
 * policies set none, the pack's entry is dropped (a pack can narrow a list, never create one).
 */
export function combineReadersFloor(
  local: readonly string[] | undefined,
  pack: readonly string[] | undefined,
): string[] | undefined {
  return local === undefined ? undefined : intersectReaders(local, pack);
}

export interface ReadersWidening {
  /** The app whose `readers` grants more than the local policies did. */
  app: string;
  /** The grant no local policy made (`"*"` included). */
  reader: string;
}

/**
 * Every reader grant in `effective` that the local (human-merged) policies' combined `readers`
 * do not make (MAP-2). Empty on a correct combine; anything else fails the start-up check.
 */
export function readersWidening(
  local: Readonly<Record<string, { readers?: readonly string[] } | undefined>>,
  effective: Readonly<Record<string, { readers?: readonly string[] }>>,
): ReadersWidening[] {
  const out: ReadersWidening[] = [];
  for (const app of Object.keys(effective).sort()) {
    const granted = effective[app]?.readers ?? [];
    const base = Object.hasOwn(local, app) ? local[app]?.readers : undefined;
    for (const reader of granted) {
      const ok =
        base !== undefined && (base.includes(READER_WILDCARD) || (reader !== READER_WILDCARD && base.includes(reader)));
      if (!ok) out.push({ app, reader });
    }
  }
  return out;
}
