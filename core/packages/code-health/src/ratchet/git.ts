// The git steps of the ratchet: resolve the merge base, list trees, read the merge base's config,
// and build the trees to measure as disposable worktrees. Hooks are off and pathspecs literal.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type ProcResult, runProc } from './proc.js';
import type { Tree, TreeEntry } from './protect.js';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
}

export function git(cwd: string, args: readonly string[]): Promise<ProcResult> {
  return runProc('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: gitEnv(),
  });
}

async function gitOk(cwd: string, args: readonly string[]): Promise<string> {
  const r = await git(cwd, args);
  if (r.code !== 0) throw new Error(`git ${args[0]} failed (exit ${r.code ?? r.signal})`);
  return r.stdout;
}

/** The commit a ref names, or null. */
export async function resolveCommit(repo: string, ref: string): Promise<string | null> {
  if (ref.startsWith('-')) return null;
  const r = await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

/**
 * The merge base of the protected base and the head: the commit the change branched from, never
 * the base branch's tip. Null when there is none (unrelated histories, or a shallow clone that
 * lacks it): the ratchet is then red.
 */
export async function mergeBase(repo: string, base: string, head: string): Promise<string | null> {
  const r = await git(repo, ['merge-base', '--end-of-options', base, head]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

/** `git ls-tree -r` of a commit: every blob, symlink and gitlink with its mode and object id. */
export async function listTree(repo: string, commit: string): Promise<Map<string, TreeEntry>> {
  const out = await gitOk(repo, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  const tree = new Map<string, TreeEntry>();
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    const [mode, , oid] = rec.slice(0, tab).split(' ');
    if (tab < 0 || !mode || !oid) throw new Error('git ls-tree: unexpected output');
    tree.set(rec.slice(tab + 1), { mode, oid });
  }
  return tree;
}

/** `git ls-files -s` of a worktree (its index after stripping and the overlay). */
export async function listIndex(worktree: string): Promise<Map<string, TreeEntry>> {
  const out = await gitOk(worktree, ['ls-files', '-s', '-z']);
  const tree = new Map<string, TreeEntry>();
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    const [mode, oid] = rec.slice(0, tab).split(' ');
    if (tab < 0 || !mode || !oid) throw new Error('git ls-files: unexpected output');
    tree.set(rec.slice(tab + 1), { mode, oid });
  }
  return tree;
}

/**
 * Writes the merge base's regular files under `prefix` into `dest` (the tools' config, copied out
 * of every tree so no tree can shadow it). Symlinks and gitlinks are skipped. Returns the paths
 * written, relative to `prefix`.
 */
export async function copyPrefix(repo: string, commit: string, tree: Tree, prefix: string, dest: string) {
  const written: string[] = [];
  for (const [path, e] of tree) {
    if (!path.startsWith(prefix) || (e.mode !== '100644' && e.mode !== '100755')) continue;
    const rel = path.slice(prefix.length);
    if (rel.split('/').some((s) => s === '' || s === '.' || s === '..')) continue;
    const r = await runProc('git', ['cat-file', 'blob', e.oid], { cwd: repo, env: gitEnv() });
    if (r.code !== 0) throw new Error(`git cat-file failed for ${commit}`);
    const target = join(dest, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, r.stdout, { mode: 0o600 });
    written.push(rel);
  }
  return written.sort();
}

export async function addWorktree(repo: string, dir: string, commit: string): Promise<void> {
  await gitOk(repo, ['worktree', 'add', '--detach', '--quiet', dir, commit]);
}

export async function removeWorktree(repo: string, dir: string): Promise<void> {
  await git(repo, ['worktree', 'remove', '--force', dir]);
}

export async function pruneWorktrees(repo: string): Promise<void> {
  await git(repo, ['worktree', 'prune']);
}

/** Deletes paths from a worktree and its index. Listed paths only, so no parent is a symlink. */
export async function removePaths(worktree: string, paths: readonly string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += 500) {
    await gitOk(worktree, ['rm', '-r', '-q', '-f', '--ignore-unmatch', '--', ...paths.slice(i, i + 500)]);
  }
}

/** Checks paths out of `commit` into a worktree. Git refuses to write beyond a symlink. */
export async function checkoutPaths(worktree: string, commit: string, paths: readonly string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += 500) {
    await gitOk(worktree, ['checkout', commit, '--', ...paths.slice(i, i + 500)]);
  }
}
