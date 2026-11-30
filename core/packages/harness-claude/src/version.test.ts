import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { ExecReq, ExecRes, Sandbox, SandboxHandle } from '@asf/seams';
import { STEP_DIRS, tarFromFiles } from '@asf/seams';
import { FakeHarness, FakeSandbox } from '@asf/seams/fakes';
import { afterAll, describe, expect, it } from 'vitest';
import { HARNESS_VERSION_RULE } from './constants.js';
import { HarnessVersionError } from './errors.js';
import { ClaudeHarness } from './harness.js';

const PIN = '2.1.332';
const BIN = `/opt/asf/harness/${PIN}/claude`;

function stub(res: Partial<ExecRes>, seen: ExecReq[] = []): { sb: Sandbox; h: SandboxHandle } {
  const h = { id: 's', runId: 'r', stepId: 'st' };
  const sb = {
    exec: async (_h: SandboxHandle, req: ExecReq) => {
      seen.push(req);
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, ...res };
    },
  } as unknown as Sandbox;
  return { sb, h };
}

describe('version', () => {
  const hs = new ClaudeHarness({ binaryPath: BIN });

  it('runs the pinned binary with --version in the closed environment', async () => {
    const seen: ExecReq[] = [];
    const { sb, h } = stub({ stdout: `${PIN} (Claude Code)\n` }, seen);
    await expect(hs.version(sb, h)).resolves.toBe(PIN);
    expect(seen[0]?.argv).toEqual([BIN, '--version']);
    expect(Object.keys(seen[0]?.env ?? {}).sort()).toEqual(['DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'PATH']);
    expect(seen[0]?.cwdRel).toBe(STEP_DIRS.worktree);
  });

  it.each<[string, Partial<ExecRes>, string]>([
    ['a non-zero exit', { exitCode: 127, stdout: `${PIN} (Claude Code)` }, 'unreadable'],
    ['no version', { stdout: 'command not found' }, 'unreadable'],
    ['a timeout', { exitCode: null, timedOut: true }, 'timed-out'],
  ])('throws HarnessVersionError on %s', async (_n, res, code) => {
    const { sb, h } = stub(res);
    await expect(hs.version(sb, h)).rejects.toThrow(expect.objectContaining({ name: HarnessVersionError.name, code }));
  });
});

describe('pin check (invariant 4)', () => {
  const hs = new ClaudeHarness({ binaryPath: BIN });
  const rules = (r: { rule: string }[]) => r.map((x) => x.rule);

  it('passes when --version equals the pin and the binary is in the pin folder', async () => {
    const { sb, h } = stub({ stdout: `${PIN} (Claude Code)\n` });
    await expect(hs.checkPin(sb, h, PIN)).resolves.toEqual([]);
  });

  it('refuses a version that differs from the pin', async () => {
    const { sb, h } = stub({ stdout: '2.1.333 (Claude Code)\n' });
    const r = await hs.checkPin(sb, h, PIN);
    expect(r).toEqual([{ rule: HARNESS_VERSION_RULE, message: `harness version 2.1.333 does not equal pin ${PIN}` }]);
  });

  it('refuses an unreadable version (fail closed)', async () => {
    const { sb, h } = stub({ exitCode: 1, stdout: '' });
    expect(rules(await hs.checkPin(sb, h, PIN))).toEqual([HARNESS_VERSION_RULE]);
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

  it('propagates sandbox failures instead of reading them as a version', async () => {
    const sb = { exec: async () => Promise.reject(new Error('transport down')) } as unknown as Sandbox;
    await expect(hs.checkPin(sb, { id: 's', runId: 'r', stepId: 'st' }, PIN)).rejects.toThrow('transport down');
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
    await expect(harnessFor(good.binPath).checkPin(sb, h, PIN)).resolves.toEqual([]);
    const refused = await harnessFor(wrong.binPath).checkPin(sb, h, PIN);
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
