import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_CLEAR_LIST, CLAUDE_NEVER_FLAGS, LAUNCHER_FLAGS, MCP_SERVER_NAME, MCP_SESSION_PATH } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { childEnv, claudeArgs, resolveAgentBinary, writeSessionFiles } from './claude.js';
import { sessionMcpUrl } from './start.js';
import { StartRefused } from './types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'asf-launcher-unit-'));
  dirs.push(d);
  return d;
}

describe('claudeArgs', () => {
  it('is exactly the launcher flags (snapshot)', () => {
    const args = claudeArgs({ mcpConfig: '/t/mcp.json', kit: '/t/session-kit.md' });
    expect(args).toEqual([
      '--mcp-config',
      '/t/mcp.json',
      '--strict-mcp-config',
      '--append-system-prompt-file',
      '/t/session-kit.md',
    ]);
    const flags = args.filter((a) => a.startsWith('-'));
    expect(flags).toEqual([...LAUNCHER_FLAGS]);
    for (const never of [...CLAUDE_NEVER_FLAGS, '-p', '--print', '--permission-mode', '--model']) {
      expect(args).not.toContain(never);
    }
  });
});

describe('childEnv', () => {
  it('removes every clear-list variable and keeps the rest', () => {
    const host: Record<string, string | undefined> = { PATH: '/bin', HOME: '/h', LANG: 'C', UNSET: undefined };
    for (const k of CLAUDE_CLEAR_LIST) host[k] = 'value-that-must-not-pass';
    const { env, cleared } = childEnv(host);
    expect(env).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C' });
    expect(cleared).toEqual([...CLAUDE_CLEAR_LIST].sort());
  });

  it.each(CLAUDE_CLEAR_LIST)('clears %s on its own', (name) => {
    const { env, cleared } = childEnv({ PATH: '/bin', [name]: 'x' });
    expect(env).toEqual({ PATH: '/bin' });
    expect(cleared).toEqual([name]);
  });
});

describe('resolveAgentBinary', () => {
  it('skips relative PATH entries and non-executables', () => {
    const root = tmp();
    const rel = join(root, 'rel');
    const noexec = join(root, 'noexec');
    const good = join(root, 'good');
    for (const d of [rel, noexec, good]) mkdirSync(d);
    writeFileSync(join(noexec, 'claude'), '#!/bin/sh\n', { mode: 0o644 });
    writeFileSync(join(good, 'claude'), '#!/bin/sh\n');
    chmodSync(join(good, 'claude'), 0o755);
    const path = ['.', '', 'rel', noexec, good].join(':');
    expect(resolveAgentBinary('claude', path)).toBe(join(good, 'claude'));
  });

  it('refuses when nothing is found', () => {
    expect(() => resolveAgentBinary('claude', '.:relative')).toThrow(/not on PATH/);
  });
});

describe('writeSessionFiles', () => {
  it('writes 0600 files in a 0700 folder and removes them', () => {
    const root = tmp();
    const f = writeSessionFiles({ tmpDir: root, mcpUrl: 'http://127.0.0.1:7462/session', kitText: 'kit' });
    expect(statSync(f.dir).mode & 0o777).toBe(0o700);
    expect(statSync(f.mcpConfig).mode & 0o777).toBe(0o600);
    expect(statSync(f.kit).mode & 0o777).toBe(0o600);
    // v0.3 §3.6: the config holds the URL only, no header and no token.
    expect(JSON.parse(readFileSync(f.mcpConfig, 'utf8'))).toEqual({
      mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url: 'http://127.0.0.1:7462/session' } },
    });
    f.remove();
    expect(() => statSync(f.dir)).toThrow();
  });
});

describe('sessionMcpUrl', () => {
  it('keeps the loopback origin and always names /session', () => {
    expect(sessionMcpUrl('http://127.0.0.1:7462/mcp')).toBe(`http://127.0.0.1:7462${MCP_SESSION_PATH}`);
    expect(sessionMcpUrl('http://[::1]:7462/')).toBe(`http://[::1]:7462${MCP_SESSION_PATH}`);
    expect(sessionMcpUrl('http://localhost:7462/session#x')).toBe(`http://localhost:7462${MCP_SESSION_PATH}`);
  });

  it('refuses a non-loopback host, https, credentials and a query', () => {
    for (const u of [
      'http://example.com/mcp',
      'https://127.0.0.1/mcp',
      'http://a:b@127.0.0.1/mcp',
      'http://127.0.0.1/mcp?t=1',
      'nope',
    ]) {
      expect(() => sessionMcpUrl(u), u).toThrow(StartRefused);
    }
  });
});
