// v1.x MAP, the pure rules the spec layer and the service share (fix round `fix-map-cur`). They
// lived in `@asf/multi-app`, which made `spec` (and so every default start) load the MAP package:
// inv-X-2 says a v1.x module is reached only when it is on. Moved here unchanged; `@asf/multi-app`
// re-exports them, so its public surface is the same. The service loads `@asf/multi-app` itself
// by a dynamic `import()` only once an applied configuration sets a MAP field.
//
// Also here: how `dataBoundaries.deny` reads once apps have roots (`rootedDeny`, security review
// w23 finding 1) and the validate check that keeps a policy path written repo-relative from
// silently changing meaning when `path` is added (`policyPathUnderRoot`).
import { forbiddenClass, pathSegments } from './paths.js';

/** `readers: ["*"]`: every app's runs may read this one (onboarding §6: shared context). */
export const READER_WILDCARD = '*';

// ---- app roots ----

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

/** The duplicate-root key guardrails uses: repo as today, root without a trailing `/`. */
export function appRootKey(repo: string, path: string | undefined | null): string {
  const r = repo
    .toLowerCase()
    .replace(/\.git$/u, '')
    .replace(/\/$/u, '');
  return `${r}\u0000${(path ?? '').replace(/\/$/u, '')}`;
}

// ---- policy paths under app roots (docs/factory-as-code: "All paths are relative to the app root") ----

/** A policy glob as the matcher reads it: no leading `./` or `/`, no trailing `/`. */
function normalGlob(glob: string): string {
  let g = glob.startsWith('./') ? glob.slice(2) : glob;
  while (g.startsWith('/')) g = g.slice(1);
  if (g.endsWith('/')) g = g.slice(0, -1);
  return g;
}

/**
 * `dataBoundaries.deny` once apps have roots: each entry as written (repo-relative, as before
 * MAP) and the same entry under every app root of the repo (`<root>/<entry>`, the docs' reading).
 * Both readings hold, so adding `apps.<n>.path` never un-denies a path (fail closed). An entry
 * with no `/` already matches a segment at any depth, so it needs no rooted copy. No root (`''`
 * only, or none): the list unchanged.
 */
export function rootedDeny(deny: readonly string[], roots: readonly string[]): string[] {
  const out = [...deny];
  const seen = new Set(out);
  const clean = [...new Set(roots.map((r) => r.replace(/\/+$/u, '')).filter((r) => r !== ''))].sort();
  for (const entry of deny) {
    const g = normalGlob(entry);
    if (g === '' || !g.includes('/')) continue;
    for (const root of clean) {
      if (pathSegments(root) === null) continue;
      const rooted = `${root}/${g}`;
      if (!seen.has(rooted)) {
        seen.add(rooted);
        out.push(rooted);
      }
    }
  }
  return out;
}

/**
 * True when a policy path (`areas[].paths`, `mergeTiers.autoMerge.paths`) begins with the app
 * root it is read under: written repo-relative, it would silently stop matching once the app has
 * that root (it is read as `<root>/<root>/...`). Validate refuses it with the fix.
 */
export function policyPathUnderRoot(glob: string, root: string | null | undefined): boolean {
  const r = (root ?? '').replace(/\/+$/u, '');
  if (r === '') return false;
  const g = normalGlob(glob);
  return g === r || g.startsWith(`${r}/`);
}

// ---- readers (MAP-2: a pack cannot widen `readers`) ----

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

// ---- the subset rows (spec `subset-table.ts`) ----

type DocPathLike = readonly (string | number)[];

export interface SubsetValueLike {
  readonly value: unknown;
  readonly keys: readonly string[];
  readonly docPath: DocPathLike;
  readonly factory: { spec: { apps?: Record<string, { repo: string; path?: string }> } } | null;
}

export type NarrowingLike =
  | { readonly refuse: string; readonly fix?: string; readonly at?: DocPathLike }
  | { readonly inert: string }
  | null;

export interface SubsetRowLike {
  readonly path: string;
  readonly class: 'enforced';
  readonly reason: string;
  readonly narrow: (v: SubsetValueLike) => NarrowingLike;
}

/** `factory:spec.apps.*.path`: a plain relative folder outside the forbidden folders. */
export const appPathNarrow = (v: SubsetValueLike): NarrowingLike => {
  const why = appRootProblem(String(v.value));
  if (why === 'unsafe-path') {
    return { refuse: `app root ${String(v.value)} is not a plain relative folder`, fix: 'Use a path like apps/web.' };
  }
  if (why === 'forbidden-root') {
    return {
      refuse: `app root ${String(v.value)} is inside a folder no app may live in (.git, .github, .factory, .claude)`,
      fix: 'Point path at the app folder.',
    };
  }
  return null;
};

/** `factory:spec.apps.*.environment`: a devcontainer.json under the app root. */
export const appEnvironmentNarrow = (v: SubsetValueLike): NarrowingLike => {
  const why = environmentProblem(String(v.value));
  if (why === 'unsafe-path') {
    return {
      refuse: `environment ${String(v.value)} is not a plain relative file path`,
      fix: 'Use a path like .devcontainer/devcontainer.json.',
    };
  }
  if (why === 'not-devcontainer') {
    return {
      refuse: `environment ${String(v.value)} is not a devcontainer.json`,
      fix: 'Point environment at the devcontainer.json.',
    };
  }
  return null;
};

/**
 * `policy:spec.apps.*.readers`: `"*"` alone or app names; an app does not list itself (a run
 * always reads its own app); every name is a `factory.yaml` app (checked here when the tree has
 * a Factory manifest; guardrails checks it again across files).
 */
export const readersNarrow = (v: SubsetValueLike): NarrowingLike => {
  const list = v.value as string[];
  const self = v.keys[0];
  if (list.includes(READER_WILDCARD) && list.length > 1) {
    return { refuse: 'readers lists "*" with other names', fix: 'Keep "*" alone, or list the apps.' };
  }
  const apps = v.factory?.spec.apps;
  for (const [i, name] of list.entries()) {
    if (name === READER_WILDCARD) continue;
    if (name === self) {
      return {
        refuse: `app ${name} lists itself as a reader: a run always reads its own app`,
        fix: 'Remove it.',
        at: [i],
      };
    }
    if (apps !== undefined && !Object.hasOwn(apps, name)) {
      return {
        refuse: `reader ${name} is not an app in factory.yaml`,
        fix: 'List the app in factory.yaml or remove it.',
        at: [i],
      };
    }
  }
  return null;
};

const READS =
  'a run reads its own app and the apps that list it here (default none); each is a read-only mount at its protected head, less dataBoundaries.deny; a pack policy can narrow this list, never set or widen it';

/** MAP's three `enforced` subset rows (they replaced the wave 1 `refused` rows). */
export const MAP_SUBSET_ROWS: readonly SubsetRowLike[] = [
  {
    path: 'factory:spec.apps.*.path',
    class: 'enforced',
    reason:
      "the app root: the checkout leaves out other apps' roots that do not grant a read; a change must stay under the item's app roots (outside-app); policy paths are relative to it",
    narrow: appPathNarrow,
  },
  {
    path: 'factory:spec.apps.*.environment',
    class: 'enforced',
    reason:
      "the app's devcontainer.json, relative to its root, handed to the sandbox adapter; missing, denied or unsupported fails the start (environment-missing)",
    narrow: appEnvironmentNarrow,
  },
  { path: 'policy:spec.apps.*.readers', class: 'enforced', reason: READS, narrow: readersNarrow },
];
