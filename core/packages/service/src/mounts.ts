// v1.x MAP (plan-v1.x §4 "MAP", wave 2 wiring): what a run of an app sees and may write when the
// applied configuration gives apps roots (`apps.<n>.path`) or readers (`Policy.apps.<n>.readers`).
// The service's one door to `@asf/multi-app` (dependency-cruiser C6): the checkout and publish
// (`publish/publisher.ts`), the executor's reader mounts, the tier (`gates/`, `review/verify.ts`)
// and apply's start-up check read MAP through these functions only.
//
// Off means the fields are absent (plan §1): with no `path`, `environment` or `readers` anywhere,
// every function here is a pass-through (no path left out, no reader mount, no `outside-app` hit,
// the service's own tier unchanged), so a default install serves exactly what it did (inv-X-1).
//
// - MAP-1: a run reads its own app, files under no app root of its repo (a monorepo's root
//   manifest), and the apps that list one of its apps in `readers`; nothing else is checked out.
//   An app of another repo that grants the read is a read-only folder `readers/<app>/` beside the
//   worktree, at that repo's protected head, less `dataBoundaries.deny` and harness configs.
// - Write scope: a changed path outside the run's app roots is publish check `outside-app`.
// - The tier: policy paths are matched relative to the app root, and the stricter of the run apps'
//   answers wins (`chooseAppTier`).
// - MAP-2: a pack cannot widen `readers` (spec's combine floor and `readersWidening` at validate).
import { type EffectiveConfig, pathSegments, type Repo, contextReviewScope as scopeForRoots } from '@asf/api';
import {
  appsInRepo,
  type ChooseTier,
  checkMultiApp,
  chooseAppTier,
  filesOfApp,
  formatMapProblem,
  grantsRead,
  MAP_MODULE,
  type MapStartCheck,
  multiAppOn,
  outsideAppHits,
  ownership,
  planMounts,
  READER_MOUNT_CAPS,
  type ReaderMount,
  readerEntryPath,
} from '@asf/multi-app';
import type { TierDecision } from './context.js';
import type { TierInput } from './gates/tier.js';

export { MAP_MODULE, READER_MOUNT_CAPS, type ReaderMount };

type MapView = Pick<EffectiveConfig, 'apps' | 'policy'>;

/** True when the configuration uses any MAP field (off: all absent). */
export function mapOn(config: MapView | null | undefined): boolean {
  return config != null && multiAppOn(config);
}

const sameRepo = (a: Repo, b: Repo): boolean =>
  a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();

/**
 * MAP-1: a predicate true for the repo paths of `repo` a run on `runApps` does not see (its own
 * checkout leaves them out, and export keeps them from the parent: never read as deleted). Null
 * when MAP is off or the repo holds no listed app. An app not listed yet (an onboarding run) owns
 * no path: it sees the files under no app root and the apps that grant it the read.
 */
export function appExclusion(
  config: MapView | null | undefined,
  repo: Repo,
  runApps: readonly string[],
): ((path: string) => boolean) | null {
  if (!config || !mapOn(config) || runApps.length === 0) return null;
  const apps = appsInRepo(config, repo);
  if (apps.length === 0) return null;
  return (path: string) => {
    const o = ownership(path, apps);
    if (o.kind === 'none') return false;
    if (o.kind !== 'app') return true; // ambiguous or unsafe: nobody's (fail closed)
    if (runApps.includes(o.name)) return false;
    const gate = Object.hasOwn(config.policy.apps, o.name) ? config.policy.apps[o.name] : undefined;
    return !grantsRead(gate?.readers, runApps);
  };
}

/**
 * Publish check `outside-app`: the changed repo paths outside every one of `runApps`' roots in
 * `repo`. Empty when MAP is off. An app not listed yet (an onboarding run) has no root: only a
 * path another app owns (or nobody can own) is outside.
 */
