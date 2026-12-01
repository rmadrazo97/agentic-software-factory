// v0.6 §3.4, §5 (V6-7; inv-56): the four sandbox tools on `/mcp`. Only a run token whose step is
// running reaches the sink, and only for its kind's tools (`SANDBOX_TOOLS_BY_KIND`); a session
// token, an owner session, an ended step and an unknown token cannot. The input is checked with
// the tool's strict schema, nothing is reflected, the sink gets the token's hash and the raw
// arguments, and its answer is checked and cut to the caps again. The last group runs the real
// sink (`@asf/seat-box`'s `SandboxTools` over `FakeSandbox`) through the door.
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type BuildInput,
  FILE_MAX_BYTES,
  GET_STEP_INPUT_TOOL,
  generateRunToken,
  hashRunToken,
  type McpDoor,
  type McpDoorOptions,
  type OnboardInput,
  RAISE_TOOL,
  type RaiseSink,
  SANDBOX_TOOL_REFUSALS,
  SANDBOX_TOOLS,
  type SandboxToolName,
  type SandboxToolSink,
  type SessionInput,
  SH_STDERR_MAX_BYTES,
  SH_STDOUT_MAX_BYTES,
  type SpecInput,
  type StepInput,
  type StepInputSource,
  type VerifyInput,
} from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callDoorTool, listDoorTools } from './client.js';
import { cutUtf8 } from './sandbox.js';
import { startMcpDoor } from './server.js';
import { FakeUsers, type SeatToolsRig, startSeatToolsRig } from './testing/fakes.js';

const T0 = new Date('2026-12-01T12:00:00Z');
const brief = { title: 'Add a dark mode toggle', intent: 'Users want a dark theme.', acceptance: ['Toggle persists'] };
const buildInput: BuildInput = { kind: 'build', key: 'ASF-1', app: 'web', brief };
const fixInput = {
  kind: 'fix',
  key: 'ASF-1',
  app: 'web',
  brief,
  failedChecks: [{ name: 'ci / test', conclusion: 'failure' }],
  reviewText: 'Keep the setting name.',
} as const;
const verifyInput: VerifyInput = {
  kind: 'verify',
  key: 'ASF-1',
  brief,
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  diff: 'diff --git a/x b/x\n+dark\n',
  diffTruncated: false,
  checks: [{ name: 'ci / test', status: 'success' }],
};

const CANARY = 'CANARY-5e1d';
const OWNER = { login: 'owner', id: 4242 };
const OWNER_TOKEN = 'gho_ownersessiontoken0123456789';

class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean }>();
  throwNext = false;
  addStep(input: unknown, running = true): string {
    const token = generateRunToken();
    this.steps.set(hashRunToken(token), { input, running });
    return token;
  }
  end(token: string): void {
    const s = this.steps.get(hashRunToken(token));
    if (s) s.running = false;
  }
  async forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null> {
    if (this.throwNext) {
      this.throwNext = false;
      throw new Error(`db down ${CANARY}`);
    }
    const s = this.steps.get(tokenHash);
    return s?.running ? (s.input as Exclude<StepInput, SessionInput>) : null;
  }
  async forSession(): Promise<SessionInput | null> {
    return null;
  }
}

/** A scriptable sink: records every call; answers `next` (or throws it). */
class FakeSink implements SandboxToolSink {
  readonly calls: { tool: SandboxToolName; tokenHash: string; input: unknown }[] = [];
  next: unknown = null;
  private answer(tool: SandboxToolName, tokenHash: string, input: unknown): Promise<never> {
    this.calls.push({ tool, tokenHash, input });
    if (this.next instanceof Error) return Promise.reject(this.next);
    return Promise.resolve((this.next ?? DEFAULT_ANSWERS[tool]) as never);
  }
  sh = (h: string, i: unknown) => this.answer('sh', h, i);
  read = (h: string, i: unknown) => this.answer('read', h, i);
  write = (h: string, i: unknown) => this.answer('write', h, i);
  edit = (h: string, i: unknown) => this.answer('edit', h, i);
}

