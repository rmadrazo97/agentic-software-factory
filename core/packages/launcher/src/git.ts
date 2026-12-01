// The launcher's own git calls, in the person's repository. Hooks and fsmonitor are off for
// these calls: creating the worktree must not run code before the person has opened it.
import { execFile } from 'node:child_process';
import { StartRefused } from './types.js';

/** Variables that would point git at another repository than the one asked for. */
const GIT_LOCATION_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES',
];

const SAFE_ARGS = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

/**
 * The most output one git call may return (review m5). `ls-tree -r -z` of a repository with about
 * a million paths fits; a larger one still fails closed (`git-failed`), never passes unchecked.
 */
export const MAX_GIT_OUTPUT = 256 * 1024 * 1024;

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** `extraEnv` adds variables for this one call (e.g. `GIT_LFS_SKIP_SMUDGE` for a takeover checkout). */
export type Git = (
  cwd: string,
  args: readonly string[],
  extraEnv?: Readonly<Record<string, string>>,
) => Promise<GitResult>;

export function makeGit(hostEnv: Readonly<Record<string, string | undefined>>): Git {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(hostEnv)) {
    if (v !== undefined && !GIT_LOCATION_ENV.includes(k)) env[k] = v;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  return (cwd, args, extraEnv) =>
    new Promise((resolve) => {
      execFile(
        'git',
        [...SAFE_ARGS, ...args],
        // Review m5: `ls-tree -r` and `diff --raw` of a large repository run to tens of MiB.
        { cwd, env: extraEnv ? { ...env, ...extraEnv } : env, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
          resolve({ code, stdout, stderr });
        },
      );
    });
}

/** Runs git and returns trimmed stdout, or throws `git-failed` with git's first error line. */
export async function gitOk(
  git: Git,
  cwd: string,
  args: readonly string[],
  what: string,
  extraEnv?: Readonly<Record<string, string>>,
): Promise<string> {
  const r = await git(cwd, args, extraEnv);
  if (r.code !== 0) {
    const line = r.stderr.split('\n').find((l) => l.trim() !== '') ?? `exit ${r.code}`;
    throw new StartRefused('git-failed', `${what} failed: ${line.trim()}`);
  }
  return r.stdout.trim();
}

/** Trimmed stdout, or null when git exits non-zero. */
export async function gitMaybe(git: Git, cwd: string, args: readonly string[]): Promise<string | null> {
  const r = await git(cwd, args);
  return r.code === 0 ? r.stdout.trim() : null;
}

export interface WorktreeEntry {
  path: string;
  /** `refs/heads/<name>`, or null when detached or bare. */
  branchRef: string | null;
}

/** Parses `git worktree list --porcelain`. */
export function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = [];
  let cur: WorktreeEntry | null = null;
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice('worktree '.length), branchRef: null };
      out.push(cur);
    } else if (cur && line.startsWith('branch ')) {
      cur.branchRef = line.slice('branch '.length);
    }
  }
  return out;
}
