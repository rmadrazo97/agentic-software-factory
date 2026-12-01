// v0.7 (plan-v0.7 3.5, call 6; inv-69's token side): the harness runs inside its microVM on a key
// route, so agent commands there can read the run token. The token must open nothing but its own
// step's tools: on the `sandbox` harness host the listing is `get_step_input` and, for build and
// fix with a raise sink, `raise`; never `sh`, `read`, `write` or `edit`. The token of an ended
// step, of another run's step and a session token are refused; the token never reaches `/session`.
import {
  type BuildInput,
  GET_STEP_INPUT_TOOL,
  generateRunToken,
  hashRunToken,
  type McpDoor,
  type McpDoorOptions,
  RAISE_TOOL,
  type RaiseInput,
  type RaiseSink,
  SANDBOX_TOOLS,
  type SandboxToolName,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type VerifyInput,
} from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callDoorTool, listDoorTools, readStepInput } from './client.js';
import type { StepBoundSink } from './sandbox.js';
import { startMcpDoor } from './server.js';

const T0 = new Date('2026-12-01T12:00:00Z');
const brief = { title: 'Add a dark mode toggle', intent: 'Users want a dark theme.', acceptance: ['Toggle persists'] };
const buildA: BuildInput = { kind: 'build', key: 'ASF-1', app: 'web', brief };
const buildB: BuildInput = { kind: 'build', key: 'ASF-2', app: 'api', brief };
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
const RAISE: RaiseInput = {
  app: 'web',
  title: 'Flaky date test in utils',
  text: 'The test of formatDate fails near midnight UTC.',
  dedupeKey: 'web:utils/date.test.ts#midnight',
  private: false,
};
const ARGS: Record<SandboxToolName, Record<string, unknown>> = {
  sh: { argv: ['/usr/bin/env'] },
  read: { path: 'a.txt' },
  write: { path: 'a.txt', content: 'abc' },
  edit: { path: 'a.txt', oldText: 'a', newText: 'b' },
};

class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean }>();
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
    const s = this.steps.get(tokenHash);
    return s?.running ? (s.input as Exclude<StepInput, SessionInput>) : null;
  }
  async forSession(): Promise<SessionInput | null> {
    return null;
  }
}

/** A seat sink that serves only the tokens bound to a seat-box step; records every tool call. */
class SeatSink implements StepBoundSink {
  readonly seat = new Set<string>();
  readonly calls: string[] = [];
  servesAnswer: 'bound' | 'throw' | 'odd' = 'bound';
  serves(tokenHash: string): boolean {
    if (this.servesAnswer === 'throw') throw new Error('sink down');
    if (this.servesAnswer === 'odd') return 'yes' as unknown as boolean;
    return this.seat.has(tokenHash);
  }
  private answer(tool: string): Promise<never> {
    this.calls.push(tool);
    return Promise.resolve({ ok: true, value: { bytes: 3 } } as never);
  }
  sh = () => this.answer('sh');
  read = () => this.answer('read');
  write = () => this.answer('write');
  edit = () => this.answer('edit');
}

class Raises implements RaiseSink {
  readonly calls: string[] = [];
  async raise(tokenHash: string): Promise<{ key: string }> {
    this.calls.push(tokenHash);
    return { key: 'ASF-9' };
  }
}

let source: FakeSource;
let sink: SeatSink;
let raises: Raises;
/** A key-route deployment: no sandbox tool sink at all. */
let keyDoor: McpDoor;
/** A deployment with both hosts wired (waves B to D): the sink says which steps it serves. */
let mixed: McpDoor;

function start(o: Partial<McpDoorOptions>): Promise<McpDoor> {
  return startMcpDoor({ host: '127.0.0.1', port: 0, apiToken: 'a'.repeat(48), source, now: () => T0, ...o });
}

beforeAll(async () => {
  source = new FakeSource();
  sink = new SeatSink();
  raises = new Raises();
  keyDoor = await start({ raises });
  mixed = await start({ tools: sink, raises });
});
afterAll(async () => {
  await keyDoor.close();
  await mixed.close();
});
afterEach(() => {
  sink.calls.length = 0;
  sink.servesAnswer = 'bound';
  raises.calls.length = 0;
});

const names = async (token: string, url: string) => (await listDoorTools({ url, token })).map((t) => t.name);
const call = (url: string, token: string, name: string, args: Record<string, unknown>) =>
  callDoorTool({ url, token, name, args });

