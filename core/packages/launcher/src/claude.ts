// Step 5 of `factory start` (plan §10, model access "Launch with your own agent"): the person's
// own interactive `claude`, unmodified. Only `LAUNCHER_FLAGS`: no `-p`, no permission flag. The
// brief is never in argv, environment or a file: the agent reads it with `get_step_input`.
// v0.3 §3.6: the 0600 MCP config (in a private 0700 folder) names the door's read-only `/session`
// endpoint and holds no secret; the person signs the agent in with their forge account.
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { CLAUDE_CLEAR_LIST, LAUNCHER_FLAGS, LAUNCHER_TAKEOVER_FLAGS, MCP_SERVER_NAME } from '@asf/api';
import { StartRefused } from './types.js';

export const MCP_CONFIG_FILE = 'mcp.json';
export const KIT_FILE = 'session-kit.md';

/**
 * The argv after the binary: exactly `LAUNCHER_FLAGS`, in that order, with their files. A takeover
 * adds `LAUNCHER_TAKEOVER_FLAGS` (review M4): the run's commit opens with no project settings, so
 * no project hook, status line or helper command runs on open.
 */
export function claudeArgs(files: { mcpConfig: string; kit: string; takeover?: boolean }): string[] {
  const [mcpConfig, strict, appendFile] = LAUNCHER_FLAGS;
  const args = [mcpConfig, files.mcpConfig, strict, appendFile, files.kit];
  if (files.takeover === true) args.push(...LAUNCHER_TAKEOVER_FLAGS);
  return args;
}

/** The child's environment: the host's, minus every clear-list variable (model access). */
export function childEnv(hostEnv: Readonly<Record<string, string | undefined>>): {
  env: Record<string, string>;
  cleared: string[];
} {
  const clear = new Set<string>(CLAUDE_CLEAR_LIST);
  const env: Record<string, string> = {};
  const cleared: string[] = [];
  for (const [k, v] of Object.entries(hostEnv)) {
    if (v === undefined) continue;
    if (clear.has(k)) cleared.push(k);
    else env[k] = v;
  }
  return { env, cleared: cleared.sort() };
}

/**
 * Finds `claude` on the person's PATH. Relative PATH entries (`.`, empty) are skipped, so a
 * binary planted in the worktree is never the one that starts.
 */
export function resolveAgentBinary(name: string, path: string | undefined): string {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = join(dir, name);
    try {
      if (!statSync(p).isFile()) continue;
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  throw new StartRefused('no-agent-binary', `${name} is not on PATH; install it and log in first`);
}

export interface SessionFiles {
  dir: string;
  mcpConfig: string;
  kit: string;
  remove(): void;
}

/** The session's `--mcp-config`: one HTTP server, its URL only. No header, token or other secret. */
export interface SessionMcpConfig {
  mcpServers: Record<typeof MCP_SERVER_NAME, { type: 'http'; url: string }>;
}

export function sessionMcpConfig(url: string): SessionMcpConfig {
  return { mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url } } };
}

/** Writes the MCP config (the door's URL only: no token, never the brief) and the fixed kit text. */
export function writeSessionFiles(i: { tmpDir?: string; mcpUrl: string; kitText: string }): SessionFiles {
  const dir = mkdtempSync(join(i.tmpDir ?? tmpdir(), 'asf-start-'));
  const mcpConfig = join(dir, MCP_CONFIG_FILE);
  const kit = join(dir, KIT_FILE);
  writeFileSync(mcpConfig, `${JSON.stringify(sessionMcpConfig(i.mcpUrl), null, 2)}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  writeFileSync(kit, i.kitText, { mode: 0o600, flag: 'wx' });
  return { dir, mcpConfig, kit, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const FORWARDED_SIGNALS = ['SIGTERM', 'SIGHUP'] as const;

/**
 * Runs the agent interactively on the person's terminal and waits for it. While it runs, Ctrl-C
 * belongs to the agent (the terminal sends it to both; the launcher ignores it), and SIGTERM or
 * SIGHUP sent to the launcher are passed on.
 */
export function runInteractive(i: {
  binary: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}): Promise<{ exitCode: number | null; signal: string | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(i.binary, i.args, { cwd: i.cwd, env: i.env, stdio: 'inherit' });
    const ignoreInt = (): void => {};
    const forward = (sig: NodeJS.Signals): void => {
      child.kill(sig);
    };
    process.on('SIGINT', ignoreInt);
    for (const s of FORWARDED_SIGNALS) process.on(s, forward);
    const done = (): void => {
      process.off('SIGINT', ignoreInt);
      for (const s of FORWARDED_SIGNALS) process.off(s, forward);
    };
    child.once('error', (e) => {
      done();
      reject(new StartRefused('no-agent-binary', `could not start ${i.binary}: ${e.message}`));
    });
    child.once('exit', (code, signal) => {
      done();
      resolve({ exitCode: code, signal });
    });
  });
}
