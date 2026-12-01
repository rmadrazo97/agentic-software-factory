import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { ExecRes, HarnessHost, LaunchPlan } from '@asf/seams';
import { STEP_DIRS, sandboxHarnessHost, tarFromFiles } from '@asf/seams';
import { FakeHarness, FakeSandbox } from '@asf/seams/fakes';
import { afterAll, describe, expect, it } from 'vitest';
import { HARNESS_VERSION_RULE } from './constants.js';
import { HarnessVersionError } from './errors.js';
import { ClaudeHarness } from './harness.js';

const PIN = '2.1.332';
const BIN = `/opt/asf/harness/${PIN}/claude`;

/** v0.6: a harness host stub (was a sandbox stub) answering every exec with `res`. */
function stub(res: Partial<ExecRes>, seen: LaunchPlan[] = []): { host: HarnessHost } {
  const host: HarnessHost = {
    name: 'seat-box',
    holdsLogin: true,
    exec: async (_runId, _stepId, plan) => {
      seen.push(plan);
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, ...res };
    },
    kill: async () => {},
  };
  return { host };
}

describe('version', () => {
  const hs = new ClaudeHarness({ binaryPath: BIN });

  it('runs the pinned binary with --version in the closed environment', async () => {
    const seen: LaunchPlan[] = [];
    const { host } = stub({ stdout: `${PIN} (Claude Code)\n` }, seen);
    await expect(hs.version(host, 'r', 'st')).resolves.toBe(PIN);
    expect(seen[0]?.argv).toEqual([BIN, '--version']);
    expect(Object.keys(seen[0]?.env ?? {}).sort()).toEqual(['DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'PATH']);
    expect(seen[0]?.files).toEqual([]);
  });

  it('a timed-out --version ends the harness with HarnessHost.kill (v0.6 §3.5)', async () => {
    const killed: string[] = [];
    const host: HarnessHost = {
      ...stub({ exitCode: null, timedOut: true }).host,
      kill: async (runId, stepId) => {
        killed.push(`${runId}/${stepId}`);
      },
    };
    await expect(hs.version(host, 'r', 'st')).rejects.toThrow(expect.objectContaining({ code: 'timed-out' }));
    expect(killed).toEqual(['r/st']);
  });

  it('a read version, or an unreadable one, does not kill (the step may exec again)', async () => {
    let kills = 0;
    for (const res of [{ stdout: `${PIN} (Claude Code)\n` }, { exitCode: 1 }]) {
      const host: HarnessHost = {
        ...stub(res).host,
        kill: async () => {
          kills++;
        },
      };
      await hs.version(host, 'r', 'st').catch(() => undefined);
    }
    expect(kills).toBe(0);
  });

  it('a kill that fails on timeout propagates (never read as a version)', async () => {
    const host: HarnessHost = {
      ...stub({ exitCode: null, timedOut: true }).host,
      kill: async () => Promise.reject(new Error('seat box gone')),
    };
    await expect(hs.checkPin(host, 'r', 'st', PIN)).rejects.toThrow('seat box gone');
  });

  it.each<[string, Partial<ExecRes>, string]>([
    ['a non-zero exit', { exitCode: 127, stdout: `${PIN} (Claude Code)` }, 'unreadable'],
    ['no version', { stdout: 'command not found' }, 'unreadable'],
    ['a timeout', { exitCode: null, timedOut: true }, 'timed-out'],
  ])('throws HarnessVersionError on %s', async (_n, res, code) => {
    const { host } = stub(res);
    await expect(hs.version(host, 'r', 'st')).rejects.toThrow(
      expect.objectContaining({ name: HarnessVersionError.name, code }),
    );
  });
});

describe('pin check (invariant 4)', () => {
  const hs = new ClaudeHarness({ binaryPath: BIN });
  const rules = (r: { rule: string }[]) => r.map((x) => x.rule);

  it('passes when --version equals the pin and the binary is in the pin folder', async () => {
    const { host } = stub({ stdout: `${PIN} (Claude Code)\n` });
    await expect(hs.checkPin(host, 'r', 'st', PIN)).resolves.toEqual([]);
  });

  it('refuses a version that differs from the pin', async () => {
    const { host } = stub({ stdout: '2.1.333 (Claude Code)\n' });
    const r = await hs.checkPin(host, 'r', 'st', PIN);
    expect(r).toEqual([{ rule: HARNESS_VERSION_RULE, message: `harness version 2.1.333 does not equal pin ${PIN}` }]);
  });

  it('refuses an unreadable version (fail closed)', async () => {
    const { host } = stub({ exitCode: 1, stdout: '' });
    expect(rules(await hs.checkPin(host, 'r', 'st', PIN))).toEqual([HARNESS_VERSION_RULE]);
  });

  it('refuses when the pin moved but the configured binary is the old folder', () => {
    expect(hs.pinRefusals('2.1.400', '2.1.400')).toEqual([
      expect.objectContaining({ rule: HARNESS_VERSION_RULE, message: expect.stringContaining('folder') }),
    ]);
  });

  it('refuses a pin that is not a plain version', () => {
    for (const pin of ['', 'latest', '2.1', '2.1.332 ', '../2.1.332']) {
      expect(rules(hs.pinRefusals(PIN, pin)), pin).toEqual([HARNESS_VERSION_RULE]);
    }
  });

  it('propagates host failures instead of reading them as a version', async () => {
    const host: HarnessHost = {
      name: 'seat-box',
      holdsLogin: true,
      exec: async () => Promise.reject(new Error('transport down')),
      kill: async () => {},
    };
    await expect(hs.checkPin(host, 'r', 'st', PIN)).rejects.toThrow('transport down');
  });
});

describe('through FakeSandbox with fake-claude', () => {
  const sb = new FakeSandbox();
  const good = new FakeHarness({ version: PIN });
  const wrong = new FakeHarness({ version: '0.0.1' });
  afterAll(async () => {
    await sb.cleanup();
    good.cleanup();
    wrong.cleanup();
  });

  const harnessFor = (bin: string) => new ClaudeHarness({ binaryPath: bin, pinnedRoot: null, home: tmpdir() });

  async function step() {
    const h = await sb.create(randomUUID(), randomUUID(), {});
    await sb.putFiles(h, tarFromFiles({ 'README.md': 'app\n' }), STEP_DIRS.worktree);
    return h;
  }

  it('the pinned version passes; a wrong-version binary is refused', async () => {
    const h = await step();
    const host = sandboxHarnessHost(sb, h, { holdsLogin: false });
    await expect(harnessFor(good.binPath).checkPin(host, h.runId, h.stepId, PIN)).resolves.toEqual([]);
    const refused = await harnessFor(wrong.binPath).checkPin(host, h.runId, h.stepId, PIN);
    expect(refused).toEqual([
      { rule: HARNESS_VERSION_RULE, message: `harness version 0.0.1 does not equal pin ${PIN}` },
    ]);
    await sb.destroy(h);
  });

  it('a build step launched by ClaudeHarness runs and parses', async () => {
    const hs = harnessFor(good.binPath);
    const h = await step();
    const plan = hs.launch({
      kind: 'build',
      modelId: 'sonnet',
      maxTurns: 5,
      mcp: { url: 'http://127.0.0.1:7462/mcp', token: 'asfr_abcdefghijklmnop' },
      outputSchema: { type: 'object' },
      kitText: 'kit',
      stdinText: 'Call get_step_input.',
    });
    await sb.putFiles(
      h,
      tarFromFiles(Object.fromEntries(plan.files.map((f) => [f.pathRel, f.content]))),
      STEP_DIRS.harness,
    );
    const res = await sb.exec(h, {
      argv: plan.argv,
      env: plan.env,
      cwdRel: STEP_DIRS.worktree,
      stdin: plan.stdin,
      timeoutMs: 20_000,
    });
    expect(hs.parseResult(res.stdout)).toMatchObject({ ok: true, turns: 3, permissionDenials: 0 });
    await sb.destroy(h);
  });
});
