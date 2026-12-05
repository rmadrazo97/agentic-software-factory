// AU-12: the merge a conflict fix starts from. A pull request that conflicts with its base gets
// one fix step whose checkout is the base branch merged into the run's head, git's conflict
// markers left in the files that conflicted; the step resolves them and the publisher pushes a
// merge commit (parents: the head, then the base).
//
// `prepareMerge` is plumbing only (`merge-tree --write-tree`, `commit-tree`): no working tree, no
// hooks, no config (seams' `git`). Its commit is deterministic (fixed author, dates and message),
// so the publisher makes it again in its scratch repo from the head and the base alone and
// refuses any other commit: the step's checkout is never trusted to be the merge it claims.
// The conflict fix writes this one commit and its tree into the mirror's object store, with no
// ref (the checkout reads commits from the mirror); the mirror's refs are untouched.
import { git } from '@asf/seams';
import { decodePath } from './git-objects.js';

/** The merge commit's fixed date (2000-01-01): the same head and base always give the same commit. */
const MERGE_DATE = '946684800 +0000';

export interface PreparedMerge {
  /** The merge commit: parents the head, then the base; the merged tree, markers included. */
  commit: string;
  tree: string;
  /** Repo paths git could not merge (sorted, each once). Empty: a clean merge. */
  conflicted: string[];
}

/** The merge commit's message (also the final commit's first line names the base). */
export function mergeMessage(base: string): string {
  return `Merge base ${base} into the factory branch (conflict fix)\n`;
}

/**
 * The merge of `base` into `head` in `gitDir`, or null when git could not merge them at all
 * (an unknown commit, no merge base it can use, any other error): the caller fails closed.
 */
export async function prepareMerge(gitDir: string, head: string, base: string): Promise<PreparedMerge | null> {
  const r = await git(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', head, base], {
    gitDir,
    check: false,
  });
  // 0: clean; 1: conflicts (the tree holds the markers); anything else: no merge.
  if (r.code !== 0 && r.code !== 1) return null;
  const parts = r.stdoutBuffer.toString('latin1').split('\0');
  const tree = parts[0] ?? '';
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(tree)) return null;
  const conflicted = new Set<string>();
  let at = r.stdoutBuffer.indexOf(0) + 1;
  while (at > 0 && at < r.stdoutBuffer.length) {
    const end = r.stdoutBuffer.indexOf(0, at);
    const bytes = r.stdoutBuffer.subarray(at, end < 0 ? r.stdoutBuffer.length : end);
    at = end < 0 ? r.stdoutBuffer.length : end + 1;
    if (bytes.length === 0) break;
    const path = decodePath(bytes);
    if (path === null) return null; // a path the publisher would never touch: no merge
    conflicted.add(path);
  }
  if (r.code === 1 && conflicted.size === 0) return null;
  const commit = await commitWithParents(gitDir, tree, [head, base], mergeMessage(base));
  return { commit, tree, conflicted: [...conflicted].sort() };
}

/** `commit-tree` with several parents, at the fixed date (deterministic). */
export async function commitWithParents(
  gitDir: string,
  tree: string,
  parents: readonly string[],
  message: string,
  o: { fixedDate?: boolean } = { fixedDate: true },
): Promise<string> {
  const env: Record<string, string> = o.fixedDate
    ? { GIT_AUTHOR_DATE: MERGE_DATE, GIT_COMMITTER_DATE: MERGE_DATE }
    : {};
  const args = ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-F', '-'];
  return (await git(args, { gitDir, input: message, env })).stdout.trim();
}

/** A line git writes to open or close a conflict (`<<<<<<< ` / `>>>>>>> `). */
const MARKER = /^(?:<{7}|>{7})(?: |$)/mu;

/** Whether `content` still holds a git conflict marker line. */
export function hasConflictMarkers(content: Buffer): boolean {
  return MARKER.test(content.toString('utf8'));
}

/** The blob at `path` in `tree`, or null when there is none (deleted, or not a file). */
export async function blobAt(gitDir: string, tree: string, path: string): Promise<string | null> {
  const r = await git(['ls-tree', '-z', tree, '--', path], {
    gitDir,
    check: false,
    env: { GIT_LITERAL_PATHSPECS: '1' },
  });
  if (r.code !== 0) return null;
  const rec = r.stdoutBuffer.subarray(0, Math.max(0, r.stdoutBuffer.indexOf(0)));
  const tab = rec.indexOf(0x09);
  if (tab < 0) return null;
  const [, type, id] = rec.subarray(0, tab).toString('latin1').split(' ');
  return type === 'blob' && id ? id : null;
}
