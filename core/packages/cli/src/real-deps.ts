// The real dependencies of the CLI: process I/O, git, the GitHub device flow, `@asf/spec`,
// `@asf/launcher` and the start-up script; and for `factory migrate` the service's config module.
import { execFile, spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { connect as netConnect } from 'node:net';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { factoryStart } from '@asf/launcher';
import { spec, validateFactory } from '@asf/spec';
import type { CliDeps } from './deps.js';
import { githubDeviceFlow, githubDeviceSignIn } from './device-flow.js';
import { makeGit } from './git.js';
import { osCopyText, osSecretStore, realToolRunner } from './os-secrets.js';

/**
 * AU-20: the platform's own opener (`open` on macOS, `xdg-open` elsewhere), never through a shell,
 * detached so the CLI exits at once. False when it could not be started.
 */
function openInBrowser(path: string): Promise<boolean> {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
  return new Promise((res) => {
    try {
      const child = spawn(cmd, [path], { stdio: 'ignore', detached: true });
      child.on('error', () => res(false));
      child.on('spawn', () => {
        child.unref();
        res(true);
      });
    } catch {
      res(false);
    }
  });
}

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

/** AU-11: whether something accepts a TCP connection on 127.0.0.1:`port` within a second. */
export function probeLoopbackPort(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((res) => {
    const s = netConnect({ host: '127.0.0.1', port });
    const done = (ok: boolean) => {
      s.destroy();
      res(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Both ends are terminals: a person typing, not a pipe, a file or an agent's tool (review M2). */
export function isInteractive(
  stdin: { isTTY?: boolean } = process.stdin,
  stdout: { isTTY?: boolean } = process.stdout,
): boolean {
  return stdin.isTTY === true && stdout.isTTY === true;
}

/** One line typed at the terminal. Never reads piped input: without a terminal it answers null. */
export async function prompt(
  question: string,
  stdin: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  stdout: { isTTY?: boolean } = process.stdout,
): Promise<string | null> {
  if (!isInteractive(stdin, stdout)) return null;
  const rl = createInterface({ input: stdin, output: process.stderr, terminal: true });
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

/**
 * Sign-in item 25: one line typed at the terminal and not echoed (a client secret). The question is
 * shown; the keys typed after it are swallowed. Never reads piped input.
 */
export async function promptSecret(
  question: string,
  stdin: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  stdout: { isTTY?: boolean } = process.stdout,
): Promise<string | null> {
  if (!isInteractive(stdin, stdout)) return null;
  let muted = false;
  const sink = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stderr.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: stdin, output: sink, terminal: true });
  try {
    const answer = new Promise<string | null>((res) => {
      rl.once('close', () => res(null));
      rl.question(question).then(res, () => res(null));
    });
    muted = true;
    return await answer;
  } finally {
    muted = false;
    rl.close();
    process.stderr.write('\n');
  }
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

/** WP8b: the person's own `gh`, no shell, no prompt, no pager; JSON on stdin when given. */
function runGh(
  env: Readonly<Record<string, string | undefined>>,
  args: readonly string[],
  input?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((res) => {
    const child = spawn('gh', [...args], {
      env: { ...env, GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr += d;
    });
    child.on('error', () => res({ code: 127, stdout, stderr: 'gh not found' }));
    child.on('close', (code) => res({ code: code ?? 1, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
}

export function realDeps(): CliDeps {
  const env = process.env;
  const tools = realToolRunner(env);
  return {
    io: {
      out: (t) => process.stdout.write(`${t}\n`),
      err: (t) => process.stderr.write(`${t}\n`),
      prompt: (q) => prompt(q),
      promptSecret: (q) => promptSecret(q),
      isInteractive: () => isInteractive(),
    },
    env,
    homeDir: homedir(),
    probePort: (port) => probeLoopbackPort(port), // AU-11
    cwd: process.cwd(),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    readOrigin: (cwd) => gitOut(cwd, ['remote', 'get-url', 'origin']),
    readHead: (cwd) => gitOut(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']),
    deviceFlow: githubDeviceFlow,
    loadValidator: async () => validateFactory,
    loadSpecLock: async () => spec,
    loadSpecExplain: async () => (files, target, opts) => spec.explain(files, target, opts),
    // WP6c: loaded only by `factory migrate`, and by the remote MCP door's setup and doctor rows on a
    // `service.yaml` (the service's config module, nothing else of it).
    loadServiceConfigApi: async () => {
      const c = await import('@asf/service/config');
      return {
        loadServiceConfig: (path, home) => c.loadServiceConfig(path, home),
        startConfigOf: (loaded, files, host, home) =>
          c.mergeHostConfig(host, c.appliedSettingsOf(loaded, c.harnessAuthSecretNameOf(files)), home),
        parseServiceConfig: (raw) => c.parseServiceConfig(raw),
      };
    },
    git: makeGit(env),
    gh: (args, input) => runGh(env, args, input), // WP8b
    loadLauncher: async () => factoryStart,
    runScript: (path, args) =>
      new Promise((res) => {
        const child = spawn(path, [...args], { stdio: 'inherit' });
        child.on('error', () => res(127));
        child.on('exit', (code, signal) => res(code ?? (signal ? 128 : 1)));
      }),
    upScriptPath: () => upScriptPath(env),
    pollMs: 2000,
    openFile: (path) => openInBrowser(path), // AU-20
    // Sign-in [12]: the device flow with refresh, the OS keychain, the clipboard and the browser.
    deviceSignIn: githubDeviceSignIn,
    // No `instance` here: the entry's key already names the instance (`local.<name>`), so a named
    // instance's fallback file is `signin-local.<name>.json` in the default folder, one per instance.
    secretStore: osSecretStore({ platform: process.platform, env, homeDir: homedir(), run: tools }),
    copyText: osCopyText(process.platform, env, tools),
    openUrl: (url) => openInBrowser(url),
  };
}
