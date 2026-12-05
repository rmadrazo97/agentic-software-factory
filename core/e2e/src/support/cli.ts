// The real `factory` CLI (packages/cli, bin `dist/bin.js`) as the owner runs it: a child process
// with its own HOME (the 0600 API token and the cached GitHub user token), `ASF_API_URL` pointing
// at the world's service, and the typed answers on stdin. The GitHub device flow never runs: a
// cached user token is written first, as an earlier `factory accept` would have left it.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { API_URL_ENV, LOCAL_FILES } from '@asf/api';
import type { World } from './world.js';
import { USER_TOKEN } from './world.js';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const CLI_BIN = `${CORE}packages/cli/dist/bin.js`;
const TSC = `${CORE}node_modules/.bin/tsc`;

/**
 * Builds the CLI if its `dist/` is missing or stale (`tsc -b` is incremental: a no-op when the
 * workspace build already ran, as in CI). Call once per test file, in `beforeAll`.
 */
export async function ensureCliBuilt(): Promise<void> {
  await promisify(execFile)(TSC, ['-b', `${CORE}packages/cli`], { cwd: CORE, timeout: 180_000 });
  if (!existsSync(CLI_BIN)) throw new Error('the CLI bin was not built');
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Writes the cached GitHub user token (0600) the CLI reads instead of starting a device flow. */
export async function cacheUserToken(w: World, token = USER_TOKEN): Promise<void> {
  const now = Date.now();
  const body = {
    v: 1,
    token,
    obtainedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 8 * 60 * 60 * 1000).toISOString(),
  };
  await w.writePrivate(LOCAL_FILES.userToken, `${JSON.stringify(body)}\n`);
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Runs `factory <args>` at a terminal: under `script`, which gives the CLI a pseudo-terminal for
 * stdin and stdout, as a person typing would have (accept never reads piped input: review M2).
 * The terminal merges stdout and stderr into `stdout`, with \r\n folded to \n.
 */
export async function factoryAtTerminal(w: World, args: string[], typed: string): Promise<CliResult> {
  const command = [process.execPath, CLI_BIN, ...args].map(shellQuote).join(' ');
  const r = await factory(w, args, typed, ['script', '-qec', command, '/dev/null']);
  return { ...r, stdout: r.stdout.replace(/\r\n/g, '\n') };
}

/** Where and how the CLI runs: v0.2 `factory start` runs in the person's clone with a fake `claude` on PATH. */
export interface CliPlace {
  cwd?: string;
  env?: Record<string, string>;
}

/** Runs `factory <args>` against the world's service (stdin piped: not a terminal). */
export function factory(
  w: World,
  args: string[],
  stdin = '',
  argv?: string[],
  place: CliPlace = {},
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const [file, ...rest] = argv ?? [process.execPath, CLI_BIN, ...args];
    const child = spawn(file as string, rest, {
      cwd: place.cwd ?? w.home,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: w.home,
        LANG: 'C.UTF-8',
        [API_URL_ENV]: w.svc.apiUrl,
        NO_COLOR: '1',
        ASF_DETAIL: '1', // AU-14: the full output these tests read; top-down summaries are tested in packages/cli
        ...place.env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(stdin);
  });
}
