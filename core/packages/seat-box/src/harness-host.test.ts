// The seat-box host over the real `vm/asf-seat-runner`, run directly in its `user` mode (the
// caller's identity: no home reset, kill by session and folder). What root mode adds (the run
// user, the home reset, the pinned binary's ownership) is `vm/asf-seat-runner.test.sh`'s, run as
// root here when possible and in CI's `checks` job.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { LaunchPlan, SeatListener } from '@asf/seams';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SeatBoxHarnessHost } from './harness-host.js';
import { directSeatChannel, type SeatRunnerChannel, sshSeatChannel } from './runner-channel.js';
import { encodeSeatExecHeader, type SeatExecRequest } from './runner-protocol.js';

const RUNNER = join(import.meta.dirname, '..', 'vm', 'asf-seat-runner');
const SEAT: SeatListener = { host: '127.0.0.1', port: 7470 };
const dir = mkdtempSync(join(tmpdir(), 'asf-seat-host-test-'));
const BIN = join(dir, 'seat-claude.mjs');
writeFileSync(
  BIN,
  `#!${process.execPath}
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
const mode = process.argv[2];
if (mode === '--version') { console.log('2.1.332 (Claude Code)'); process.exit(0); }
if (mode === 'report') {
  const harness = Object.fromEntries(readdirSync('../harness').map((f) => [f, readFileSync('../harness/' + f, 'utf8')]));
  console.log(JSON.stringify({ cwd: process.cwd(), worktree: readdirSync('.'), harness, env: process.env, stdin: readFileSync(0, 'utf8') }));
  process.exit(0);
}
if (mode === 'stderr') { process.stderr.write('child says\\n'); process.exit(3); }
if (mode === 'sleep') {
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }).unref();
  setInterval(() => {}, 1000);
}
`,
);
chmodSync(BIN, 0o755);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function plan(mode: string, extra: Partial<LaunchPlan> = {}): LaunchPlan {
  return {
    argv: [BIN, mode],
    env: { PATH: '/usr/bin:/bin', HOME: '/home/owner', LANG: 'C.UTF-8' },
    stdin: 'the fixed sentence',
    files: [
      { pathRel: 'mcp.json', content: '{"token":"asfr_x"}', mode: 0o600 },
      { pathRel: 'kit.md', content: 'kit\n', mode: 0o644 },
    ],
    ...extra,
  };
}

function pidsUnder(root: string): number[] {
  const out: number[] = [];
  const prefix = resolve(root) + sep;
  for (const n of readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const cwd = readlinkSync(`/proc/${n}/cwd`);
      if (cwd.startsWith(prefix)) out.push(Number(n));
    } catch {
      // gone
    }
  }
  return out;
}

let root: string;
let channel: SeatRunnerChannel;
let host: SeatBoxHarnessHost;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'asf-seat-root-'));
  const conf = join(root, 'seat-runner.conf');
  writeFileSync(conf, `base=${join(root, 'steps')}\nharness_bin=${BIN}\n`);
  channel = directSeatChannel({
    runnerPath: RUNNER,
    env: { ASF_SEAT_RUNNER_MODE: 'user', ASF_SEAT_RUNNER_CONF: conf },
  });
  host = new SeatBoxHarnessHost({ channel, binaryPath: BIN, seat: SEAT });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const stepDir = (run: string, step: string) => join(root, 'steps', run, step);

