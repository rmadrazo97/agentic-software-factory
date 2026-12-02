// What a run sees (MAP-1; plan-v1.x MAP "service/src/mounts.ts"). Pure: the service's checkout
// (publish/checkout.ts) asks these predicates per path, after its own deny, submodule and
// symlink rules, which still apply.
//
// - The run's own checkout is its repo at the run's commit, less the subtrees of other apps in
//   that repo that do not list a run app in `readers`. Files under no app root (a monorepo's root
//   manifest, its lockfile) are read by every app of the repo. A path two apps claim is nobody's.
// - Each readable app in another repo is a read-only folder `readers/<app>/` holding that app's
//   root at its protected head, less `dataBoundaries.deny` (as written and under each app root of
//   that repo: `denyInRepo`), harness configs and nested `.git`,
//   and less the subtrees of deeper apps there (each has its own mount if it grants the read).
// - No `path` and no `readers` anywhere (every install before MAP): the own checkout keeps every
//   path and there is no reader mount (inv-X-1).
import { FORBIDDEN_PATHS, matchAny, NEVER_AUTO_MERGE_PATHS, type Repo, rootedDeny } from '@asf/api';
import { appRelative, appsInRepo, ownership, repoKey } from './apps.js';
import {
  type MapConfig,
  type MapStartCheck,
  READER_MOUNT_CAPS,
  READERS_DIR_FROM_CWD,
  STEP_DIRS_V1X,
} from './contract.js';
import { readableApps } from './readers.js';

export interface ReaderMount {
  app: string;
  repo: Repo;
  /** The reader app's root in its repo (`''`: the repo root). */
  root: string;
  /** Where it lands, relative to the step folder. */
  dest: string;
  /** How the harness reaches it from its cwd (`worktree/`). */
  fromCwd: string;
  /** Always the reader repo's protected head: never a factory branch, never the run's commit. */
  ref: 'protected-head';
}

export type MountPlan =
  | {
      ok: true;
      repo: Repo;
      /** The run's own apps (the item's app, or a leg's apps), sorted. */
      runApps: string[];
      /** Readable apps of the same repo: kept in place in the checkout (read, never written). */
      inPlace: string[];
      readers: ReaderMount[];
    }
  | { ok: false; check: MapStartCheck; reason: 'unknown-app' | 'split-repo' | 'over-cap' };

/** The mounts of a run on `runApps` (MAP-1). Every run app must be in one repo. */
export function planMounts(config: Pick<MapConfig, 'apps' | 'policy'>, runApps: readonly string[]): MountPlan {
  const apps = [...new Set(runApps)].sort();
  const readable = readableApps(config, apps);
  if (!readable.ok) return { ok: false, check: 'cross-app-plan', reason: 'unknown-app' };
  const repoOf = (name: string): Repo => (config.apps[name] as { repo: Repo }).repo;
  if (new Set(apps.map((a) => repoKey(repoOf(a)))).size !== 1) {
    return { ok: false, check: 'cross-app-plan', reason: 'split-repo' };
  }
  const repo = repoOf(apps[0] as string);
  const inPlace: string[] = [];
  const readers: ReaderMount[] = [];
  for (const name of readable.apps) {
    const app = config.apps[name] as { repo: Repo; path?: string | null };
    if (repoKey(app.repo) === repoKey(repo)) {
      inPlace.push(name);
      continue;
    }
    readers.push({
      app: name,
      repo: app.repo,
      root: (app.path ?? '').replace(/\/$/u, ''),
      dest: `${STEP_DIRS_V1X.readers}/${name}`,
      fromCwd: `${READERS_DIR_FROM_CWD}/${name}`,
      ref: 'protected-head',
    });
  }
  if (readers.length > READER_MOUNT_CAPS.maxReaders) {
    return { ok: false, check: 'reader-unavailable', reason: 'over-cap' };
  }
  return { ok: true, repo, runApps: apps, inPlace, readers };
}

/**
 * `dataBoundaries.deny` as a checkout of `repo` reads it once apps have roots: each entry as
 * written (repo-relative, as v0.1) and under every app root of the repo (the docs' "relative to
 * the app root"). Both readings deny, so adding `path` never un-denies a path (security review
 * w23 finding 1).
 */
export function denyInRepo(config: Pick<MapConfig, 'apps' | 'policy'>, repo: Repo): string[] {
  return rootedDeny(
    config.policy.deny,
    appsInRepo(config, repo).map((a) => a.root),
  );
}

/**
 * Whether a repo path of the run's own repo is in its checkout. `deny` is `dataBoundaries.deny`
 * read by `denyInRepo`. An unsafe or ambiguous path is left out.
 */
export function ownCheckoutIncludes(
  config: Pick<MapConfig, 'apps' | 'policy'>,
  plan: Extract<MountPlan, { ok: true }>,
  path: string,
): boolean {
  if (matchAny(denyInRepo(config, plan.repo), path)) return false;
  const o = ownership(path, appsInRepo(config, plan.repo));
  if (o.kind === 'none') return true;
  if (o.kind !== 'app') return false;
  return plan.runApps.includes(o.name) || plan.inPlace.includes(o.name);
}

/**
 * Harness configs and the instruction files a harness loads on its own (`CLAUDE.md`, the
 * `AGENTS.override.md` overlay) never reach a reader mount, whatever the reader repo holds: a
 * reader is data. `AGENTS.md` and `context/` stay: they are what the reader is for (onboarding §7).
 */
const READER_DROP: readonly string[] = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  'AGENTS.override.md',
  ...NEVER_AUTO_MERGE_PATHS['harness-config'],
  ...FORBIDDEN_PATHS['harness-config'],
  ...FORBIDDEN_PATHS['nested-git'],
];

/**
 * Where a repo path of a reader app's repo lands, relative to the step folder
 * (`readers/<app>/<app-relative path>`), or null when it is left out: outside the reader's root,
 * under a deeper app's root, denied, a harness config, a nested `.git`, or unsafe.
 */
export function readerEntryPath(
  config: Pick<MapConfig, 'apps' | 'policy'>,
  mount: ReaderMount,
  path: string,
): string | null {
  if (matchAny(denyInRepo(config, mount.repo), path)) return null;
  const rel = appRelative(path, mount.root);
  if (rel === null) return null;
  if (matchAny(READER_DROP, path) || matchAny(READER_DROP, rel)) return null;
  const o = ownership(path, appsInRepo(config, mount.repo));
  if (o.kind !== 'app' || o.name !== mount.app) return null;
  return `${mount.dest}/${rel}`;
}
