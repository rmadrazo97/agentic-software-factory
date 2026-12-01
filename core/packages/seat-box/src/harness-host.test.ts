import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { LaunchPlan } from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SeatBoxHarnessHost } from './harness-host.js';
import type { SeatListener } from './proposed-contract.js';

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
      { pathRel: 'kit.md', content: 'kit', mode: 0o644 },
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

let seatBox: FakeSandbox;
let root: string;
let host: SeatBoxHarnessHost;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'asf-seat-root-'));
  seatBox = new FakeSandbox({ root });
  host = new SeatBoxHarnessHost({ seatBox, binaryPath: BIN, seat: SEAT });
});
afterEach(async () => {
  await seatBox.cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe('SeatBoxHarnessHost', () => {
  it('declares itself: seat-box, holds the login', () => {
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
    expect(out.cwd).toBe(join(root, 'r1', 's1', 'worktree'));
    expect(out.worktree).toEqual([]);
    expect(out.harness).toEqual({ 'mcp.json': '{"token":"asfr_x"}', 'kit.md': 'kit' });
    expect(out.stdin).toBe('the fixed sentence');
    // Exactly the plan's environment plus the seat listener's proxy variables.
    expect(out.env.HTTPS_PROXY).toBe('http://127.0.0.1:7470');
    expect(out.env.NO_PROXY).toContain('127.0.0.1');
    expect(out.env.HOME).toBe('/home/owner');
    expect(Object.keys(out.env).sort()).toEqual(
      ['HOME', 'LANG', 'PATH', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'].sort(),
    );
    const mode = spawnSync('stat', ['-c', '%a', join(root, 'r1', 's1', 'harness', 'mcp.json')], { encoding: 'utf8' });
    expect(mode.stdout.trim()).toBe('600');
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
    expect(existsSync(join(root, 'r1'))).toBe(false);
  });

  it('kill ends a running harness and everything it started, removes the harness folder, and is idempotent', async () => {
    const running = host.exec('r1', 's1', plan('sleep'), 60_000);
    const stepDir = join(root, 'r1', 's1');
    for (let i = 0; i < 100 && pidsUnder(stepDir).length < 2; i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(pidsUnder(stepDir).length).toBeGreaterThanOrEqual(2);
    const t0 = Date.now();
    await host.kill('r1', 's1');
    const res = await running;
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(res.exitCode).toBeNull();
    expect(pidsUnder(stepDir)).toEqual([]);
    expect(existsSync(join(stepDir, 'harness'))).toBe(false);
    await host.kill('r1', 's1');
    await host.kill('r9', 's9');
    await host.kill('../x', 's1');
  });

  it('a timeout ends the harness the same way', async () => {
    const res = await host.exec('r1', 's1', plan('sleep'), 500);
    expect(res.timedOut).toBe(true);
    expect(pidsUnder(join(root, 'r1', 's1'))).toEqual([]);
    await host.kill('r1', 's1');
    expect(existsSync(join(root, 'r1', 's1'))).toBe(false);
  });

  it('one step at a time; the same step may exec again (version, then the step)', async () => {
    const v = await host.exec('r1', 's1', { ...plan('--version'), files: [] }, 10_000);
    expect(v.stdout).toContain('2.1.332');
    expect((await host.exec('r1', 's1', plan('report'), 10_000)).exitCode).toBe(0);
    await expect(host.exec('r2', 's1', plan('report'), 10_000)).rejects.toThrow(/another step/);
    await host.kill('r1', 's1');
    expect((await host.exec('r2', 's1', plan('report'), 10_000)).exitCode).toBe(0);
    await host.kill('r2', 's1');
  });

  it('after a restart, kill finds the step in the seat box and destroys it', async () => {
    await host.exec('r1', 's1', plan('report'), 10_000);
    const fresh = new SeatBoxHarnessHost({ seatBox, binaryPath: BIN, seat: SEAT });
    await fresh.kill('r1', 's1');
    expect(await seatBox.list('r1')).toEqual([]);
    expect(existsSync(join(root, 'r1', 's1'))).toBe(false);
  });
});
