// Which paths the curator may touch (context "Shared context"; security 3; plan CUR).
// An allowlist, then every deny list the factory already has: the curator edits shared context
// files only, never instruction or settings files that steer agents or the factory.
import {
  ALWAYS_HUMAN_PATHS,
  FORBIDDEN_PATHS,
  forbiddenClass,
  hasHiddenPathCodePoint,
  isReservedNotePath,
  matchAny,
  matchGlob,
  NEVER_AUTO_MERGE_PATHS,
  type NeverAutoMergeClass,
  pathSegments,
  takeoverFoldedPaths,
} from '@asf/api';

const FORBIDDEN_ALL: readonly string[] = Object.values(FORBIDDEN_PATHS).flat();

export type TargetRefusal =
  /** Empty, absolute, `..`, backslash, or a hidden code point in the name. */
  | 'unsafe-path'
  /** A forbidden class (`.claude`, `.factory`, `.github`, CODEOWNERS, ...) or `dataBoundaries.deny`. */
  | 'forbidden-path'
  /** An always-human path. */
  | 'always-human-path'
  /** Skills, harness config, sandbox definitions, package-manager config, manifests. */
  | 'settings-path'
  /** Not a context file by the design's names (`AGENTS.md`, `context/**.md`). */
  | 'not-context'
  /** `context/decisions/**`: appended, never edited; a new decision supersedes. */
  | 'decision-record'
  /** A name only the service writes (`isReservedNotePath`): `context/recent/**`, `context/decisions/<key>-<n>.md`. */
  | 'service-note';

const DEFINITION_FOLDERS = ['skills', 'agents', '.agents'];

/** Root files whose removal is never a small edit. */
export const FIXED_CONTEXT_FILES = ['AGENTS.md', 'context/system-map.md', 'context/glossary.md'] as const;

/**
 * True for a fixed context file at the repo root or at an app root (v1.x MAP, fix round: an app
 * root's `AGENTS.md` is that app's main instruction file, never an orphan to remove).
 */
export function isFixedContextFile(path: string, appRoots: readonly string[]): boolean {
  const fixed = FIXED_CONTEXT_FILES as readonly string[];
  if (fixed.includes(path)) return true;
  return appRoots.some((r) => r !== '' && path.startsWith(`${r}/`) && fixed.includes(path.slice(r.length + 1)));
}

/**
 * The scope root a context path belongs to: the directory holding an `AGENTS.md`, or the
 * directory holding the `context/` folder. Null when the path is neither.
 */
export function contextScope(path: string): string | null {
  const segs = pathSegments(path);
  if (!segs) return null;
  if (segs[segs.length - 1] === 'AGENTS.md') return segs.slice(0, -1).join('/');
  const i = segs.indexOf('context');
  if (i >= 0 && i < segs.length - 1 && (segs[segs.length - 1] as string).endsWith('.md')) {
    return segs.slice(0, i).join('/');
  }
  return null;
}

function isUnder(dir: string, path: string): boolean {
  return dir === '' || path === dir || path.startsWith(`${dir}/`);
}

/**
 * Null when the curator may propose an edit to `path`; else why not. `appRoots` are the app
 * folders of this repo (`''` for an app repo's root): a nested `context/` folder is a context
 * folder only at the repo root or at an app root.
 */
export function targetRefusal(
  path: string,
  deny: readonly string[],
  appRoots: readonly string[],
): TargetRefusal | null {
  if (hasHiddenPathCodePoint(path) || pathSegments(path) === null) return 'unsafe-path';
  // Every deny list is checked on the path as written and on its folded forms (NFC and NFKC, lower
  // case), so `.Claude/AGENTS.md` or a fullwidth `.ｃlaude` cannot pass as a context file on a
  // case-insensitive disk (the launcher's takeover check folds the same way).
  const folded = takeoverFoldedPaths(path);
  if (folded === null) return 'unsafe-path';
  const forms = [path, ...folded];
  const lower = (ps: readonly string[]) => ps.map((p) => p.toLowerCase());
  for (const f of forms) {
    if (forbiddenClass(f, deny) !== null || forbiddenClass(f, lower(deny)) !== null) return 'forbidden-path';
    if (matchAny(lower(FORBIDDEN_ALL), f)) return 'forbidden-path';
  }
  for (const f of forms) if (matchAny(lower(ALWAYS_HUMAN_PATHS), f)) return 'always-human-path';
  for (const f of forms) {
    for (const [cls, patterns] of Object.entries(NEVER_AUTO_MERGE_PATHS)) {
      if ((cls as NeverAutoMergeClass) !== 'instruction' && matchAny(lower(patterns), f)) return 'settings-path';
    }
    // A skill or agent definition folder at any depth (a pack's `skills/`, `agents/`): skills
    // change only by a factory-change proposal (context "Where we differ from Chase").
    if (
      f
        .toLowerCase()
        .split('/')
        .slice(0, -1)
        .some((s) => DEFINITION_FOLDERS.includes(s))
    )
      return 'settings-path';
  }
  const scope = contextScope(path);
  if (scope === null) return 'not-context';
  const segs = pathSegments(path) as string[];
  const base = segs[segs.length - 1] as string;
  if (base !== 'AGENTS.md') {
    // `context/**.md` only at the repo root or an app root.
    if (!(scope === '' || appRoots.includes(scope))) return 'not-context';
    if (matchGlob(`${scope === '' ? '' : `${scope}/`}context/decisions/**`, path)) return 'decision-record';
  }
  // After the records: the curator still reads a kept answer there, and nothing in `recent/`.
  if (isReservedNotePath(path, appRoots)) return 'service-note';
  return null;
}

/** True when `path` is a scope's context file, one the curator leaves alone included. */
export function isContextPath(path: string, appRoots: readonly string[]): boolean {
  const r = targetRefusal(path, [], appRoots);
  return r === null || r === 'decision-record' || r === 'service-note';
}

/** The app root a scope sits in (longest match), or null outside every app. */
export function appRootOf(scope: string, appRoots: readonly string[]): string | null {
  let best: string | null = null;
  for (const r of appRoots) if (isUnder(r, scope) && (best === null || r.length > best.length)) best = r;
  return best;
}

/** True when `outer` is a strict ancestor of `inner` (both scope directories). */
export function isStrictAncestor(outer: string, inner: string): boolean {
  return outer !== inner && isUnder(outer, inner);
}

export { isUnder };
