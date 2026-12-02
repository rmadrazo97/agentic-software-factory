// Which entries of a parent tree go into the sandbox (the checkout) and which stay on the host
// (kept). One predicate for both sides, so a path left out of the checkout is never read as
// "deleted by the step" at export (§7 step 3, invariant 10).
import { foldPath, hasGitSegment, isDenied } from './fold.js';
import { type BlobReader, lsTree, MODE_EXEC, MODE_FILE, MODE_GITLINK, MODE_LINK } from './git-objects.js';
import { DEFAULT_TAR_LIMITS, pathProblem, symlinkProblem } from './tar-reader.js';

/**
 * Why a parent entry is kept on the host and never exported. v1.x MAP: `other-app`, a path of an
 * app the run may not read (`mounts.ts` `appExclusion`).
 */
export type KeptReason = 'denied' | 'submodule' | 'nested-git' | 'unexportable' | 'other-app';

/** v1.x MAP: true for a repo path the run does not see (another app's root); absent: none. */
export type PathExclusion = (path: string) => boolean;

export interface ExportableEntry {
  mode: typeof MODE_FILE | typeof MODE_EXEC | typeof MODE_LINK;
  id: string;
  /** For symlinks: the target, read from the blob. */
  linkTarget?: string;
}

export interface ParentView {
  /** Path → entry, for every entry that goes into the checkout. */
  exportable: Map<string, ExportableEntry>;
  /** Kept entries with a readable path (a non-UTF-8 path is kept too, but has no key). */
  kept: Map<string, KeptReason>;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

export async function classifyParent(
  gitDir: string,
  commit: string,
  deny: readonly string[],
  reader: BlobReader,
  /** v1.x MAP: the run's app view; one predicate for checkout and export, as `deny`. */
  exclude?: PathExclusion | null,
): Promise<ParentView> {
  const exportable = new Map<string, ExportableEntry>();
  const kept = new Map<string, KeptReason>();
  for (const e of await lsTree(gitDir, commit)) {
    if (e.path === null) continue; // kept, and no step can name it
    const reason = keptReason(e.path, e.mode, deny) ?? (exclude?.(e.path) ? 'other-app' : null);
    if (reason) {
      kept.set(e.path, reason);
      continue;
    }
    if (e.mode === MODE_LINK) {
      let target: string | null;
      try {
        target = strictUtf8.decode(await reader.read(e.id));
      } catch {
        target = null;
      }
      if (target === null || symlinkProblem(e.path, target, DEFAULT_TAR_LIMITS.maxPathBytes)) {
        kept.set(e.path, 'unexportable');
        continue;
      }
      exportable.set(e.path, { mode: MODE_LINK, id: e.id, linkTarget: target });
    } else {
      exportable.set(e.path, { mode: e.mode as typeof MODE_FILE | typeof MODE_EXEC, id: e.id });
    }
  }
  return { exportable, kept };
}

function keptReason(path: string, mode: string, deny: readonly string[]): KeptReason | null {
  if (mode === MODE_GITLINK) return 'submodule';
  if (mode !== MODE_FILE && mode !== MODE_EXEC && mode !== MODE_LINK) return 'unexportable';
  if (hasGitSegment(path)) return 'nested-git';
  if (isDenied(path, deny)) return 'denied';
  if (pathProblem(path, DEFAULT_TAR_LIMITS.maxPathBytes)) return 'unexportable';
  return null;
}

/** Folded kept paths and their folded ancestors, for collision checks. */
export interface KeptIndex {
  /** Folded kept path → reason. */
  exact: Map<string, KeptReason>;
  /** Folded proper ancestors of kept paths → the reason of one kept path below. */
  ancestors: Map<string, KeptReason>;
}

export function keptIndex(kept: ReadonlyMap<string, KeptReason>): KeptIndex {
  const exact = new Map<string, KeptReason>();
  const ancestors = new Map<string, KeptReason>();
  for (const [path, reason] of kept) {
    const f = foldPath(path);
    exact.set(f, reason);
    const segs = f.split('/');
    for (let i = 1; i < segs.length; i++) ancestors.set(segs.slice(0, i).join('/'), reason);
  }
  return { exact, ancestors };
}

/**
 * The kept entry a worktree entry at `path` would collide with, or null: the same path, a path
 * below a kept file or submodule, or (for a file or link) a path that is a kept entry's directory.
 */
export function keptCollision(idx: KeptIndex, path: string, isDirectory: boolean): KeptReason | null {
  const f = foldPath(path);
  const hit = idx.exact.get(f);
  if (hit) return hit;
  const segs = f.split('/');
  for (let i = 1; i < segs.length; i++) {
    const r = idx.exact.get(segs.slice(0, i).join('/'));
    if (r) return r;
  }
  if (!isDirectory) return idx.ancestors.get(f) ?? null;
  return null;
}
