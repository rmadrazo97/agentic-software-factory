// The start-up check (inv-X-4): MAP switched on (any `path`, `environment` or `readers` set) and
// misconfigured fails closed and names itself. The spec layer refuses most of this at
// `validate`; this runs on the applied config again, so a config that slipped past (a pack combine
// bug, a hand-built config, a later rung) still stops the service with a `MAP:` line.
import { appRootProblem, environmentProblem, layoutProblems, repoKey } from './apps.js';
import { MAP_MODULE, type MapConfig, READER_MOUNT_CAPS, READER_WILDCARD } from './contract.js';
import { readableApps, readersWidening } from './readers.js';

export const MAP_CONFIG_PROBLEMS = [
  'duplicate-root',
  'bad-root',
  'bad-environment',
  'unknown-reader',
  'readers-widened',
  'readers-over-cap',
] as const;
export type MapConfigProblemCode = (typeof MAP_CONFIG_PROBLEMS)[number];

export interface MapConfigProblem {
  module: typeof MAP_MODULE;
  code: MapConfigProblemCode;
  app: string;
}

/** True when the config uses any MAP field: off means all three absent (plan-v1.x §1). */
export function multiAppOn(config: Pick<MapConfig, 'apps' | 'policy'>): boolean {
  return (
    Object.values(config.apps).some((a) => (a.path ?? null) !== null || (a.environment ?? null) !== null) ||
    Object.values(config.policy.apps).some((g) => g.readers !== undefined)
  );
}

/**
 * Every MAP problem in the applied config, sorted by app then code. `localApps` is the
 * `Policy.apps` the local (human-merged) policies combine to, before any pack policy: a grant in
 * the applied config beyond it is `readers-widened` (MAP-2).
 */
export function checkMultiApp(
  config: Pick<MapConfig, 'apps' | 'policy'>,
  localApps: Readonly<Record<string, { readers?: readonly string[] } | undefined>>,
): MapConfigProblem[] {
  const out: MapConfigProblem[] = [];
  const add = (code: MapConfigProblemCode, app: string) => out.push({ module: MAP_MODULE, code, app });
  for (const p of layoutProblems(config)) for (const app of p.apps) add('duplicate-root', app);
  for (const [name, a] of Object.entries(config.apps)) {
    if (a.path !== undefined && a.path !== null && appRootProblem(a.path) !== null) add('bad-root', name);
    if (a.environment !== undefined && a.environment !== null && environmentProblem(a.environment) !== null) {
      add('bad-environment', name);
    }
  }
  for (const [name, gate] of Object.entries(config.policy.apps)) {
    for (const r of gate.readers ?? []) {
      if (r !== READER_WILDCARD && (r === name || !Object.hasOwn(config.apps, r))) add('unknown-reader', name);
    }
  }
  for (const w of readersWidening(localApps, config.policy.apps)) add('readers-widened', w.app);
  for (const name of Object.keys(config.apps)) {
    const r = readableApps(config, [name]);
    if (!r.ok) continue;
    const own = repoKey((config.apps[name] as MapConfig['apps'][string]).repo);
    const mounts = r.apps.filter((x) => repoKey((config.apps[x] as MapConfig['apps'][string]).repo) !== own);
    if (mounts.length > READER_MOUNT_CAPS.maxReaders) add('readers-over-cap', name);
  }
  const seen = new Set<string>();
  return out
    .filter((p) => {
      const k = `${p.app}\n${p.code}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.app < b.app ? -1 : a.app > b.app ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** One fixed line per problem: the module, the code and the app name (config values only). */
export function formatMapProblem(p: MapConfigProblem): string {
  return `${p.module}: ${p.code} (app ${p.app})`;
}
