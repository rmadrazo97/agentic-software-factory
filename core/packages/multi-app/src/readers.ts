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

// The combine rules (`intersectReaders`, `combineReadersFloor`) and the check of record
// (`readersWidening`) live in `@asf/api` (`map-rules.ts`), so the spec layer reads them without
// loading this package (inv-X-2).
export {
  combineReadersFloor,
  intersectReaders,
  type ReadersWidening,
  readersWidening,
} from '@asf/api';
