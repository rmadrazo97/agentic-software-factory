// v0.8 agentic defence (plan-v0.8-security §4, §5 VS-4; spike DW-1 failed, so no SBOM read): which
// files of a tree the dependency watch reads. Pure: `GitHubForge.lockfiles` lists the tree at a
// commit from the mirror (`git ls-tree`), and this keeps the paths whose base name is a key of the
// fixed `LOCKFILE_TABLE`, at most `LOCKFILE_MAX_DEPTH` folders deep, each with the table's ecosystem
// (never the repo's word for it; review A11). A path the tree cannot hold safely (empty, absolute, a
// `.`/`..` segment, a NUL or backslash) and a lockfile inside a vendored `node_modules` folder (a
// dependency's own lockfile, not the app's) are left out.
import { LOCKFILE_MAX_DEPTH, LOCKFILE_TABLE, type LockfileName, type LockfileRef } from '@asf/seams';
import { isTreePath } from './names.js';

/** Folder names whose lockfiles belong to a vendored dependency, never to the app *(ours)*. */
export const VENDORED_DIRS: readonly string[] = ['node_modules'];

/** The base name of `path` when it names a watched lockfile, else null. */
export function lockfileName(path: string): LockfileName | null {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return Object.hasOwn(LOCKFILE_TABLE, base) ? (base as LockfileName) : null;
}

/** The watched lockfiles among a tree's file paths, sorted by path (code unit order). */
export function lockfilesOf(paths: Iterable<string>): LockfileRef[] {
  const out = new Map<string, LockfileRef>();
  for (const path of paths) {
    if (!isTreePath(path)) continue;
    const segments = path.split('/');
    if (segments.length - 1 > LOCKFILE_MAX_DEPTH) continue;
    if (segments.slice(0, -1).some((s) => VENDORED_DIRS.includes(s))) continue;
    const name = lockfileName(path);
    if (name === null) continue;
    out.set(path, { path, ecosystem: LOCKFILE_TABLE[name] });
  }
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
