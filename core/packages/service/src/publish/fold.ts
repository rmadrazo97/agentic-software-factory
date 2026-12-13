// Case- and Unicode-insensitive path classification (§7 step 4, invariants 9 and 12).
//
// `api`'s matcher is case-sensitive, but the owner's disk may not be: on macOS (APFS, HFS+) and
// Windows, `.Claude/settings.json` IS `.claude/settings.json`, `CLAUDE.md` is `claude.md`, and
// HFS+ ignores zero-width characters. A path that only differs from a forbidden one by such a
// variant must be caught. So every pattern and every path segment is folded the same way, and a
// path is in a class when either its raw form (api's matcher) or its folded form matches.
// Folding is deliberately wider than any one file system: a false refusal is safe, a miss is not.
import {
  appContextPaths,
  FORBIDDEN_PATHS,
  type ForbiddenClass,
  forbiddenClass,
  isHiddenTextScope,
  NEVER_AUTO_MERGE_PATHS,
  SPEC_PATHS,
} from '@asf/api';

/**
 * Folds one path segment: NFKC (compatibility forms such as fullwidth letters), drop default
 * ignorable code points (zero-width joiners, BOM: HFS+ ignores them), full case fold, NFKC
 * again, strip trailing dots and spaces (Windows drops them), and map 8.3 short names of
 * `.git` (`GIT~1`) to `.git`, as git itself does.
 */
export function foldSegment(segment: string): string {
  let s = segment.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  s = s.toUpperCase().toLowerCase().normalize('NFKC');
  const trimmed = s.replace(/[. ]+$/u, '');
  if (trimmed !== '') s = trimmed;
  if (/^git~[0-9]+$/u.test(s)) s = '.git';
  return s;
}

/** Splits a repo-relative path (or a pattern) into folded segments. */
export function foldSegments(path: string): string[] {
  return path
    .split('/')
    .filter((seg) => seg !== '')
    .map(foldSegment);
}

/** The folded path, joined with `/` (for comparisons and maps only; never written anywhere). */
export function foldPath(path: string): string {
  return foldSegments(path).join('/');
}

const segmentCache = new Map<string, RegExp>();
function segmentRegex(seg: string): RegExp {
  let re = segmentCache.get(seg);
  if (!re) {
    const body = seg
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]');
    re = new RegExp(`^${body}$`, 'u');
    segmentCache.set(seg, re);
  }
  return re;
}

function matchFrom(pat: readonly string[], pi: number, path: readonly string[], si: number): boolean {
  if (pi === pat.length) return true; // a matched leading directory covers its contents
  const p = pat[pi] as string;
  if (p === '**') return matchFrom(pat, pi + 1, path, si) || (si < path.length && matchFrom(pat, pi, path, si + 1));
  if (si === path.length) return false;
  return segmentRegex(p).test(path[si] as string) && matchFrom(pat, pi + 1, path, si + 1);
}

/**
 * `api`'s gitignore-like semantics (see `api/src/paths.ts`) over folded segments. Works on
 * segment arrays, so a folded segment that happens to contain `/` or `..` cannot change the shape
 * of the match.
 */
export function matchFolded(pattern: string, path: string): boolean {
  let pat = pattern.startsWith('./') ? pattern.slice(2) : pattern;
  if (pat.startsWith('/')) pat = pat.slice(1);
  if (pat.endsWith('/')) pat = pat.slice(0, -1);
  if (pat.length === 0) return false;
  const segs = path.split('/').map(foldSegment);
  if (segs.length === 0) return false;
  if (!pat.includes('/')) {
    const re = segmentRegex(foldSegment(pat));
    return segs.some((s) => re.test(s));
  }
  return matchFrom(
    pat.split('/').map((p) => (p === '**' ? p : foldSegment(p))),
    0,
    segs,
    0,
  );
}

export function matchAnyFolded(patterns: readonly string[], path: string): boolean {
  return patterns.some((p) => matchFolded(p, path));
}

/** True when `path` is denied by `deny`, raw or folded. */
export function isDenied(path: string, deny: readonly string[]): boolean {
  return forbiddenClass(path, deny) === 'denied' || matchAnyFolded(deny, path);
}

/** §7 step 4's class of a changed path, raw or folded; null when the path is ordinary. */
export function forbiddenClassFolded(path: string, deny: readonly string[]): ForbiddenClass | null {
  if (isDenied(path, deny)) return 'denied';
  const raw = forbiddenClass(path, []);
  if (raw) return raw;
  for (const [cls, patterns] of Object.entries(FORBIDDEN_PATHS)) {
    if (matchAnyFolded(patterns, path)) return cls as ForbiddenClass;
  }
  return null;
}

/** True when any segment of `path` folds to `.git`: never exported, never written. */
export function hasGitSegment(path: string): boolean {
  return path.split('/').some((s) => foldSegment(s) === '.git');
}

const HIDDEN_TEXT_SCOPE = [...NEVER_AUTO_MERGE_PATHS.instruction, ...NEVER_AUTO_MERGE_PATHS.skill, ...SPEC_PATHS];

/** §7 step 5's scope (instruction and skill files, each app root's `context/**`; v0.3: `specs/**`), raw or folded. */
export function isHiddenTextScopeFolded(path: string, appRoots: readonly string[] = []): boolean {
  return (
    isHiddenTextScope(path, appRoots) || matchAnyFolded([...HIDDEN_TEXT_SCOPE, ...appContextPaths(appRoots)], path)
  );
}
