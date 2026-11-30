// Plumbing-only git helpers (§7): no working tree, no hooks, no user or system config. Used by
// the fakes and the forge contract; the publish step (WP-13) follows the same rules.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface GitResult {
  stdout: string;
  /** The raw bytes of stdout (blobs). */
  stdoutBuffer: Buffer;
  stderr: string;
  code: number;
}

/** Fixed identity and isolation for every git call the factory makes. */
export const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'asf',
  GIT_AUTHOR_EMAIL: 'asf@invalid',
  GIT_COMMITTER_NAME: 'asf',
  GIT_COMMITTER_EMAIL: 'asf@invalid',
  LC_ALL: 'C',
};

/** `-c` options on every call: hooks and fsmonitor off, so repository config cannot run code. */
export const GIT_SAFE_ARGS = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

export function git(
  args: readonly string[],
  o: { cwd?: string; gitDir?: string; input?: string | Buffer; env?: Record<string, string>; check?: boolean } = {},
): Promise<GitResult> {
  const full = [...GIT_SAFE_ARGS, ...(o.gitDir ? ['--git-dir', o.gitDir] : []), ...args];
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      full,
      {
        cwd: o.cwd,
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmpdir(), ...GIT_ENV, ...o.env },
        maxBuffer: 256 * 1024 * 1024,
        encoding: 'buffer',
      },
      (err, stdout, stderr) => {
        const code = err
          ? typeof (err as { code?: unknown }).code === 'number'
            ? (err as { code: number }).code
            : 1
          : 0;
        const res = { stdout: stdout.toString('utf8'), stdoutBuffer: stdout, stderr: stderr.toString('utf8'), code };
        if (code !== 0 && o.check !== false) reject(new Error(`git ${args[0]} failed (${code}): ${res.stderr.trim()}`));
        else resolve(res);
      },
    );
    if (o.input !== undefined) child.stdin?.end(o.input);
    else child.stdin?.end();
  });
}

/** The commit a ref points at, or null. */
export async function revParse(gitDir: string, ref: string): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { gitDir, check: false });
  return r.code === 0 ? r.stdout.trim() : null;
}

/**
 * Makes a commit from `parent` (null: no parent) with `files` written and `deletes` removed,
 * using a private index file. Returns the commit SHA. Does not move any ref.
 */
export async function commitFiles(
  gitDir: string,
  i: {
    parent: string | null;
    files?: Record<string, string | Buffer>;
    deletes?: string[];
    message: string;
    env?: Record<string, string>;
  },
): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'asf-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index'), ...i.env };
  try {
    if (i.parent) await git(['read-tree', i.parent], { gitDir, env });
    else await git(['read-tree', '--empty'], { gitDir, env });
    for (const [path, content] of Object.entries(i.files ?? {})) {
      const blob = (await git(['hash-object', '-w', '--stdin'], { gitDir, env, input: content })).stdout.trim();
      await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { gitDir, env });
    }
    if (i.deletes?.length) {
      // `update-index --force-remove` needs a work tree; `--index-info` with mode 0 removes the entry in a bare repo.
      const format = (await git(['rev-parse', '--show-object-format'], { gitDir, env })).stdout.trim();
      const zero = '0'.repeat(format === 'sha256' ? 64 : 40);
      const input = i.deletes.map((path) => `0 ${zero}\t${path}\0`).join('');
      await git(['update-index', '-z', '--index-info'], { gitDir, env, input });
    }
    const tree = (await git(['write-tree'], { gitDir, env })).stdout.trim();
    const args = ['commit-tree', tree, ...(i.parent ? ['-p', i.parent] : []), '-m', i.message];
    return (await git(args, { gitDir, env })).stdout.trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