describe('inv-69: the tool list on the sandbox host', () => {
  it.each([
    ['build', buildA, [GET_STEP_INPUT_TOOL, RAISE_TOOL]],
    ['fix', fixInput, [GET_STEP_INPUT_TOOL, RAISE_TOOL]],
    ['verify', verifyInput, [GET_STEP_INPUT_TOOL]],
  ] as const)('%s on a key-route deployment: get_step_input and, where allowed, raise', async (_k, input, want) => {
    const token = source.addStep(input);
    expect(await names(token, keyDoor.url)).toEqual(want);
    expect(await names(token, mixed.url)).toEqual(want);
  });

  it('a seat-box step on the same door still sees its sandbox tools; the sandbox-host step does not', async () => {
    const seatToken = source.addStep(buildA);
    sink.seat.add(hashRunToken(seatToken));
    const keyToken = source.addStep(buildA);
    expect(await names(seatToken, mixed.url)).toEqual([GET_STEP_INPUT_TOOL, ...SANDBOX_TOOLS, RAISE_TOOL]);
    expect(await names(keyToken, mixed.url)).toEqual([GET_STEP_INPUT_TOOL, RAISE_TOOL]);
  });

  it('a sink whose `serves` throws or answers anything but true serves nothing (closed)', async () => {
    const token = source.addStep(buildA);
    sink.seat.add(hashRunToken(token));
    for (const a of ['throw', 'odd'] as const) {
      sink.servesAnswer = a;
      expect(await names(token, mixed.url), a).toEqual([GET_STEP_INPUT_TOOL, RAISE_TOOL]);
      expect(await call(mixed.url, token, 'read', ARGS.read), a).toEqual({ ok: false, refusal: 'not-allowed' });
    }
    expect(sink.calls).toEqual([]);
  });

  it.each(SANDBOX_TOOLS)('calling %s from the sandbox host reaches no sink', async (tool) => {
    const token = source.addStep(buildA);
    expect(await call(keyDoor.url, token, tool, ARGS[tool])).toEqual({ ok: false, refusal: 'unknown-tool' });
    expect(await call(mixed.url, token, tool, ARGS[tool])).toEqual({ ok: false, refusal: 'not-allowed' });
    expect(sink.calls).toEqual([]);
  });

  it('get_step_input and raise work for the running step', async () => {
    const token = source.addStep(buildA);
    expect(await readStepInput({ url: keyDoor.url, token })).toEqual({ ok: true, input: buildA });
    expect(await call(keyDoor.url, token, RAISE_TOOL, { ...RAISE })).toEqual({ ok: true, value: { key: 'ASF-9' } });
    expect(raises.calls).toEqual([hashRunToken(token)]);
  });
});

describe("inv-69: a token opens only its own running step's tools", () => {
  it("each token reads its own step's input, never another run's", async () => {
    const a = source.addStep(buildA);
    const b = source.addStep(buildB);
    expect(await readStepInput({ url: keyDoor.url, token: a })).toEqual({ ok: true, input: buildA });
    expect(await readStepInput({ url: keyDoor.url, token: b })).toEqual({ ok: true, input: buildB });
    // A key in the call does not move a run token to another item.
    expect(await readStepInput({ url: keyDoor.url, token: a, key: 'ASF-2' })).toEqual({
      ok: false,
      refusal: 'malformed',
    });
  });

  it('the token of an ended step is refused, for every tool, and lists nothing extra', async () => {
    const token = source.addStep(buildA);
    sink.seat.add(hashRunToken(token));
    source.end(token);
    expect(await readStepInput({ url: keyDoor.url, token })).toEqual({ ok: false, refusal: 'not-running' });
    expect(await call(keyDoor.url, token, RAISE_TOOL, { ...RAISE })).toEqual({ ok: false, refusal: 'not-running' });
    expect(await call(mixed.url, token, 'sh', ARGS.sh)).toEqual({ ok: false, refusal: 'not-running' });
    expect(await names(token, mixed.url)).toEqual([GET_STEP_INPUT_TOOL]);
    expect(raises.calls).toEqual([]);
    expect(sink.calls).toEqual([]);
  });

  it('a made-up run token is refused', async () => {
    expect(await readStepInput({ url: keyDoor.url, token: generateRunToken() })).toEqual({
      ok: false,
      refusal: 'not-running',
    });
  });

  it('a session token is refused (retired)', async () => {
    expect(await readStepInput({ url: keyDoor.url, token: `asfs.ASF-1.1893456000.${'A'.repeat(43)}` })).toEqual({
      ok: false,
      refusal: 'session-token-retired',
    });
  });

  it('a run token never reaches /session', async () => {
    const token = source.addStep(buildA);
    const session = keyDoor.url.replace(/\/mcp$/, '/session');
    expect(await readStepInput({ url: session, token })).toEqual({ ok: false, refusal: 'malformed' });
  });
});
