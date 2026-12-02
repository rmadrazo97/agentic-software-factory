// Write scope (onboarding §6 "Write: only the work item's apps"). A run publishes to one repo; a
// changed path is in scope only when it belongs to one of the run's apps (the deepest app root
// holding it). Anything else is publish check `outside-app`: no pull request is opened or updated.
// A shared root file of a monorepo (its lockfile) belongs to no app: to change it, the client
// declares the repo root as an app and the item names it.
//
// With no `path` anywhere (every install before MAP) the run's one app owns every path, so the
// check never fires (inv-X-1).
import type { Repo } from '@asf/api';
import { appRelative, appsInRepo, ownership } from './apps.js';
import type { MapConfig } from './contract.js';

/** Changed repo paths outside every one of `runApps`' roots, in input order. */
export function outsideAppHits(
  config: Pick<MapConfig, 'apps'>,
  repo: Repo,
  runApps: readonly string[],
  changed: readonly string[],
): string[] {
  const apps = appsInRepo(config, repo);
  return changed.filter((p) => {
    const o = ownership(p, apps);
    return !(o.kind === 'app' && runApps.includes(o.name));
  });
}

/**
 * `files` (repo paths) that belong to `app`, made relative to its root: what the app's policy
 * paths (`areas[].paths`, `autoMerge.paths`) are matched against.
 */
export function filesOfApp(
  config: Pick<MapConfig, 'apps'>,
  repo: Repo,
  app: string,
  files: readonly string[],
): string[] {
  const apps = appsInRepo(config, repo);
  const root = apps.find((a) => a.name === app)?.root;
  if (root === undefined) return [];
  const out: string[] = [];
  for (const f of files) {
    const o = ownership(f, apps);
    if (o.kind !== 'app' || o.name !== app) continue;
    const rel = appRelative(f, root);
    if (rel !== null) out.push(rel);
  }
  return out;
}