describe('SeatBoxHarnessHost over asf-seat-runner', () => {
  it('declares itself: seat-box, holds the login (decision 47 stays open)', () => {
    expect(host.name).toBe('seat-box');
    expect(host.holdsLogin).toBe(true);
  });

  it('keeps the step layout: files in harness/, an empty worktree as cwd, argv and stdin unchanged', async () => {
    const res = await host.exec('r1', 's1', plan('report'), 30_000);
    expect(res.exitCode).toBe(0);
    const out = JSON.parse(res.stdout) as {
      cwd: string;
      worktree: string[];
      harness: Record<string, string>;
      env: Record<string, string>;
      stdin: string;
    };
    expect(out.cwd).toBe(join(stepDir('r1', 's1'), 'worktree'));
    expect(out.worktree).toEqual([]);
    expect(out.harness).toEqual({ 'mcp.json': '{"token":"asfr_x"}', 'kit.md': 'kit\n' });
    expect(out.stdin).toBe('the fixed sentence');
    // Exactly the plan's environment plus the seat listener's proxy variables.
    expect(out.env.HTTPS_PROXY).toBe('http://127.0.0.1:7470');
    expect(out.env.NO_PROXY).toContain('127.0.0.1');
    expect(out.env.HOME).toBe('/home/owner');
    expect(Object.keys(out.env).sort()).toEqual(
      ['HOME', 'LANG', 'PATH', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'].sort(),
    );
    const mode = spawnSync('stat', ['-c', '%a', join(stepDir('r1', 's1'), 'harness', 'mcp.json')], {
      encoding: 'utf8',
    });
    expect(mode.stdout.trim()).toBe('600');
    await host.kill('r1', 's1');
  });

  it("returns the child's exit code and stderr, not the runner's status line", async () => {
    const res = await host.exec('r1', 's1', plan('stderr'), 30_000);
    expect(res).toEqual({ exitCode: 3, stdout: '', stderr: 'child says\n', timedOut: false });
    await host.kill('r1', 's1');
  });

  it('runs the pinned binary only, and sets the proxy itself', async () => {
    await expect(
      host.exec('r1', 's1', { ...plan('report'), argv: ['/bin/cat', '/etc/passwd'] }, 5000),
    ).rejects.toMatchObject({ code: 'refused-binary' });
    await expect(host.exec('r1', 's1', { ...plan('report'), argv: [`${BIN}x`] }, 5000)).rejects.toMatchObject({
      code: 'refused-binary',
    });
    for (const k of ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'ALL_PROXY']) {
      const p = plan('report');
      await expect(host.exec('r1', 's1', { ...p, env: { ...p.env, [k]: 'http://evil:1' } }, 5000)).rejects.toThrow(
        /proxy/,
      );
    }
    await expect(
      host.exec('r1', 's1', { ...plan('report'), files: [{ pathRel: '../escape', content: 'x', mode: 0o644 }] }, 5000),
    ).rejects.toThrow();
    expect(existsSync(join(root, 'steps', 'r1'))).toBe(false);
  });

  it('the runner refuses another binary even when a host is configured with it', async () => {
    const other = join(dir, 'other.mjs');
    writeFileSync(other, `#!${process.execPath}\nconsole.log('ran')\n`);
    chmodSync(other, 0o755);
    const lying = new SeatBoxHarnessHost({ channel, binaryPath: other, seat: SEAT });
    await expect(lying.exec('r1', 's1', { ...plan('report'), argv: [other] }, 5000)).rejects.toMatchObject({
      code: 'refused-binary',
    });
    await lying.kill('r1', 's1');
  });

  it('kill ends a running harness and everything it started, removes the harness folder, and is idempotent', async () => {
    const running = host.exec('r1', 's1', plan('sleep'), 60_000);
    const d = stepDir('r1', 's1');
    for (let i = 0; i < 100 && pidsUnder(d).length < 2; i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(pidsUnder(d).length).toBeGreaterThanOrEqual(2);
    const t0 = Date.now();
    await host.kill('r1', 's1');
    const res = await running;
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(res.exitCode).toBeNull();
    expect(pidsUnder(d)).toEqual([]);
    expect(existsSync(join(d, 'harness'))).toBe(false);
    await host.kill('r1', 's1');
    await host.kill('r9', 's9');
    await host.kill('../x', 's1');
  });

  it('a kill racing the first exec leaves nothing running', async () => {
    const running = host.exec('r1', 's1', plan('sleep'), 60_000);
    await host.kill('r1', 's1');
    expect((await running).exitCode).toBeNull();
    expect(pidsUnder(stepDir('r1', 's1'))).toEqual([]);
    expect(existsSync(stepDir('r1', 's1'))).toBe(false);
  });

  it('a timeout ends the harness the same way', async () => {
    const res = await host.exec('r1', 's1', plan('sleep'), 500);
    expect(res.timedOut).toBe(true);
    expect(res.exitCode).toBeNull();
    expect(pidsUnder(stepDir('r1', 's1'))).toEqual([]);
    await host.kill('r1', 's1');
    expect(existsSync(stepDir('r1', 's1'))).toBe(false);
  });

  it('one step at a time; the same step may exec again (version, then the step)', async () => {
    const v = await host.exec('r1', 's1', { ...plan('--version'), files: [] }, 10_000);
    expect(v.stdout).toContain('2.1.332');
    expect((await host.exec('r1', 's1', plan('report'), 10_000)).exitCode).toBe(0);
    await expect(host.exec('r2', 's1', plan('report'), 10_000)).rejects.toThrow(/another step/);
    // A second service process is refused by the runner itself.
    const other = new SeatBoxHarnessHost({ channel, binaryPath: BIN, seat: SEAT });
    await expect(other.exec('r2', 's1', plan('report'), 10_000)).rejects.toThrow(/another step/);
    await host.kill('r1', 's1');
    expect((await host.exec('r2', 's1', plan('report'), 10_000)).exitCode).toBe(0);
    await host.kill('r2', 's1');
  });

  it('after a restart, list finds the step and kill ends it', async () => {
    await host.exec('r1', 's1', plan('report'), 10_000);
    const fresh = new SeatBoxHarnessHost({ channel, binaryPath: BIN, seat: SEAT });
    expect(await fresh.list()).toEqual([{ runId: 'r1', stepId: 's1' }]);
    expect(await fresh.list('r2')).toEqual([]);
    await fresh.kill('r1', 's1');
    expect(await fresh.list('r1')).toEqual([]);
    expect(existsSync(stepDir('r1', 's1'))).toBe(false);
  });

  it('a channel that cannot start is a transport error', async () => {
    const broken = new SeatBoxHarnessHost({
      channel: { prefix: [join(dir, 'no-such-channel')] },
      binaryPath: BIN,
      seat: SEAT,
    });
    await expect(broken.exec('r1', 's1', plan('report'), 5000)).rejects.toMatchObject({ code: 'transport' });
  });
});

describe('exec header', () => {
  const base: SeatExecRequest = { argv: [BIN], env: { PATH: '/bin' }, files: [] };
  it('refuses what the runner would refuse', () => {
    const bad: SeatExecRequest[] = [
      { ...base, argv: [] },
      { ...base, argv: ['claude'] },
      { ...base, argv: [BIN, 'a\0b'] },
      { ...base, env: { 'BAD NAME': 'x' } },
      { ...base, env: { X: 'a\0b' } },
      { ...base, files: [{ pathRel: 'a', content: 'x\0', mode: 0o600 }] },
      { ...base, files: [{ pathRel: 'a', content: 'x', mode: 0o4600 }] },
      { ...base, files: [{ pathRel: 'a', content: 'x', mode: 0o200 }] },
      { ...base, files: [{ pathRel: '/a', content: 'x', mode: 0o600 }] },
      { ...base, files: Array.from({ length: 17 }, (_, i) => ({ pathRel: `f${i}`, content: '', mode: 0o600 })) },
    ];
    for (const b of bad) expect(() => encodeSeatExecHeader(b)).toThrow(TypeError);
  });

  it('is NUL-separated fields in the runner order', () => {
    const h = encodeSeatExecHeader({
      argv: [BIN, '-p'],
      env: { A: '1' },
      files: [{ pathRel: 'mcp.json', content: '{}\n', mode: 0o600 }],
    });
    expect(h.toString('utf8').split('\0')).toEqual([
      'ASF-SEAT-EXEC-1',
      '2',
      BIN,
      '-p',
      '1',
      'A=1',
      '1',
      'mcp.json',
      '600',
      '{}\n',
      '',
    ]);
  });
});

describe('ssh channel', () => {
  it('clears every forward but the MCP port on exec, and refuses a bad target', () => {
    const ch = sshSeatChannel({ target: 'asf-seat@seat', identityFile: '/k', knownHostsFile: '/kh', mcpPort: 7462 });
    expect(ch.prefix).toContain('ClearAllForwardings=yes');
    expect(ch.prefix.at(-1)).toBe('asf-seat@seat');
    expect(ch.execPrefix).toEqual(
      expect.arrayContaining(['-R', '127.0.0.1:7462:127.0.0.1:7462', 'ExitOnForwardFailure=yes']),
    );
    expect(ch.execPrefix).not.toContain('ClearAllForwardings=yes');
    for (const target of ['seat', 'a@b c', '-oProxyCommand=x@y'])
      expect(() => sshSeatChannel({ target })).toThrow(TypeError);
  });
});

describe('the runner script', () => {
  it('is the file this package ships, executable', () => {
    expect(readFileSync(RUNNER, 'utf8').startsWith('#!/bin/bash\n')).toBe(true);
  });
});
