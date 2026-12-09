// #18 (AU-11, proposed decision 92): the named-instance derivation. `default` is today's install
// (same folders, files and ports); every other name gets its own folders and a port block whose
// Postgres socket number is never a TCP port of any block. poc.sh keeps its own copy of the
// constants (bash cannot import them): the last cases hold the two copies equal, the last one by
// sourcing poc.sh (never poc-setup.sh) with a temporary HOME and no-op open/xdg-open/limactl.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCEPT_LISTEN } from './deploy.js';
import {
  DEFAULT_INSTANCE,
  DEFAULT_PORTS,
  INSTANCE_ENV,
  INSTANCE_NAME_RE,
  INSTANCES_DIR,
  instanceConfigDir,
  instanceDataDir,
  instanceLocalFile,
  instancePortBlock,
  isInstanceName,
  LOCAL_FILES,
  PORT_BLOCK_BASE,
  PORT_BLOCK_COUNT,
  PORT_BLOCK_STEP,
} from './local.js';

describe('#18: instance derivation', () => {
  it("`default` is today's install: the same folders, files and ports", () => {
    expect(DEFAULT_INSTANCE).toBe('default');
    expect(INSTANCE_ENV).toBe('ASF_INSTANCE');
    expect(instanceConfigDir()).toBe('.config/asf');
    expect(instanceConfigDir('default')).toBe(LOCAL_FILES.dir);
    expect(instanceDataDir('default')).toBe('.local/share/asf');
    for (const name of Object.keys(LOCAL_FILES).filter((k) => k !== 'dir') as Exclude<
      keyof typeof LOCAL_FILES,
      'dir'
    >[]) {
      expect(instanceLocalFile(name)).toBe(LOCAL_FILES[name]);
      expect(instanceLocalFile(name, 'default')).toBe(LOCAL_FILES[name]);
    }
    expect(instancePortBlock(0)).toEqual({ api: 7461, mcp: 7462, accept: 7463, pg: 7463 });
    expect(instancePortBlock(0)).toMatchObject(DEFAULT_PORTS);
  });

  it('a named instance has its own folders and the same file names inside them', () => {
    expect(instanceConfigDir('acme')).toBe(`${INSTANCES_DIR}/acme`);
    expect(instanceConfigDir('acme')).toBe('.config/asf/instances/acme');
    expect(instanceDataDir('acme')).toBe('.local/share/asf/instances/acme');
    expect(instanceLocalFile('apiToken', 'acme')).toBe('.config/asf/instances/acme/api-token');
    expect(instanceLocalFile('serviceConfig', 'acme')).toBe('.config/asf/instances/acme/service.yaml');
    expect(instanceLocalFile('slackTeamApiToken', 'acme')).toBe('.config/asf/instances/acme/api-token-slack-team');
    // No named instance's folder is another's, or the default's.
    expect(instanceConfigDir('acme')).not.toBe(instanceConfigDir('beta'));
    expect(instanceConfigDir('acme').startsWith(`${instanceConfigDir('default')}/instances/`)).toBe(true);
  });

  it('port blocks step by 10 from 7461; a named block puts Postgres on its fourth number', () => {
    expect(PORT_BLOCK_BASE).toBe(DEFAULT_PORTS.api);
    expect(instancePortBlock(1)).toEqual({ api: 7471, mcp: 7472, accept: 7473, pg: 7474 });
    expect(instancePortBlock(2)).toEqual({ api: 7481, mcp: 7482, accept: 7483, pg: 7484 });
    expect(instancePortBlock(PORT_BLOCK_COUNT - 1).api).toBe(7461 + 10 * 99);
  });

  it("no block's Postgres socket number is a TCP port of any block, and no two blocks share a TCP port", () => {
    const tcp = new Map<number, number>();
    for (let n = 0; n < PORT_BLOCK_COUNT; n += 1) {
      const b = instancePortBlock(n);
      for (const p of [b.api, b.mcp, b.accept]) {
        expect(tcp.has(p), `port ${p} of block ${n}`).toBe(false);
        tcp.set(p, n);
      }
      expect(b.api).toBeLessThan(65536);
    }
    for (let n = 1; n < PORT_BLOCK_COUNT; n += 1) {
      expect(tcp.has(instancePortBlock(n).pg), `pg of block ${n}`).toBe(false);
    }
    // Block 0 keeps today's socket number (7463, the default accept page's TCP port): a unix
    // socket and a TCP port of the same number do not collide, and existing installs keep it.
    expect(tcp.get(instancePortBlock(0).pg)).toBe(0);
  });

  it('an instance name is short, lower case and path-safe', () => {
    for (const ok of ['default', 'acme', 'a', 'a1', 'client-2', 'x'.repeat(16)]) {
      expect(isInstanceName(ok), ok).toBe(true);
    }
    for (const bad of ['', 'Acme', '-a', 'a-', '1a', 'a b', 'a/b', '../x', '.', 'a_b', 'x'.repeat(17), 'é']) {
      expect(isInstanceName(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('poc.sh carries the same constants and name pattern', () => {
    const poc = readFileSync(fileURLToPath(new URL('../../../scripts/poc.sh', import.meta.url)), 'utf8');
    const value = (name: string): string => {
      const m = new RegExp(`^${name}=(\\S+)`, 'm').exec(poc);
      if (!m) throw new Error(`poc.sh has no ${name}`);
      return (m[1] as string).replace(/^'(.*)'$/, '$1');
    };
    expect(Number(value('ASF_DEFAULT_API_PORT'))).toBe(DEFAULT_PORTS.api);
    expect(Number(value('ASF_DEFAULT_MCP_PORT'))).toBe(DEFAULT_PORTS.mcp);
    expect(Number(value('ASF_DEFAULT_PG_PORT'))).toBe(instancePortBlock(0).pg);
    expect(Number(value('ASF_DEFAULT_ACCEPT_PORT'))).toBe(DEFAULT_PORTS.accept);
    expect(DEFAULT_ACCEPT_LISTEN.port).toBe(DEFAULT_PORTS.accept);
    expect(Number(value('ASF_PORT_BLOCK_BASE'))).toBe(PORT_BLOCK_BASE);
    expect(Number(value('ASF_PORT_BLOCK_STEP'))).toBe(PORT_BLOCK_STEP);
    expect(Number(value('ASF_PORT_BLOCK_COUNT'))).toBe(PORT_BLOCK_COUNT);
    // Bash's =~ is ERE (no `(?:`): the same language with a plain group.
    expect(value('ASF_INSTANCE_RE')).toBe(INSTANCE_NAME_RE.source.replace('(?:', '('));
  });

  it("poc.sh derives block 2's ports and claims as instancePortBlock(2) does", () => {
    const root = mkdtempSync(join(tmpdir(), 'asf-local-block-'));
    try {
      const home = join(root, 'home');
      const bin = join(root, 'bin');
      mkdirSync(join(home, '.config/asf/instances/beta/setup'), { recursive: true, mode: 0o700 });
      mkdirSync(bin);
      for (const b of ['open', 'xdg-open', 'limactl'])
        writeFileSync(join(bin, b), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(join(home, '.config/asf/instances/beta/setup/port-base'), '7481\n', { mode: 0o600 });
      const poc = fileURLToPath(new URL('../../../scripts/poc.sh', import.meta.url));
      const out = execFileSync(
        'bash',
        [
          '-c',
          `. ${JSON.stringify(poc)}\nprintf '%s %s %s\\n' "$(asf_api_port)" "$(asf_mcp_port)" "$ASF_PG_PORT"\nasf_instance_claims beta`,
        ],
        {
          env: {
            HOME: home,
            PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
            TMPDIR: root,
            ASF_INSTANCE: 'beta',
          },
          encoding: 'utf8',
        },
      );
      const b = instancePortBlock(2);
      const [ports, ...claims] = out.trim().split('\n');
      expect(ports).toBe(`${b.api} ${b.mcp} ${b.pg}`);
      expect(claims).toEqual([b.api, b.mcp, b.accept, b.pg].map((p) => `${p} block`));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
