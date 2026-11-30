// The real dependencies of the CLI: process I/O, git, the GitHub device flow, `@asf/spec`,
// `@asf/launcher` and the start-up script.
import { execFile, spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import type { SpecApi } from '@asf/api';
import type { CliDeps, Launcher } from './deps.js';
import { githubDeviceFlow } from './device-flow.js';
import { CliError } from './errors.js';

/** Overrides where `factory up` finds the start-up script. */
export const UP_SCRIPT_ENV = 'ASF_UP_SCRIPT';

/** Runs `git` with hooks, fsmonitor and pagers off; resolves stdout, or null on any failure. */
function gitOut(cwd: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolveOut) => {
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      { cwd, timeout: 10_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' } },
      (err, stdout) => resolveOut(err ? null : stdout.trim() || null),
    );
  });
}

async function prompt(question: string): Promise<string | null> {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
  try {
    const answer = await new Promise<string | null>((res) => {
      rl.once('close', () => res(null));
      rl.question(question).then(res, () => res(null));
    });
    return answer;
  } finally {
    rl.close();
  }
}

function isSpecApi(v: unknown): v is SpecApi {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as SpecApi).load === 'function' &&
    typeof (v as SpecApi).checkModelMap === 'function'
  );
}

/** `@asf/spec`'s `SpecApi`: an exported object, or a factory function returning one. */
export async function loadSpecApi(): Promise<SpecApi> {
  const mod = (await import('@asf/spec')) as Record<string, unknown>;
  for (const name of ['spec', 'specApi', 'SPEC']) if (isSpecApi(mod[name])) return mod[name];
  for (const name of ['createSpecApi', 'createSpec']) {
    const f = mod[name];
    if (typeof f === 'function') {
      const v: unknown = f();
      if (isSpecApi(v)) return v;
    }
  }
  if (isSpecApi(mod)) return mod;
  throw new CliError('@asf/spec does not export a SpecApi (load, checkModelMap)');
}

/** `@asf/launcher`'s `factory start`. */
export async function loadLauncher(): Promise<Launcher> {
  const mod = (await import('@asf/launcher')) as Record<string, unknown>;
  for (const name of ['launcher', 'LAUNCHER']) {
    const v = mod[name] as Launcher | undefined;
    if (v && typeof v.start === 'function') return v;
  }
  for (const name of ['start', 'startSession', 'runStart']) {
    const f = mod[name];
    if (typeof f === 'function')
      return { start: (r) => Promise.resolve(f(r)).then((c) => (typeof c === 'number' ? c : 0)) };
  }
  throw new CliError('@asf/launcher does not export start(): `factory start` is not available in this build');
}

async function upScriptPath(env: Readonly<Record<string, string | undefined>>): Promise<string | null> {
  // dist/real-deps.js → packages/cli/dist → core/scripts/poc.sh
  const candidates = [env[UP_SCRIPT_ENV], fileURLToPath(new URL('../../../scripts/poc.sh', import.meta.url))];
  for (const c of candidates) {
    if (!c) continue;
    try {
      await access(c);
      return c;
    } catch {
      // try the next
    }
  }
  return null;
}

export function realDeps(): CliDeps {
  const env = process.env;
  return {
    io: {
      out: (t) => process.stdout.write(`${t}\n`),
      err: (t) => process.stderr.write(`${t}\n`),
      prompt,
    },
    env,
    homeDir: homedir(),
    cwd: process.cwd(),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    readOrigin: (cwd) => gitOut(cwd, ['remote', 'get-url', 'origin']),
    readHead: (cwd) => gitOut(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    deviceFlow: githubDeviceFlow,
    loadSpec: loadSpecApi,
    loadLauncher,
    runScript: (path, args) =>
      new Promise((res) => {
        const child = spawn(path, [...args], { stdio: 'inherit' });
        child.on('error', () => res(127));
        child.on('exit', (code, signal) => res(code ?? (signal ? 128 : 1)));
      }),
    upScriptPath: () => upScriptPath(env),
    pollMs: 2000,
  };
}
