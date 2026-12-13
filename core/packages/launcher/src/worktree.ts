// Step 3 of `factory start` (plan §10; v0.2 §3.6): create or reuse worktree `../<repo>-<key>` on
// branch `session/<key>`. Cut from the default branch, or, for a takeover, from a failed or
// cancelled run's commit after its check. Never a `factory/**` branch: a run's commit opens only
// as the new branch `session/<key>`, which tracks nothing. Never touches a folder it did not make.
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Repo, RunState } from '@asf/api';
import { BranchNameSchema, FACTORY_BRANCH_PREFIX, isFactoryBranch, sessionBranch, terminalLine } from '@asf/api';
import { type Git, gitMaybe, gitOk, parseWorktreeList } from './git.js';
import { parseOriginUrl, sameRepo } from './origin.js';
import { type TakeoverRunInfo, takeoverCheck } from './takeover.js';
import { type StartFrom, type StartHit, StartRefused } from './types.js';

/** Extra environment for the takeover checkout: Git LFS fetches and smudges nothing. */
export const TAKEOVER_CHECKOUT_ENV: Readonly<Record<string, string>> = { GIT_LFS_SKIP_SMUDGE: '1' };

export const TAKEOVER_NOTE = 'a run branch opens only through the takeover check, as a new session branch';

/** Run states after which `factory start` takes the run's branch over (v0.2 §3.6). */
export const TAKEOVER_RUN_STATES: readonly RunState[] = ['failed', 'cancelled'];