const DEFAULT_ANSWERS: Record<SandboxToolName, unknown> = {
  sh: {
    ok: true,
    value: { exitCode: 0, timedOut: false, stdout: 'ok\n', stderr: '', stdoutCut: false, stderrCut: false },
  },
  read: { ok: true, value: { content: 'alpha\n', bytes: 6, cut: false } },
  write: { ok: true, value: { bytes: 3 } },
  edit: { ok: true, value: { replacements: 1 } },
};
const GOOD_ARGS: Record<SandboxToolName, Record<string, unknown>> = {
  sh: { argv: ['/bin/ls', '-la'] },
  read: { path: 'a.txt' },
  write: { path: 'a.txt', content: 'abc' },
  edit: { path: 'a.txt', oldText: 'alpha', newText: 'beta' },
};

let source: FakeSource;
let sink: FakeSink;
let door: McpDoor;
let bare: McpDoor;
let withRaise: McpDoor;

function start(o: Partial<McpDoorOptions> = {}): Promise<McpDoor> {
  const users = new FakeUsers(() => T0);
  users.add(OWNER_TOKEN, OWNER, new Date(T0.getTime() + 3_600_000));
  return startMcpDoor({
    host: '127.0.0.1',
    port: 0,
    apiToken: 'a'.repeat(48),
    source,
    now: () => T0,
    verifyUser: users.verifyUser,
    ownerId: OWNER.id,
    oauth: { issuer: 'http://127.0.0.1:1', resource: 'http://127.0.0.1/mcp' },
    ...o,
  });
}

const neverRaise: RaiseSink = { raise: async () => ({ key: 'ASF-9' }) };

beforeAll(async () => {
  source = new FakeSource();
  sink = new FakeSink();
  door = await start({ tools: sink });
  bare = await start();
  withRaise = await start({ tools: sink, raises: neverRaise });
});
afterAll(async () => {
  await door.close();
  await bare.close();
  await withRaise.close();
});
afterEach(() => {
  sink.calls.length = 0;
  sink.next = null;
});

const call = (token: string | null, name: string, args: Record<string, unknown>, url = door.url) =>
  callDoorTool({ url, token, name, args });
const names = async (token: string, url = door.url) => (await listDoorTools({ url, token })).map((t) => t.name);

const specInput: SpecInput = { kind: 'spec', key: 'ASF-1', app: 'web', brief, specDir: 'specs/ASF-1', route: 'spec' };
const onboardInput: OnboardInput = {
  kind: 'onboard',
  app: 'web',
  repo: { owner: 'acme', name: 'web' },
  scriptsDir: '../kit/scripts',
  history: null,
};

describe('who sees the sandbox tools', () => {
  it.each([
    ['build', buildInput, ['sh', 'read', 'write', 'edit']],
    ['fix', fixInput, ['sh', 'read', 'write', 'edit']],
    ['verify', verifyInput, ['read']],
    ['spec', specInput, ['read', 'write', 'edit']],
    ['onboard', onboardInput, ['sh', 'read', 'write', 'edit']],
  ] as const)('a running %s step: get_step_input and its kind’s tools', async (_k, input, tools) => {
    expect(await names(source.addStep(input))).toEqual([GET_STEP_INPUT_TOOL, ...tools]);
  });

  it('with a raise sink too, a build step sees get_step_input, the four tools and raise', async () => {
    expect(await names(source.addStep(buildInput), withRaise.url)).toEqual([
      GET_STEP_INPUT_TOOL,
      ...SANDBOX_TOOLS,
      RAISE_TOOL,
    ]);
    expect(await names(source.addStep(verifyInput), withRaise.url)).toEqual([GET_STEP_INPUT_TOOL, 'read']);
  });

  it('schemas are strict; sh has an argv and no environment or command string; only read is read-only', async () => {
    const tools = await listDoorTools({ url: door.url, token: source.addStep(buildInput) });
    const by = new Map(tools.map((t) => [t.name, t]));
    const sh = by.get('sh');
    expect(Object.keys((sh?.inputSchema.properties ?? {}) as object).sort()).toEqual([
      'argv',
      'cwd',
      'stdin',
      'timeoutS',
    ]);
    for (const n of SANDBOX_TOOLS) {
      expect(by.get(n)?.inputSchema.additionalProperties, n).toBe(false);
      expect(by.get(n)?.readOnlyHint, n).toBe(n === 'read');
    }
  });

  it('an ended step, an unknown token and a source fault see get_step_input only', async () => {
    expect(await names(source.addStep(buildInput, false))).toEqual([GET_STEP_INPUT_TOOL]);
    expect(await names(generateRunToken())).toEqual([GET_STEP_INPUT_TOOL]);
    const token = source.addStep(buildInput);
    source.throwNext = true;
    expect(await names(token)).toEqual([GET_STEP_INPUT_TOOL]);
  });

  it('a door started without a sink never lists them, and a call is an unknown tool', async () => {
    const token = source.addStep(buildInput);
    expect(await names(token, bare.url)).toEqual([GET_STEP_INPUT_TOOL]);
    for (const n of SANDBOX_TOOLS) {
      expect(await call(token, n, GOOD_ARGS[n], bare.url)).toEqual({ ok: false, refusal: 'unknown-tool' });
    }
  });

  it('the owner signed in on /mcp never sees or reaches them', async () => {
    const listed = await names(OWNER_TOKEN);
    for (const n of SANDBOX_TOOLS) {
      expect(listed).not.toContain(n);
      expect(await call(OWNER_TOKEN, n, GOOD_ARGS[n])).toEqual({ ok: false, refusal: 'unknown-tool' });
    }
    expect(sink.calls).toEqual([]);
  });
});

