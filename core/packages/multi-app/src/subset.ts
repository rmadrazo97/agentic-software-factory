// The spec side of MAP's switch (plan-v1.x MAP "Seam, switch"): three subset rows move from
// `refused` to `enforced`, each with the narrowing below, written in the shape of
// `spec/src/subset-table.ts` (`SubsetValue` → `Narrowing`) so the contracts agent can paste them in.
// The types are structural copies: this package imports `@asf/api` only, so spec can import it.
//
// What stays as is: `areas[].apps` (enforced since v0.1; guardrails already refuses an unknown
// name), `mergeTiers.autoMerge.apps` (report-only, inv-43; guardrails refuses an unknown name),
// and the duplicate-root refusal (`guardrail.app-repo-duplicate`, which `appRootKey` makes
// blind to a trailing `/`).
import { appRootProblem, environmentProblem } from './apps.js';
import { READER_WILDCARD } from './contract.js';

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

/** The three rows that replace today's `refused` rows. */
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

/** The duplicate-root key guardrails should use: repo as today, root without a trailing `/`. */
export function appRootKey(repo: string, path: string | undefined): string {
  const r = repo
    .toLowerCase()
    .replace(/\.git$/u, '')
    .replace(/\/$/u, '');
  return `${r}\u0000${(path ?? '').replace(/\/$/u, '')}`;
}