export function outsideAppPaths(
  config: MapView | null | undefined,
  repo: Repo,
  runApps: readonly string[],
  changed: readonly string[],
): string[] {
  if (!config || !mapOn(config)) return [];
  const apps = appsInRepo(config, repo);
  if (apps.length === 0) return [];
  const listed = runApps.filter((a) => Object.hasOwn(config.apps, a) && sameRepo(config.apps[a]?.repo as Repo, repo));
  if (listed.length === 0) return changed.filter((p) => ownership(p, apps).kind !== 'none');
  return outsideAppHits(config, repo, listed, changed);
}

export type ReaderMounts = { ok: true; mounts: ReaderMount[] } | { ok: false; check: MapStartCheck };

/**
 * MAP-1's reader mounts of a run on `runApps`: one per app in another repo whose `readers` grant
 * one of them. None when MAP is off or a run app is not listed (an onboarding run reads no other
 * repo). Over `READER_MOUNT_CAPS.maxReaders` is start check `reader-unavailable`.
 */
export function readerMountsOf(config: MapView | null | undefined, runApps: readonly string[]): ReaderMounts {
  if (!config || !mapOn(config) || runApps.length === 0) return { ok: true, mounts: [] };
  if (runApps.some((a) => !Object.hasOwn(config.apps, a))) return { ok: true, mounts: [] };
  const plan = planMounts(config, runApps);
  if (!plan.ok) return { ok: false, check: plan.check };
  return { ok: true, mounts: plan.readers };
}

/**
 * Where a repo path of a reader mount's repo lands inside the mount folder (`mount.dest`), or null
 * when it is left out (outside the reader's root, a deeper app's, denied, a harness config).
 */
export function readerEntry(config: MapView, mount: ReaderMount, path: string): string | null {
  const at = readerEntryPath(config, mount, path);
  if (at === null || !at.startsWith(`${mount.dest}/`)) return null;
  const rel = at.slice(mount.dest.length + 1);
  return pathSegments(rel) === null ? null : rel;
}

/**
 * The tier with app roots: each run app's files, relative to its root, through the service's own
 * `chooseTier`; the stricter answer wins, and a file outside the run's apps or on a never-auto-merge
 * path is full review. MAP off, or the app not listed: `choose` exactly.
 */
export function appTier(i: TierInput, choose: (i: TierInput) => TierDecision): TierDecision {
  const config = i.config;
  if (!config || !mapOn(config) || !Object.hasOwn(config.apps, i.app)) return choose(i);
  const repo = (config.apps[i.app] as { repo: Repo }).repo;
  return chooseAppTier({ ...i, repo, runApps: [i.app] }, choose as unknown as ChooseTier) as TierDecision;
}

/**
 * The files of `app` relative to its root (what its `areas[].paths` and `autoMerge.paths` mean).
 * MAP off or the app not listed: `files` unchanged.
 */
export function appRelativeFiles(
  config: MapView | null | undefined,
  app: string,
  files: readonly string[],
): readonly string[] {
  if (!config || !mapOn(config) || !Object.hasOwn(config.apps, app)) return files;
  return filesOfApp(config, (config.apps[app] as { repo: Repo }).repo, app, files);
}

/** True when `app` is listed and its repo is `repo` (several apps may share one repo with MAP). */
export function appIsInRepo(config: Pick<EffectiveConfig, 'apps'>, app: string, repo: Repo): boolean {
  return Object.hasOwn(config.apps, app) && sameRepo((config.apps[app] as { repo: Repo }).repo, repo);
}

/**
 * The context-review scope of `repo` (api `contextReviewScope`): the static scope plus the
 * `context/` folder of each app root there.
 */
export function contextReviewScopeOf(config: MapView, repo: Repo): string[] {
  return scopeForRoots(appsInRepo(config, repo).map((a) => a.root));
}

/**
 * inv-X-4: MAP switched on and misconfigured names itself. One fixed line per problem
 * (`MAP: <code> (app <name>)`); empty when MAP is off or sound. Apply refuses a version with any.
 * The local policies' readers are checked against a pack's at validate (`readersWidening`); here
 * the applied grants are the base.
 */
export function mapConfigProblems(config: MapView | null | undefined): string[] {
  if (!config || !mapOn(config)) return [];
  return checkMultiApp(config, config.policy.apps).map(formatMapProblem);
}
