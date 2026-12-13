// Undo: take back one change, or go back to a version. Git works the result out and no agent is
// involved; it goes out as a normal pull request that a person approves.
//
// Plumbing only, as `publish/merge.ts`: no working tree, no hooks, no ref, and one new commit on top
// of the branch's head with a fixed author, date and message (the same request gives the same
// commit). History is never rewritten, so an undo is a change like any other and can be undone.
//
// A change is one commit on the branch's first-parent line: a squash commit, or a merge commit with
// everything it brought in. Each commit on that line is also a version. Nothing else can be named.
//
// What the publisher never changes stays as it is at the head and is listed as `notUndone`:
// `.github`, `.factory`, `CODEOWNERS`, `.claude` and the rest of `FORBIDDEN_PATHS`, the policy's
// deny list, submodules, and paths the run does not own. The undo is then put through the
// publisher's own checkout and export, and a file it refuses (hidden text that an old `AGENTS.md`
// had, an old link into `.github`) is kept and listed the same way. The publisher's checks that need
// more than the files (lockfiles, secrets) run when it is published, and can still refuse it.
//
// Each path is settled from that path alone, in three trees; a rename is never followed. Following
// one would carry what was later written to a protected file into an ordinary one, or lose later
// work on a file that came out of a protected folder. So later work on a file the change moved
// stops the undo. Later work that only uses the change from another file is not seen: CI finds that.
import { SENSITIVE_PATHS } from '@asf/api';
import { git } from '@asf/seams';
import { checkoutTar } from '../publish/checkout.js';
import { type ExportResult, exportTree } from '../publish/export.js';
import { forbiddenClassFolded, matchAnyFolded } from '../publish/fold.js';
import {
  BlobReader,
  buildTree,
  commitExists,
  createScratch,
  diffTrees,
  MODE_EXEC,
  MODE_FILE,
  objectFormat,
  type TreeChange,
  treeOf,
} from '../publish/git-objects.js';
import { commitWithParents, prepareMerge } from '../publish/merge.js';
import { classifyParent, type PathExclusion } from '../publish/parent.js';
import { readWorktreeTar, type TarRefusal } from '../publish/tar-reader.js';

export interface UndoInput {
  /** The repo's mirror: the new commit and its trees are written to its object store, with no ref. */
  gitDir: string;
  /** The head of the app's branch, as a full commit ID. */
  head: string;
  /** The policy's `dataBoundaries.deny` for the repo. */
  deny: readonly string[];
  /** Paths the run may not change (an app in a shared repo); absent or null: none. */
  exclude?: PathExclusion | null;
  /** The repo's app roots, as the publisher has them. */
  appRoots?: readonly string[];
}

/** A change that goes away. The title is what its author wrote: data, to mask before display. */
export interface UndoneCommit {
  commit: string;
  /** When it landed (ISO 8601). */
  at: string;
  title: string;
}

/** A file as the undo leaves it: `added` back, `changed` back, or `removed`. */
export interface UndoneFile {
  path: string;
  change: 'added' | 'changed' | 'removed';
}

/** A file that stays as it is: the class of path that keeps it, or the publisher's check that refuses it. */
export interface NotUndone {
  path: string;
  why: string;
}

export type Undo =
  | {
      kind: 'ready';
      /** The undo: one commit whose only parent is the head. */
      commit: string;
      tree: string;
      /** The changes that go away, newest first; one whose files all stay is not among them. */
      commits: UndoneCommit[];
      files: UndoneFile[];
      notUndone: NotUndone[];
      /** Those of `files` that look like a database change: undo takes back code, never data. */
      database: string[];
    }
  /** Later work builds on the change: it changed the same lines or files. `goBackTo` is the version before. */
  | { kind: 'depends'; paths: string[]; goBackTo: string }
  /** The head already is that way, except what is in `notUndone`. */
  | { kind: 'nothing'; notUndone: NotUndone[] }
  /** The commit is no version of this branch, or (taking back) the very first one. */
  | { kind: 'not-a-version' }
  /** Git could not merge it, a path in it cannot be read, or what is left cannot go out as it is. */
  | { kind: 'unreadable' };

/** Names of database changes and schemas, at any depth. Wide: a false hit only names one file more. */
const DATABASE_PATHS = [...SENSITIVE_PATHS.data, '*.prisma', 'drizzle'];

