// Step 3 of `factory start` (plan §10): create or reuse worktree `../<repo>-<key>` on branch
// `session/<key>`, cut from the default branch. Never a `factory/**` branch: takeover (opening a
// run's branch after the takeover check) arrives in v0.2. Never touches a folder it did not make.
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Repo } from '@asf/api';
import { BranchNameSchema, isFactoryBranch, sessionBranch } from '@asf/api';
import { type Git, gitMaybe, gitOk, parseWorktreeList } from './git.js';
import { parseOriginUrl, sameRepo } from './origin.js';
import { StartRefused } from './types.js';

export const TAKEOVER_NOTE = 'takeover of a run branch, with its check, arrives in v0.2';

/** Refuses any `factory/**` branch or ref. Every branch the launcher checks out passes here. */
export function assertNotFactoryBranch(nameOrRef: string): void {
  const name = nameOrRef.replace(/^refs\/(heads|remotes\/[^/]+)\//, '');
  if (isFactoryBranch(name) || name.startsWith('factory/')) {
    throw new StartRefused('factory-branch', `factory start never opens ${name}: ${TAKEOVER_NOTE}`);
  }
}

export interface PreparedWorktree {
  path: string;
  branch: string;
  defaultBranch: string;
  created: boolean;
}

export interface PrepareInput {
  git: Git;
  cwd: string;
  repo: Repo;
  key: string;
  out: (line: string) => void;
}

/** Real path of `p`, or of its parent plus its base name when `p` does not exist yet. */
function canonical(p: string): string {
  if (existsSync(p)) return realpathSync(p);
  return join(canonical(dirname(p)), basename(p));
}

async function checkout(git: Git, cwd: string, repo: Repo): Promise<string> {
  const top = await gitMaybe(git, cwd, ['rev-parse', '--show-toplevel']);
  if (!top) throw new StartRefused('not-app-checkout', `${cwd} is not a git checkout of ${repo.owner}/${repo.name}`);
  const raw = await gitMaybe(git, top, ['config', '--get', 'remote.origin.url']);
  const origin = raw ? parseOriginUrl(raw) : null;
  if (!origin || !sameRepo(origin, repo)) {
    throw new StartRefused(
      'not-app-checkout',
      `run factory start in a checkout of ${repo.owner}/${repo.name} (this folder's origin is ${origin ? `${origin.owner}/${origin.name}` : 'not that repo'})`,
    );
  }
  return top;
}

async function defaultBranchOf(git: Git, top: string): Promise<string> {
  let name: string | null = null;
  const sym = await gitMaybe(git, top, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  if (sym?.startsWith('refs/remotes/origin/')) name = sym.slice('refs/remotes/origin/'.length);
  if (!name) {
    const ls = await gitMaybe(git, top, ['ls-remote', '--symref', 'origin', 'HEAD']);
    const m = ls ? /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(ls) : null;
    name = m?.[1] ?? null;
  }
  if (!name || !BranchNameSchema.safeParse(name).success) {
    throw new StartRefused(
      'no-default-branch',
      "cannot tell origin's default branch; run `git remote set-head origin --auto` and try again",
    );
  }
  assertNotFactoryBranch(name);
  return name;
}

export async function prepareWorktree(i: PrepareInput): Promise<PreparedWorktree> {
  const { git, repo, key, out } = i;
  const top = await checkout(git, i.cwd, repo);
  const defaultBranch = await defaultBranchOf(git, top);
  const branch = sessionBranch(key);
  assertNotFactoryBranch(branch);
  const branchRef = `refs/heads/${branch}`;

  const fetched = await git(top, [
    'fetch',
    '--no-tags',
    '--quiet',
    'origin',
    `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`,
  ]);
  if (fetched.code !== 0) out(`warning: could not fetch origin/${defaultBranch}; using the last fetched copy`);

  const list = parseWorktreeList(await gitOk(git, top, ['worktree', 'list', '--porcelain'], 'git worktree list'));
  const main = list[0];
  if (!main) throw new StartRefused('not-app-checkout', 'git lists no worktree for this checkout');
  const target = canonical(join(dirname(main.path), `${repo.name}-${key}`));

  for (const w of list) {
    const here = canonical(w.path) === target;
    if (here && w.branchRef) assertNotFactoryBranch(w.branchRef);
    if (here && w.branchRef !== branchRef) {
      throw new StartRefused('worktree-conflict', `${target} is a worktree on another branch; expected ${branch}`);
    }
    if (here) return { path: target, branch, defaultBranch, created: false };
    if (w.branchRef === branchRef) {
      throw new StartRefused('worktree-conflict', `${branch} is already checked out at ${w.path}`);
    }
  }
  if (existsSync(target)) {
    throw new StartRefused('worktree-conflict', `${target} exists and is not a worktree of this repository`);
  }

  const hasLocal = (await gitMaybe(git, top, ['rev-parse', '--verify', '--quiet', branchRef])) !== null;
  if (hasLocal) {
    const upstream = await gitMaybe(git, top, ['config', '--get', `branch.${branch}.merge`]);
    if (upstream) assertNotFactoryBranch(upstream);
    await gitOk(git, top, ['worktree', 'add', target, branch], 'git worktree add');
    return { path: target, branch, defaultBranch, created: true };
  }
  const remoteRef = `refs/remotes/origin/${branch}`;
  const hasRemote = (await gitMaybe(git, top, ['rev-parse', '--verify', '--quiet', remoteRef])) !== null;
  const args = hasRemote
    ? ['worktree', 'add', '--track', '-b', branch, target, remoteRef]
    : ['worktree', 'add', '--no-track', '-b', branch, target, `refs/remotes/origin/${defaultBranch}`];
  await gitOk(git, top, args, 'git worktree add');
  return { path: target, branch, defaultBranch, created: true };
}
