// The conformance scripts' refusals, on the scripts themselves with stand-in commands on PATH: what
// must never touch a host that has E2B or a deployment's files, and what must never print PASSED.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '../../../scripts');
let dir: string;
let bin: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'asf-conf-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stub = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const run = (cmd: string, args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(cmd, args, {
    env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, ...env },
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
};

describe('install-embed.sh up', () => {
  const embed = () => join(dir, 'embed');
  const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '');
  const up = (env: Record<string, string>) =>
    run('bash', [join(scripts, 'conformance-host/install-embed.sh'), 'up', '10.0.0.1'], {
      EMBED_DIR: embed(),
      TEAM_API_KEY: 'fake-key',
      ...env,
    });
  /** `docker` lists `held` for `ps` or `volume ls`; `curl` marks that the install went on, and stops it. */
  const host = (o: { ps?: string; volume?: string; fails?: boolean } = {}) => {
    stub(
      'docker',
      `echo "docker $*" >>"${dir}/calls"\n${o.fails ? 'exit 1' : `case $1 in ps) printf '%s' '${o.ps ?? ''}' ;; volume) printf '%s' '${o.volume ?? ''}' ;; esac`}`,
    );
    stub('curl', `echo curl >>"${dir}/calls"\nexit 9`);
  };
  const refused = (r: { code: number | null; out: string }, why: string) => {
    expect(r.code).toBe(1);
    expect(r.out).toContain(`install-embed: refused: ${why}`);
    expect(calls()).not.toContain('curl');
    expect(calls()).not.toContain('docker compose');
  };

  it('refuses a host nobody called throwaway, before it asks or writes anything', () => {
    host();
    refused(up({}), 'this is for a throwaway host only');
    refused(up({ GITHUB_ACTIONS: 'false', ASF_THROWAWAY_HOST: 'yes' }), 'this is for a throwaway host only');
    expect(calls()).toBe('');
    expect(existsSync(embed())).toBe(false);
  });

  it('refuses a folder that holds anything, and leaves it as it was', () => {
    host();
    mkdirSync(embed());
    writeFileSync(join(embed(), '.env'), 'TEAM_API_KEY=live\n');
    refused(up({ ASF_THROWAWAY_HOST: '1' }), `${embed()} is not empty`);
    expect(readdirSync(embed())).toEqual(['.env']);
    expect(readFileSync(join(embed(), '.env'), 'utf8')).toBe('TEAM_API_KEY=live\n');
  });

  it('refuses a host with a container or a volume of the project e2b, or whose docker does not answer', () => {
    host({ ps: 'c1' });
    refused(up({ GITHUB_ACTIONS: 'true' }), 'this host has a compose project named e2b');
    host({ volume: 'e2b_pgdata' });
    refused(up({ GITHUB_ACTIONS: 'true' }), 'this host has a compose project named e2b');
    host({ fails: true });
    refused(up({ GITHUB_ACTIONS: 'true' }), 'docker did not say');
    expect(calls()).toContain('label=com.docker.compose.project=e2b');
    expect(existsSync(embed())).toBe(false);
  });

  it('goes on to the download on a clean throwaway host, by either name', () => {
    for (const env of [{ GITHUB_ACTIONS: 'true' }, { ASF_THROWAWAY_HOST: '1' }] as Record<string, string>[]) {
      rmSync(join(dir, 'calls'), { force: true });
      host();
      expect(up(env).out).not.toContain('refused');
      expect(calls()).toContain('curl');
    }
  });
});

describe('config.mjs', () => {
  const script = join(scripts, 'conformance-host/config.mjs');

  it('refuses without a folder, or with more than one', () => {
    for (const args of [[], [''], [dir, dir]]) {
      const r = run(process.execPath, [script, ...args]);
      expect(r.code).toBe(1);
      expect(r.out).toContain('conformance-host: refused: name the folder');
    }
  });

  it('refuses a folder that holds one of its files, and leaves that file as it was', () => {
    for (const name of ['service.yaml', 'probes.json', 'envoy.nft']) {
      const d = join(dir, `of-${name}`);
      mkdirSync(d);
      writeFileSync(join(d, name), 'a deployment’s own\n');
      const r = run(process.execPath, [script, d]);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`refused: ${join(d, name)} exists`);
      expect(readdirSync(d)).toEqual([name]);
      expect(readFileSync(join(d, name), 'utf8')).toBe('a deployment’s own\n');
    }
    // And the write itself never replaces: a file that appears after the look stops it.
    expect(readFileSync(script, 'utf8')).toMatch(/writeFileSync\([^\n]*flag: 'wx'/);
  });
});