const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;

async function isCommit(gitDir: string, commit: string): Promise<boolean> {
  return SHA_RE.test(commit) && (await commitExists(gitDir, commit));
}

async function firstParent(gitDir: string, commit: string): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', `${commit}^1`], { gitDir, check: false });
  return r.code === 0 ? r.stdout.trim() : null;
}

/** The changes after `version`, newest first; null when it is not on `head`'s first-parent line. */
async function changesSince(gitDir: string, version: string, head: string): Promise<UndoneCommit[] | null> {
  const out = await git(
    ['rev-list', '--first-parent', '--no-commit-header', '--format=%H %cI %s', head, `^${version}`],
    { gitDir },
  );
  const commits = out.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [commit = '', at = ''] = line.split(' ', 2);
      return { commit, at, title: line.slice(commit.length + at.length + 2) };
    });
  const oldest = commits.at(-1);
  const reached = oldest ? await firstParent(gitDir, oldest.commit) : head;
  return reached === version ? commits : null;
}

/** Takes back one change and keeps the work after it. */
export async function takeBack(i: UndoInput, change: string): Promise<Undo> {
  const { gitDir, head } = i;
  if (!(await isCommit(gitDir, head)) || !(await isCommit(gitDir, change))) return { kind: 'not-a-version' };
  const before = await firstParent(gitDir, change);
  const undone = before ? (await changesSince(gitDir, before, head))?.at(-1) : undefined;
  if (!before || undone?.commit !== change) return { kind: 'not-a-version' };

  const keptBecause = await keeper(i, before);
  const later = new Map((await diffTrees(gitDir, change, head)).map((c) => [c.path, c]));
  const added = [...later.values()].filter((l) => l.status === 'A' && l.path !== null).map((l) => `${l.path}/`);
  const changes: TreeChange[] = [];
  const both: TreeChange[] = [];
  const depends: string[] = [];
  for (const c of await diffTrees(gitDir, change, before)) {
    const path = c.path;
    if (path === null) return { kind: 'unreadable' };
    const l = later.get(path);
    if (l?.newId === c.newId && l.newMode === c.newMode) continue; // the head is that way already
    if (keptBecause(path)) changes.push(c);
    else if (l && [c.oldMode, c.newMode, l.newMode].every((m) => m === MODE_FILE || m === MODE_EXEC)) both.push(c);
    // Later work deleted, replaced or made this file, or a folder stands where it would be (or a file
    // where its folder would be).
    else if (l || (c.status === 'A' && added.some((a) => a.startsWith(`${path}/`) || `${path}/`.startsWith(a))))
      depends.push(path);
    else changes.push(c);
  }
  if (both.length > 0) {
    // Files in all three trees, changed on both sides: git merges the lines, as in a revert (the base
    // is the change). Only these files differ between the trees and none is missing from one, so git
    // has no rename to look for (`merge.renames=false` does nothing before git 2.50). `merge-tree
    // --merge-base` needs git 2.40 and the service runs from 2.38, so the trees are made into commits
    // with that history and git finds the base itself.
    const format = await objectFormat(gitDir);
    const commit = (tree: string, parents: string[]) => commitWithParents(gitDir, tree, parents, 'undo\n');
    const withFiles = (side: 'old' | 'new') =>
      buildTree(
        gitDir,
        format,
        head,
        [],
        both.map((c) => ({ mode: c[`${side}Mode`], id: c[`${side}Id`], path: c.path as string })),
      );
    const base = await commit(await withFiles('old'), []);
    const merge = await prepareMerge(
      gitDir,
      await commit(await treeOf(gitDir, head), [base]),
      await commit(await withFiles('new'), [base]),
    );
    if (!merge) return { kind: 'unreadable' };
    depends.push(...merge.conflicted);
    changes.push(...(await diffTrees(gitDir, head, merge.tree)));
  }
  if (depends.length > 0) return { kind: 'depends', paths: depends.sort(), goBackTo: before };
  return finish(i, changes, keptBecause, [undone], `Take back ${change}\n`);
}

