// v0.7 (plan-v0.7 3.5; inv-66): a harness runs only as registered, by digest. The `sandbox` host
// hashes the binary in the step's own microVM before any worktree byte arrives; one changed byte
// refuses the step, and the binary never runs (zero model calls). Proven on the seams
// `FakeSandbox`, which runs real commands: the binary is a script that leaves a mark when run.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecReq, ExecRes, HarnessHost, Sandbox, SandboxHandle } from '@asf/seams';
import { STEP_DIRS } from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterAll, describe, expect, it } from 'vitest';
import { DIGEST_TOOL, HARNESS_DIGEST_RULE } from './digest.js';
import { HarnessDigestError } from './errors.js';
import { ClaudeHarness } from './harness.js';

const PIN = '2.1.332';
const root = mkdtempSync(join(tmpdir(), 'asf-digest-'));
const BIN = join(root, 'harness', PIN, 'claude');
const MARK = join(root, 'model-called');
mkdirSync(join(root, 'harness', PIN), { recursive: true });
// Running it is "a model call": it leaves a mark.
writeFileSync(BIN, `#!/bin/sh\ntouch '${MARK}'\necho '${PIN} (Claude Code)'\n`, { mode: 0o755 });

const sha = (b: Buffer | string) => `sha256:${createHash('sha256').update(b).digest('hex')}`;
const DIGESTS = { [PIN]: sha(readFileSync(BIN)) };

const hs = new ClaudeHarness({ binaryPath: BIN, pinnedRoot: join(root, 'harness') });
const sb = new FakeSandbox();

afterAll(async () => {
  await sb.cleanup();
  rmSync(root, { recursive: true, force: true });
});

/** The run module's order (V7-6): create, digest, and only on a match the version check and launch. */
async function startStep(digests: Record<string, string>): Promise<{ refused: string[]; execs: string[][] }> {
  const h = await sb.create(randomUUID(), randomUUID(), {});
  const host = hs.sandboxHost(sb, h);
  const before = sb.execLog.length;
  const refusals = await hs.checkDigest(host, h.runId, h.stepId, digests, PIN);
  if (refusals.length === 0) await hs.version(host, h.runId, h.stepId);
  const execs = sb.execLog.slice(before).map((e) => e.req.argv);
  await host.kill(h.runId, h.stepId);
  return { refused: refusals.map((r) => r.rule), execs };
}

describe('inv-66 on FakeSandbox', () => {
  it('the recorded digest matches: the step goes on', async () => {
    rmSync(MARK, { force: true });
    const r = await startStep(DIGESTS);
    expect(r.refused).toEqual([]);
    expect(r.execs).toEqual([
      [DIGEST_TOOL, '--', BIN],
      [BIN, '--version'],
    ]);
    expect(existsSync(MARK)).toBe(true);
  });

  it('one changed byte in the binary: refused, and the binary never runs (zero model calls)', async () => {
    const good = readFileSync(BIN);
    const bad = Buffer.from(good);
    bad[bad.length - 2] = (bad[bad.length - 2] as number) ^ 0x01;
    writeFileSync(BIN, bad);
    try {
      rmSync(MARK, { force: true });
      const r = await startStep(DIGESTS);
      expect(r.refused).toEqual([HARNESS_DIGEST_RULE]);
      expect(r.execs).toEqual([[DIGEST_TOOL, '--', BIN]]);
      expect(existsSync(MARK)).toBe(false);
    } finally {
      writeFileSync(BIN, good);
    }
  });

  it('no digest recorded for the pinned version: refused before anything runs', async () => {
    rmSync(MARK, { force: true });
    for (const digests of [{}, { '2.1.331': DIGESTS[PIN] as string }] as Record<string, string>[]) {
      const r = await startStep(digests);
      expect(r.refused).toEqual([HARNESS_DIGEST_RULE]);
      expect(existsSync(MARK)).toBe(false);
    }
  });

  it('the digest is read in the sandbox handed to the host: `sha256:<hex>`, closed environment', async () => {
    const h = await sb.create(randomUUID(), randomUUID(), {});
    const host = hs.sandboxHost(sb, h);
    await expect(host.digest?.(h.runId, h.stepId)).resolves.toBe(DIGESTS[PIN]);
    const req = sb.execLog.at(-1)?.req as ExecReq;
    expect(req.cwdRel).toBe(STEP_DIRS.worktree);
    expect(Object.keys(req.env).sort()).toEqual(['HOME', 'LANG', 'PATH']);
    expect(host.name).toBe('sandbox');
    expect(host.holdsLogin).toBe(false);
    await expect(host.digest?.('other', h.stepId)).rejects.toThrow(TypeError);
    await expect(host.digest?.(h.runId, 'other')).rejects.toThrow(TypeError);
    await host.kill(h.runId, h.stepId);
  });

  it('a missing binary is unreadable: refused', async () => {
    const other = new ClaudeHarness({ binaryPath: join(root, 'harness', PIN, 'missing'), pinnedRoot: null });
    const h = await sb.create(randomUUID(), randomUUID(), {});
    const host = other.sandboxHost(sb, h);
    await expect(host.digest?.(h.runId, h.stepId)).rejects.toThrow(HarnessDigestError);
    expect((await other.checkDigest(host, h.runId, h.stepId, DIGESTS, PIN)).map((r) => r.message)).toEqual([
      'the harness digest could not be read',
    ]);
    await host.kill(h.runId, h.stepId);
  });
});