describe('who cannot call them (inv-56)', () => {
  it('a v0.2 session token, no token, and a run token on /session are refused before any tool', async () => {
    const sessionUrl = door.url.replace(/\/mcp$/, '/session');
    for (const n of SANDBOX_TOOLS) {
      expect(await call('asfs.ASF-1.1767225600.abcdef', n, GOOD_ARGS[n])).toEqual({
        ok: false,
        refusal: 'session-token-retired',
      });
      expect(await call(null, n, GOOD_ARGS[n])).toEqual({ ok: false, refusal: 'no-token' });
      expect(await call(source.addStep(buildInput), n, GOOD_ARGS[n], sessionUrl)).toEqual({
        ok: false,
        refusal: 'malformed',
      });
    }
    expect(sink.calls).toEqual([]);
  });

  it('an ended step and an unknown run token: not-running, the sink is never asked', async () => {
    const token = source.addStep(buildInput);
    source.end(token);
    for (const n of SANDBOX_TOOLS) {
      expect(await call(token, n, GOOD_ARGS[n])).toEqual({ ok: false, refusal: 'not-running' });
      expect(await call(generateRunToken(), n, GOOD_ARGS[n])).toEqual({ ok: false, refusal: 'not-running' });
    }
    expect(sink.calls).toEqual([]);
  });

  it('a verify step may read only: sh, write and edit are not-allowed before the sink', async () => {
    const token = source.addStep(verifyInput);
    for (const n of ['sh', 'write', 'edit'] as const) {
      expect(await call(token, n, GOOD_ARGS[n])).toEqual({ ok: false, refusal: 'not-allowed' });
    }
    expect(sink.calls).toEqual([]);
    expect(await call(token, 'read', GOOD_ARGS.read)).toMatchObject({ ok: true });
  });

  it('a source fault is unavailable, with no detail', async () => {
    const token = source.addStep(buildInput);
    source.throwNext = true;
    const r = await call(token, 'sh', GOOD_ARGS.sh);
    expect(r).toEqual({ ok: false, refusal: 'unavailable' });
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(sink.calls).toEqual([]);
  });
});

describe('input', () => {
  it.each<[SandboxToolName, Record<string, unknown>]>([
    ['sh', { argv: ['/usr/bin/env'], env: { X: CANARY } }],
    ['sh', { command: `echo ${CANARY}` }],
    ['sh', { argv: [] }],
    ['sh', { argv: ['/bin/true'], timeoutS: 601 }],
    ['sh', { argv: ['/bin/true'], timeoutS: 0 }],
    ['sh', { argv: [CANARY, 7] }],
    ['read', { path: '' }],
    ['read', { path: 'a'.repeat(1025) }],
    ['read', { path: 'a.txt', offset: -1 }],
    ['write', { path: 'a.txt' }],
    ['write', { path: 'a.txt', content: 'x', mode: 0o777 }],
    ['edit', { path: 'a.txt', oldText: '', newText: CANARY }],
    ['edit', { path: 'a.txt', oldText: 'a' }],
  ])('%s %j is bad-input; nothing reflected, the sink is never asked', async (tool, args) => {
    const r = await call(source.addStep(buildInput), tool, args);
    expect(r).toEqual({ ok: false, refusal: 'bad-input' });
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(sink.calls).toEqual([]);
  });

  it('the sink gets the token’s hash, never the token, and the raw arguments', async () => {
    const token = source.addStep(fixInput);
    for (const n of SANDBOX_TOOLS) await call(token, n, GOOD_ARGS[n]);
    expect(sink.calls).toEqual(
      SANDBOX_TOOLS.map((n) => ({ tool: n, tokenHash: hashRunToken(token), input: GOOD_ARGS[n] })),
    );
    expect(JSON.stringify(sink.calls)).not.toContain(token);
  });
});