/** Refuses any `factory/**` branch or ref. Every branch the launcher checks out passes here. */
export function assertNotFactoryBranch(nameOrRef: string): void {
  const name = nameOrRef.replace(/^refs\/(heads|remotes\/[^/]+)\//, '');
  if (isFactoryBranch(name) || name.startsWith(FACTORY_BRANCH_PREFIX)) {
    throw new StartRefused('factory-branch', `factory start never checks out ${name}: ${TAKEOVER_NOTE}`);
  }
}

export interface PreparedWorktree {
  path: string;
  branch: string;
  defaultBranch: string;
  created: boolean;
  from: StartFrom;
  /** Takeover only: the commit opened and the hits it had (printed; non-empty only with `--reviewed`). */
  commit?: string;
  hits?: StartHit[];
}

export interface TakeoverRequest extends TakeoverRunInfo {
  state: RunState;
}

export interface PrepareInput {
  git: Git;
  cwd: string;
  repo: Repo;
  key: string;
  out: (line: string) => void;
  /** The item's latest run, when it has one. */
  run?: TakeoverRequest;
  /** `--reviewed <commit>`, validated. */
  reviewed?: string;
  /** The app roots of the repo (`TakeoverCheckInput.appRoots`). */
  appRoots?: readonly string[];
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

/** Which of the given branches exist on the forge now. Throws when origin cannot be read (fail closed). */
async function remoteBranches(git: Git, top: string, names: readonly string[]): Promise<Set<string>> {
  const refs = names.map((n) => `refs/heads/${n}`);
  const r = await git(top, ['ls-remote', '--refs', 'origin', ...refs]);
  if (r.code !== 0) {
    const line = r.stderr.split('\n').find((l) => l.trim() !== '') ?? `exit ${r.code}`;
    throw new StartRefused(
      'git-failed',
      `cannot read origin's branches, so no takeover check is possible: ${line.trim()}`,
    );
  }
  const found = new Set<string>();
  for (const line of r.stdout.split('\n')) {
    const ref = line.split('\t')[1];
    if (ref && refs.includes(ref)) found.add(ref.slice('refs/heads/'.length));
  }
  return found;
}

function secondTakeoverHint(key: string, branch: string, run: TakeoverRequest): string {
  return (
    `${branch} exists, so it is reused and run branch ${terminalLine(run.branch)} (${run.state}) is not taken over. ` +
    `To take the run over instead: delete ${branch} here (git branch -D ${branch}) and on the forge ` +
    `(git push origin --delete ${branch}), then run factory start ${key} again.`
  );
}

function checkRunBranch(key: string, run: TakeoverRequest): void {
  // The service names its run branches `factory/<key>-<run id>`; anything else is not taken over.
  if (!isFactoryBranch(run.branch) || !run.branch.startsWith(`${FACTORY_BRANCH_PREFIX}${key}-`)) {
    throw new StartRefused(
      'factory-branch',
      `the run branch ${terminalLine(run.branch)} is not a run branch of ${key}`,
    );
  }
}

export async function prepareWorktree(i: PrepareInput): Promise<PreparedWorktree> {
  const { git, repo, key, out, reviewed } = i;
  const top = await checkout(git, i.cwd, repo);
  const defaultBranch = await defaultBranchOf(git, top);
  const branch = sessionBranch(key);
  assertNotFactoryBranch(branch);
  const branchRef = `refs/heads/${branch}`;
  const takeoverRun = i.run && TAKEOVER_RUN_STATES.includes(i.run.state) ? i.run : null;
  if (takeoverRun) checkRunBranch(key, takeoverRun);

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

  let worktreeExists = false;
  for (const w of list) {
    const here = canonical(w.path) === target;
    if (here && w.branchRef) assertNotFactoryBranch(w.branchRef);
    if (here && w.branchRef !== branchRef) {
      throw new StartRefused('worktree-conflict', `${target} is a worktree on another branch; expected ${branch}`);
    }
    if (here) worktreeExists = true;
    else if (w.branchRef === branchRef) {
      throw new StartRefused('worktree-conflict', `${branch} is already checked out at ${w.path}`);
    }
  }
  if (!worktreeExists && existsSync(target)) {
    throw new StartRefused('worktree-conflict', `${target} exists and is not a worktree of this repository`);
  }

  const hasLocal =
    worktreeExists || (await gitMaybe(git, top, ['rev-parse', '--verify', '--quiet', branchRef])) !== null;
  // A takeover is possible: ask the forge (not a stale remote-tracking ref) what exists now.
  const onForge = !hasLocal && takeoverRun ? await remoteBranches(git, top, [branch, takeoverRun.branch]) : null;
  const sessionExists = hasLocal || (onForge?.has(branch) ?? false);

  // An existing session branch is reused with no takeover (v0.2 §3.6, last paragraph).
  if (sessionExists) {
    const hint = takeoverRun ? secondTakeoverHint(key, branch, takeoverRun) : null;
    if (reviewed !== undefined) {
      throw new StartRefused(
        'reviewed-without-takeover',
        `--reviewed opens a run's commit as a new ${branch}, but ${hint ?? `${branch} exists and there is no failed or cancelled run to take over`}`,
      );
    }
    if (hint) out(hint);
    if (worktreeExists) return { path: target, branch, defaultBranch, created: false, from: 'session' };
    if (hasLocal) {
      const upstream = await gitMaybe(git, top, ['config', '--get', `branch.${branch}.merge`]);
      if (upstream) assertNotFactoryBranch(upstream);
      await gitOk(git, top, ['worktree', 'add', target, branch], 'git worktree add');
      return { path: target, branch, defaultBranch, created: true, from: 'session' };
    }
    const remoteRef = `refs/remotes/origin/${branch}`;
    await gitOk(
      git,
      top,
      ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', 'origin', `+${branchRef}:${remoteRef}`],
      `git fetch ${branch}`,
    );
    await gitOk(git, top, ['worktree', 'add', '--track', '-b', branch, target, remoteRef], 'git worktree add');
    return { path: target, branch, defaultBranch, created: true, from: 'session' };
  }

  if (takeoverRun && onForge?.has(takeoverRun.branch)) {
    const appRoots = i.appRoots ?? [];
    return takeOver({ git, top, key, defaultBranch, branch, target, run: takeoverRun, reviewed, appRoots, out });
  }
  if (reviewed !== undefined) {
    throw new StartRefused(
      'reviewed-without-takeover',
      `--reviewed applies only to a failed or cancelled run whose branch is still on the forge; ${key} has none`,
    );
  }
  if (takeoverRun) {
    out(
      `Run branch ${terminalLine(takeoverRun.branch)} is no longer on the forge; ${branch} starts from ${defaultBranch}.`,
    );
  }

  const remoteRef = `refs/remotes/origin/${branch}`;
  const hasRemote =
    !takeoverRun && (await gitMaybe(git, top, ['rev-parse', '--verify', '--quiet', remoteRef])) !== null;
  const args = hasRemote
    ? ['worktree', 'add', '--track', '-b', branch, target, remoteRef]
    : ['worktree', 'add', '--no-track', '-b', branch, target, `refs/remotes/origin/${defaultBranch}`];
  await gitOk(git, top, args, 'git worktree add');
  return { path: target, branch, defaultBranch, created: true, from: hasRemote ? 'session' : 'base' };
}

async function takeOver(t: {
  git: Git;
  top: string;
  key: string;
  defaultBranch: string;
  branch: string;
  target: string;
  run: TakeoverRequest;
  reviewed: string | undefined;
  appRoots: readonly string[];
  out: (line: string) => void;
}): Promise<PreparedWorktree> {
  const { git, top, key, branch, target, run, reviewed, out } = t;
  const runName = terminalLine(run.branch);
  const r = await takeoverCheck({
    git,
    top,
    key,
    defaultBranch: t.defaultBranch,
    run,
    ...(reviewed !== undefined ? { reviewed } : {}),
    appRoots: t.appRoots,
    out,
  });
  if (r.hits.length > 0 && reviewed === undefined) {
    // The CLI prints the hits (`path  class`) from the typed refusal and exits 3; nothing is printed here.
    throw new StartRefused(
      'takeover-hits',
      `${run.branch} at ${r.commit} changes ${r.hits.length} file(s) that would load unseen; nothing was created. ` +
        `Read them on the forge, then open exactly that commit with: factory start ${key} --agent claude --reviewed ${r.commit}`,
      { hits: r.hits, commit: r.commit },
    );
  }
  out(`Takeover check of ${runName} at ${r.commit} (merge base ${r.mergeBase}):`);
  if (r.hits.length === 0) out('  no instruction, settings, dependency or guardrail file changed');
  for (const h of r.hits) out(`  ${terminalLine(h.path)}  ${h.class}${h.note ? `  (${terminalLine(h.note)})` : ''}`);
  if (reviewed !== undefined && r.commit !== r.fetchedHead) {
    out(`Opening the reviewed commit ${r.commit}, not the branch head ${r.fetchedHead}.`);
  }
  // A new branch at the commit, tracking nothing: never `factory/**`, never its upstream. Git LFS
  // downloads nothing on this checkout (review nit, §12 call b): a run-written `.lfsconfig` could
  // point the smudge filter at another server with the person's credentials.
  await gitOk(
    git,
    top,
    ['worktree', 'add', '--no-track', '-b', branch, target, r.commit],
    'git worktree add',
    TAKEOVER_CHECKOUT_ENV,
  );
  const opened = await gitOk(git, target, ['rev-parse', 'HEAD'], 'git rev-parse');
  if (opened !== r.commit) throw new StartRefused('git-failed', `the worktree is at ${opened}, not ${r.commit}`);
  out(`${branch} starts at ${r.commit} from run branch ${runName}.`);
  out('Git LFS content was not downloaded (GIT_LFS_SKIP_SMUDGE=1); check .lfsconfig before: git lfs pull');
  if (run.prNumber !== null) out(`Close pull request #${run.prNumber}: its run is superseded by your session.`);
  return {
    path: target,
    branch,
    defaultBranch: t.defaultBranch,
    created: true,
    from: 'takeover',
    commit: r.commit,
    hits: r.hits,
  };
}