/** A sandbox stub answering every exec with `res`; records destroys. */
function stubSandbox(res: Partial<ExecRes>): { sb: Sandbox; destroyed: string[]; reqs: ExecReq[] } {
  const destroyed: string[] = [];
  const reqs: ExecReq[] = [];
  const s = {
    exec: async (_h: SandboxHandle, req: ExecReq) => {
      reqs.push(req);
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, ...res };
    },
    destroy: async (h: SandboxHandle) => {
      destroyed.push(h.id);
    },
  } as unknown as Sandbox;
  return { sb: s, destroyed, reqs };
}

const H: SandboxHandle = { id: 'sb-1', runId: 'r1', stepId: 's1' };
const HEX = 'a'.repeat(64);

describe('reading the digest', () => {
  it('parses `<hex>  <path>` (and binary mode `<hex> *<path>`)', async () => {
    for (const stdout of [`${HEX}  /opt/x\n`, `${HEX} */opt/x\n`]) {
      const host = hs.sandboxHost(stubSandbox({ stdout }).sb, H);
      await expect(host.digest?.('r1', 's1')).resolves.toBe(`sha256:${HEX}`);
    }
  });

  it('a failed run, or output that is not a digest, is unreadable', async () => {
    for (const res of [
      { exitCode: 1, stdout: `${HEX}  /opt/x\n` },
      { stdout: 'nope' },
      { stdout: `${HEX.toUpperCase()}  x` },
    ]) {
      const host = hs.sandboxHost(stubSandbox(res).sb, H);
      await expect(host.digest?.('r1', 's1')).rejects.toThrow(expect.objectContaining({ code: 'unreadable' }));
    }
  });

  it('a timeout destroys the sandbox and refuses', async () => {
    const s = stubSandbox({ exitCode: null, timedOut: true });
    const host = hs.sandboxHost(s.sb, H);
    await expect(host.digest?.('r1', 's1')).rejects.toThrow(expect.objectContaining({ code: 'timed-out' }));
    expect(s.destroyed).toEqual(['sb-1']);
    expect(s.reqs[0]?.timeoutMs).toBe(hs.settings.versionTimeoutMs);
  });
});

describe('the digest check', () => {
  const want = `sha256:${HEX}`;
  it.each<[string, string | null, Record<string, string> | undefined, string]>([
    ['no digests at all', want, undefined, `no harness digest is recorded for version ${PIN}`],
    ['no digest for the version', want, { '9.9.9': want }, `no harness digest is recorded for version ${PIN}`],
    [
      'a malformed record (no prefix)',
      want,
      { [PIN]: HEX },
      `the harness digest recorded for version ${PIN} is malformed`,
    ],
    [
      'a malformed record (upper case)',
      want,
      { [PIN]: `sha256:${HEX.toUpperCase()}` },
      `the harness digest recorded for version ${PIN} is malformed`,
    ],
    ['unreadable', null, { [PIN]: want }, 'the harness digest could not be read'],
    [
      'another binary',
      `sha256:${'b'.repeat(64)}`,
      { [PIN]: want },
      `the harness binary does not match the digest of version ${PIN}`,
    ],
  ])('%s: refused', (_name, reported, digests, message) => {
    expect(hs.digestRefusals(reported, digests, PIN)).toEqual([{ rule: HARNESS_DIGEST_RULE, message }]);
  });

  it('an exact match passes', () => {
    expect(hs.digestRefusals(want, { [PIN]: want }, PIN)).toEqual([]);
  });

  it('an inherited key is not a record', () => {
    const digests = Object.create({ [PIN]: want }) as Record<string, string>;
    expect(hs.digestRefusals(want, digests, PIN)).toHaveLength(1);
  });

  it('a host without digest cannot prove its binary: refused', async () => {
    const host: HarnessHost = {
      name: 'seat-box',
      holdsLogin: true,
      exec: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
      kill: async () => {},
    };
    expect(await hs.checkDigest(host, 'r', 's', { [PIN]: want }, PIN)).toEqual([
      { rule: HARNESS_DIGEST_RULE, message: 'the harness host cannot prove its binary' },
    ]);
  });

  it('a host fault other than a digest error propagates', async () => {
    const host: HarnessHost = {
      name: 'sandbox',
      holdsLogin: false,
      exec: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
      kill: async () => {},
      digest: async () => {
        throw new Error('envd down');
      },
    };
    await expect(hs.checkDigest(host, 'r', 's', { [PIN]: want }, PIN)).rejects.toThrow('envd down');
  });
});