describe('the sink’s answer', () => {
  it('values pass as JSON text and structured content', async () => {
    const token = source.addStep(buildInput);
    for (const n of SANDBOX_TOOLS) {
      expect(await call(token, n, GOOD_ARGS[n])).toEqual({
        ok: true,
        value: (DEFAULT_ANSWERS[n] as { value: unknown }).value,
      });
    }
  });

  it.each(SANDBOX_TOOL_REFUSALS)('refusal %s passes as `refused: <code>`', async (code) => {
    sink.next = { ok: false, refusal: code };
    expect(await call(source.addStep(buildInput), 'read', GOOD_ARGS.read)).toEqual({ ok: false, refusal: code });
  });

  it.each<[string, unknown]>([
    ['a throw', new Error(`sandbox exploded ${CANARY}`)],
    ['an unknown refusal', { ok: false, refusal: `nope-${CANARY}` }],
    ['no ok field', { value: { bytes: 1 } }],
    ['a wrong shape', { ok: true, value: { bytes: 'many' } }],
    ['an extra field', { ok: true, value: { bytes: 1, path: `/home/asf-run/${CANARY}` } }],
    ['null', null],
  ])('%s is unavailable, with no detail', async (_n, next) => {
    sink.next = next ?? { not: 'an answer' };
    const r = await call(source.addStep(buildInput), 'write', GOOD_ARGS.write);
    expect(r).toEqual({ ok: false, refusal: 'unavailable' });
    expect(JSON.stringify(r)).not.toContain(CANARY);
  });

  it('sh output over the caps is cut again at the door, and flagged', async () => {
    sink.next = {
      ok: true,
      value: {
        exitCode: 0,
        timedOut: false,
        stdout: 'é'.repeat(SH_STDOUT_MAX_BYTES),
        stderr: 'x'.repeat(SH_STDERR_MAX_BYTES + 10),
        stdoutCut: false,
        stderrCut: false,
      },
    };
    const r = await call(source.addStep(buildInput), 'sh', GOOD_ARGS.sh);
    if (!r.ok || !('value' in r)) throw new Error('expected a value');
    const v = r.value as { stdout: string; stderr: string; stdoutCut: boolean; stderrCut: boolean };
    expect(Buffer.byteLength(v.stdout, 'utf8')).toBe(SH_STDOUT_MAX_BYTES);
    expect(v.stdout).not.toContain('�');
    expect(Buffer.byteLength(v.stderr, 'utf8')).toBe(SH_STDERR_MAX_BYTES);
    expect([v.stdoutCut, v.stderrCut]).toEqual([true, true]);
  });

  it('read content over the file cap is cut again at the door', async () => {
    sink.next = { ok: true, value: { content: 'y'.repeat(FILE_MAX_BYTES + 5), bytes: FILE_MAX_BYTES + 5, cut: false } };
    const r = await call(source.addStep(buildInput), 'read', GOOD_ARGS.read);
    expect(r).toMatchObject({ ok: true, value: { bytes: FILE_MAX_BYTES, cut: true } });
  });

  it('cutUtf8 never splits a character', () => {
    expect(cutUtf8('aé', 2)).toEqual({ text: 'a', cut: true });
    expect(cutUtf8('aé', 3)).toEqual({ text: 'aé', cut: false });
    expect(cutUtf8('😀😀', 5)).toEqual({ text: '😀', cut: true });
  });
});