/** Goes back to exactly the files of `version`, as one new commit. */
export async function goBackTo(i: UndoInput, version: string): Promise<Undo> {
  const { gitDir, head } = i;
  if (!(await isCommit(gitDir, head)) || !(await isCommit(gitDir, version))) return { kind: 'not-a-version' };
  const commits = await changesSince(gitDir, version, head);
  if (!commits) return { kind: 'not-a-version' };
  const changes = await diffTrees(gitDir, head, version);
  return finish(i, changes, await keeper(i, version), commits, `Go back to ${version}\n`);
}

/** The undo that makes `changes` to the head, without those in a file that stays as it is. */
async function finish(
  i: UndoInput,
  changes: TreeChange[],
  keptBecause: (path: string) => string | null,
  since: UndoneCommit[],
  message: string,
): Promise<Undo> {
  const { gitDir, head } = i;
  const kept = new Map<string, string>();
  const wanted = new Map<string, TreeChange>();
  for (const c of changes) {
    if (c.path === null) return { kind: 'unreadable' };
    const why = keptBecause(c.path);
    if (why) kept.set(c.path, why);
    else wanted.set(c.path, c);
  }
  const notUndone = () => [...kept].map(([path, why]) => ({ path, why })).sort((a, b) => (a.path < b.path ? -1 : 1));

  // Each round keeps at least one file more, so this ends.
  while (wanted.size > 0) {
    const removes: string[] = [];
    const adds: { mode: string; id: string; path: string }[] = [];
    for (const [path, c] of wanted) {
      if (c.status === 'D') removes.push(path);
      else adds.push({ mode: c.newMode, id: c.newId, path });
    }
    const tree = await buildTree(gitDir, await objectFormat(gitDir), head, removes, adds);
    const commit = await commitWithParents(gitDir, tree, [head], message);
    const out = await exported(i, commit);
    if (!out.ok) {
      const refused = out.paths.filter((path) => wanted.delete(path));
      if (refused.length === 0) return { kind: 'unreadable' };
      for (const path of refused) kept.set(path, out.check);
      continue;
    }
    // Git's index drops a directory that a new file replaces, kept files in it included. The export
    // refuses the cases known today; whatever it lets through, only the files wanted may go out.
    if (out.tree !== tree || out.changedPaths.length !== wanted.size) return { kind: 'unreadable' };

    const commits: UndoneCommit[] = [];
    for (const c of since) {
      const touched = await diffTrees(gitDir, `${c.commit}^1`, c.commit);
      if (touched.some(({ path }) => path === null || !(kept.has(path) || keptBecause(path)))) commits.push(c);
    }
    return {
      kind: 'ready',
      commit,
      tree,
      commits,
      files: out.changes.map((c) => ({
        path: c.path as string,
        change: c.status === 'A' ? 'added' : c.status === 'D' ? 'removed' : 'changed',
      })),
      notUndone: notUndone(),
      database: out.changedPaths.filter((p) => matchAnyFolded(DATABASE_PATHS, p)),
    };
  }
  return { kind: 'nothing', notUndone: notUndone() };
}

/** What the publisher's own checkout and export make of `commit`, as a step's work on the head. */
async function exported(i: UndoInput, commit: string): Promise<ExportResult | TarRefusal> {
  const tar = await readWorktreeTar(await checkoutTar(i.gitDir, commit, i.deny, undefined, i.exclude));
  if (!tar.ok) return tar;
  const scratch = await createScratch(i.gitDir);
  const reader = new BlobReader(scratch.gitDir);
  try {
    const parent = await classifyParent(scratch.gitDir, i.head, i.deny, reader, i.exclude);
    return await exportTree({
      scratch,
      reader,
      parentCommit: i.head,
      parent,
      entries: tar.entries,
      deny: i.deny,
      appRoots: i.appRoots ?? [],
    });
  } finally {
    reader.close();
    await scratch.cleanup();
  }
}

/** Why a path stays as it is at the head, or null: the publisher's path rules, at the head and in `version`. */
async function keeper(i: UndoInput, version: string): Promise<(path: string) => string | null> {
  const reader = new BlobReader(i.gitDir);
  try {
    const now = (await classifyParent(i.gitDir, i.head, i.deny, reader, i.exclude)).kept;
    const then = (await classifyParent(i.gitDir, version, i.deny, reader, i.exclude)).kept;
    return (path) => forbiddenClassFolded(path, i.deny) ?? now.get(path) ?? then.get(path) ?? null;
  } finally {
    reader.close();
  }
}
