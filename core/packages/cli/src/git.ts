// The person's own `git`, as `factory install` uses it (v0.3 §3.5): no shell, no prompt, no
// pager, hooks and fsmonitor off, and no variable that would point git at another repository.
import { execFile } from 'node:child_process';
import type { GitRunner } from './deps.js';

/** Variables that would point git at another repository than the one asked for. */
const GIT_LOCATION_ENV = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES',
]);

/**
 * `ext::` runs a command named in a URL; a pack URL is `https://` (checked before any call), and
 * this keeps an `insteadOf` rewrite from turning it into one.
 */
const SAFE_ARGS = [
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'protocol.ext.allow=never',
] as const;

/** The most output one git call may return (`ls-tree -r` of a pack is far smaller). */
export const MAX_GIT_OUTPUT = 64 * 1024 * 1024;
/** A fetch over a slow link still ends: the lock check fails closed on a timeout. */
export const GIT_TIMEOUT_MS = 5 * 60_000;

export function makeGit(hostEnv: Readonly<Record<string, string | undefined>>): GitRunner {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(hostEnv)) if (v !== undefined && !GIT_LOCATION_ENV.has(k)) env[k] = v;
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_PAGER = 'cat';
  return (cwd, args) =>
    new Promise((resolve) => {
      execFile(
        'git',
        [...SAFE_ARGS, ...args],
        { cwd, env, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT, timeout: GIT_TIMEOUT_MS },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
          resolve({ code, stdout, stderr });
        },
      );
    });
}