describe('through the door to the real sink (seat-box SandboxTools over FakeSandbox; inv-56)', () => {
  let rig: SeatToolsRig;
  let real: McpDoor;
  beforeAll(async () => {
    rig = await startSeatToolsRig();
    real = await start({ tools: rig.sink });
  });
  afterAll(async () => {
    await real.close();
    await rig.cleanup();
  });

  async function live(files: Record<string, string> = { 'a.txt': 'alpha\n' }, input: unknown = buildInput) {
    const token = source.addStep(input);
    const s = await rig.step(hashRunToken(token), (input as { kind: 'build' }).kind, files);
    return { token, ...s };
  }
  const t = (token: string, name: SandboxToolName, args: Record<string, unknown>) =>
    callDoorTool({ url: real.url, token, name, args });

  it('write, read, edit and sh work in the step’s own worktree', async () => {
    const s = await live();
    expect(await t(s.token, 'write', { path: 'src/b.txt', content: 'one two\n' })).toEqual({
      ok: true,
      value: { bytes: 8 },
    });
    expect(await t(s.token, 'edit', { path: 'src/b.txt', oldText: 'two', newText: 'three' })).toEqual({
      ok: true,
      value: { replacements: 1 },
    });
    expect(await t(s.token, 'read', { path: 'src/b.txt' })).toEqual({
      ok: true,
      value: { content: 'one three\n', bytes: 10, cut: false },
    });
    expect(readFileSync(join(s.dir, 'src/b.txt'), 'utf8')).toBe('one three\n');
    expect(await t(s.token, 'sh', { argv: ['/bin/cat', 'a.txt'] })).toMatchObject({
      ok: true,
      value: { exitCode: 0, stdout: 'alpha\n' },
    });
  });

  it('../, absolute and .git paths are bad-path; a symlink out is outside-worktree; nothing outside changes', async () => {
    const s = await live();
    const outside = join(s.dir, '..', 'outside.txt');
    writeFileSync(outside, 'untouched\n');
    for (const path of ['../outside.txt', '/etc/passwd', 'a/../../outside.txt', '.git/config']) {
      expect(await t(s.token, 'read', { path }), path).toEqual({ ok: false, refusal: 'bad-path' });
      expect(await t(s.token, 'write', { path, content: 'x' }), path).toEqual({ ok: false, refusal: 'bad-path' });
    }
    expect(await t(s.token, 'sh', { argv: ['/bin/ls'], cwd: '../..' })).toEqual({ ok: false, refusal: 'bad-path' });
    symlinkSync(outside, join(s.dir, 'out'));
    expect(await t(s.token, 'read', { path: 'out' })).toEqual({ ok: false, refusal: 'outside-worktree' });
    expect(await t(s.token, 'write', { path: 'out', content: 'pwned' })).toEqual({
      ok: false,
      refusal: 'outside-worktree',
    });
    expect(readFileSync(outside, 'utf8')).toBe('untouched\n');
  });

  it('output over the cap is cut', async () => {
    const s = await live();
    const r = await t(s.token, 'sh', {
      argv: ['/usr/bin/head', '-c', String(SH_STDOUT_MAX_BYTES + 1000), '/dev/zero'],
    });
    expect(r).toMatchObject({ ok: true, value: { stdoutCut: true } });
  });

  it('another run’s token reaches only its own worktree', async () => {
    const a = await live({ 'a.txt': 'run A\n' });
    const b = await live({ 'a.txt': 'run B\n' });
    expect(await t(a.token, 'read', { path: 'a.txt' })).toMatchObject({ value: { content: 'run A\n' } });
    expect(await t(b.token, 'read', { path: 'a.txt' })).toMatchObject({ value: { content: 'run B\n' } });
    await t(b.token, 'write', { path: 'a.txt', content: 'B wrote\n' });
    expect(readFileSync(join(a.dir, 'a.txt'), 'utf8')).toBe('run A\n');
  });

  it('an ended step is refused, at the door and at the sink', async () => {
    const s = await live();
    source.end(s.token);
    expect(await t(s.token, 'read', { path: 'a.txt' })).toEqual({ ok: false, refusal: 'not-running' });
    // Even were the door's source wrong, the sink's binding is gone too.
    s.unbind();
    expect(await rig.sink.read(hashRunToken(s.token), { path: 'a.txt' })).toEqual({
      ok: false,
      refusal: 'not-running',
    });
  });
});