describe('conformance.sh', () => {
  /** The command of a run where every case passes, and vitest ends with `last`. */
  const command = (last: string) => {
    for (const cmd of ['ip', 'iptables']) stub(cmd, `echo "${cmd} $*" >>"${dir}/cleaned"\nexit 1`);
    const report = {
      numPassedTests: 2,
      numFailedTests: 0,
      numPendingTests: 0,
      numTodoTests: 0,
      testResults: [{ assertionResults: [{ status: 'passed', fullName: 'a case' }] }],
    };
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
    stub('id', 'echo 0');
    stub('pnpm', `for a; do case $a in --outputFile.json=*) cp "${dir}/report.json" "\${a#*=}" ;; esac; done\n${last}`);
    writeFileSync(join(dir, 'c'), '');
    const files = ['--config', join(dir, 'c'), '--probes', join(dir, 'c'), '--out', join(dir, 'out.txt')];
    return [join(scripts, 'conformance.sh'), '--adapter', 'e2b', '--proxy', 'envoy', ...files];
  };
  const ENVOY_BIN = '/nonexistent/envoy';
  /** That run, where vitest exits with `code`. */
  const conformance = (code: number) => run('bash', command(`exit ${code}`), { ENVOY_BIN });

  it('passes when every case passed and vitest ended well', () => {
    const r = conformance(0);
    expect(r.out).toContain('conformance: PASSED');
    expect(r.code).toBe(0);
  });

  it('fails when vitest exits non-zero although no case failed (a hook)', () => {
    const r = conformance(1);
    expect(r.out).toContain('proxy: vitest ended with exit code 1');
    expect(r.out).toContain('sandbox-egress: vitest ended with exit code 1');
    expect(r.out).toContain('conformance: FAILED');
    expect(r.out).not.toContain('PASSED');
    expect(r.code).toBe(1);
  });

  it('takes the stand-in for another machine away at its end', () => {
    // Every command of the clean-up fails here (there is nothing to take away): the result stands.
    expect(conformance(0).code).toBe(0);
    const all = readFileSync(join(dir, 'cleaned'), 'utf8');
    for (const what of [
      'ip netns del asf-outside',
      'ip netns del asf-beyond',
      'ip link del asf-out0',
      'iptables -D FORWARD',
    ])
      expect(all).toContain(what);
  });

  it.each([
    ['', 'SIGTERM', 143],
    ['', 'SIGINT', 130],
    ["trap '' TERM", 'SIGTERM', 143],
  ] as const)(
    'ended half way it stops the suite first, then cleans (%s %s)',
    async (ignores, signal, code) => {
      const log = join(dir, 'cleaned');
      // A suite that goes on setting things up, from a process of its own, as vitest's workers are.
      const args = command(`${ignores}\n(while :; do echo set-up >>"${log}"; sleep 0.05; done) &\nwait`);
      const p = spawn('bash', args, {
        env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, ENVOY_BIN },
        stdio: 'ignore',
      });
      const ended = new Promise((resolve) => p.once('exit', resolve));
      await expect.poll(() => existsSync(log), { timeout: 10_000 }).toBe(true);
      p.kill(signal);
      expect(await ended).toBe(code);
      const did = readFileSync(log, 'utf8');
      // Nothing is set up after the clean-up began, nor later.
      const lines = did.trimEnd().split('\n');
      const cleaning = lines.slice(lines.findIndex((l) => l !== 'set-up'));
      expect(cleaning[0]).toContain('iptables -D FORWARD');
      expect(cleaning).not.toContain('set-up');
      expect(cleaning.at(-1)).toBe('ip netns del asf-beyond');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(readFileSync(log, 'utf8')).toBe(did);
    },
    20_000,
  );
});

describe('outside-clean.sh', () => {
  it('without root it takes nothing away, and says so', () => {
    for (const cmd of ['ip', 'iptables']) stub(cmd, `echo "${cmd} $*" >>"${dir}/cleaned"`);
    const clean = () => run('bash', [join(scripts, 'conformance-host/outside-clean.sh')]);
    stub('id', 'echo 1000');
    expect(clean()).toEqual({ code: 1, out: 'outside-clean: run as root: nothing was taken away\n' });
    expect(existsSync(join(dir, 'cleaned'))).toBe(false);
    stub('id', 'echo 0');
    expect(clean()).toEqual({ code: 0, out: '' });
    expect(existsSync(join(dir, 'cleaned'))).toBe(true);
  });
});
