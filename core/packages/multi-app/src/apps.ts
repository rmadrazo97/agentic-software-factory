// App roots (onboarding §5): `apps.<name>.path` makes an app a subfolder of its repo, and policy
// paths (`areas[].paths`, `mergeTiers.autoMerge.paths`) are relative to that root (§6). Several
// apps may share one repo; a repo path belongs to the app with the deepest root holding it.
// Absent `path` is the repo root, which is exactly what every rung before MAP does.
import { forbiddenClass, pathSegments, type Repo } from '@asf/api';
import type { EffectiveAppV1x, MapConfig } from './contract.js';

/** Repos compare case-insensitively, as the forge does. */
export function repoKey(repo: Repo): string {
  return `${repo.owner}/${repo.name}`.toLowerCase();
}

/** The app's root, repo-relative without a trailing `/`; `''` is the repo root. */
export function appRoot(app: Pick<EffectiveAppV1x, 'path'>): string {
  const p = app.path ?? '';
  return p.endsWith('/') ? p.slice(0, -1) : p;
}

/** True when the repo path `path` lies under `root` (`''` holds every path). */
export function isUnder(path: string, root: string): boolean {
  return root === '' || path.startsWith(`${root}/`);
}

/** `path` relative to `root`, or null when it is not under it (or is not a safe path). */
export function appRelative(path: string, root: string): string | null {
  if (pathSegments(path) === null) return null;
  if (root === '') return path;
  return isUnder(path, root) ? path.slice(root.length + 1) : null;
}

/** The repo path of an app-relative path. */
export function repoPath(rel: string, root: string): string {
  return root === '' ? rel : `${root}/${rel}`;
}

export interface RootedApp {
  name: string;
  root: string;
}

/** The apps of `config` in `repo`, with their roots, sorted by name. */
export function appsInRepo(config: Pick<MapConfig, 'apps'>, repo: Repo): RootedApp[] {
  const key = repoKey(repo);
  return Object.entries(config.apps)
    .filter(([, a]) => repoKey(a.repo) === key)
    .map(([name, a]) => ({ name, root: appRoot(a) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export type Ownership =
  | { kind: 'app'; name: string }
  /** Under no app root of the repo: a shared file (a monorepo's root manifest, its lockfile). */
  | { kind: 'none' }
  /** Two apps share the deepest root holding it: nobody's (fail closed; `validate` refuses it). */
  | { kind: 'ambiguous' }
  | { kind: 'unsafe' };

/** Who owns a repo path among `apps` (the apps of one repo): the app with the deepest root holding it. */
export function ownership(path: string, apps: readonly RootedApp[]): Ownership {
  if (pathSegments(path) === null) return { kind: 'unsafe' };
  let best: RootedApp[] = [];
  let depth = -1;
  for (const a of apps) {
    if (!isUnder(path, a.root)) continue;
    const d = a.root === '' ? 0 : a.root.split('/').length;
    if (d > depth) {
      best = [a];
      depth = d;
    } else if (d === depth) best.push(a);
  }
  if (best.length === 0) return { kind: 'none' };
  if (best.length > 1) return { kind: 'ambiguous' };
  return { kind: 'app', name: (best[0] as RootedApp).name };
}

export type AppRootProblem = 'unsafe-path' | 'forbidden-root';

/**
 * Why `path` cannot be an app root: not a plain relative path (`.`, `..`, empty segments,
 * backslash), or inside a folder no app can live in (`.git`, `.github`, `.factory`, `.claude`, ...).
 */
export function appRootProblem(path: string): AppRootProblem | null {
  const p = path.endsWith('/') ? path.slice(0, -1) : path;
  if (pathSegments(p) === null || p.includes('//')) return 'unsafe-path';
  if (forbiddenClass(p, []) !== null) return 'forbidden-root';
  return null;
}

export type EnvironmentProblem = 'unsafe-path' | 'not-devcontainer';

const DEVCONTAINER = /^\.?devcontainer\.json$/u;

/** Why `env` cannot be `apps.<name>.environment` (a devcontainer.json under the app root). */
export function environmentProblem(env: string): EnvironmentProblem | null {
  const segs = pathSegments(env);
  if (segs === null || env.endsWith('/')) return 'unsafe-path';
  return DEVCONTAINER.test(segs[segs.length - 1] as string) ? null : 'not-devcontainer';
}

/** The repo path of the app's environment file, or null when it has none. */
export function environmentRepoPath(app: EffectiveAppV1x): string | null {
  if (app.environment === undefined || app.environment === null) return null;
  return repoPath(app.environment, appRoot(app));
}

export interface LayoutProblem {
  code: 'duplicate-root';
  /** The apps sharing one repo and root, sorted. */
  apps: string[];
}

/** Two apps on the same repo and root: which one a path belongs to would be a guess. */
export function layoutProblems(config: Pick<MapConfig, 'apps'>): LayoutProblem[] {
  const groups = new Map<string, string[]>();
  for (const [name, a] of Object.entries(config.apps)) {
    const k = `${repoKey(a.repo)}\n${appRoot(a)}`;
    groups.set(k, [...(groups.get(k) ?? []), name]);
  }
  return [...groups.values()]
    .filter((names) => names.length > 1)
    .map((names) => ({ code: 'duplicate-root' as const, apps: [...names].sort() }));
}
