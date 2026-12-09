// Issue #12: the door tells `onRunCall` of every tool call a run token makes on `/mcp`: the served
// tool's name (`unknown` for none), the outcome and its code, and the step holding the token. Never
// the arguments, the answer, the token or its hash; a throwing or rejecting hook changes nothing.
import {
  type BuildInput,
  GET_STEP_INPUT_TOOL,
  generateRunToken,
  hashRunToken,
  type McpDoor,
  type McpDoorOptions,
  type McpRunCall,
  type SandboxToolName,
  type SandboxToolSink,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type VerifyInput,
} from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callDoorTool, readStepInput } from './client.js';
import { runCallOf, startMcpDoor } from './server.js';

const T0 = new Date('2026-12-09T12:00:00Z');
const CANARY = 'CANARY-7f3a';
const brief = { title: 'Add a dark mode toggle', intent: 'Users want a dark theme.', acceptance: ['Toggle persists'] };
const buildInput: BuildInput = { kind: 'build', key: 'ASF-1', app: 'web', brief };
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

class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean; stepId: string }>();
  addStep(input: unknown, stepId: string, running = true): string {
    const token = generateRunToken();
    this.steps.set(hashRunToken(token), { input, running, stepId });
    return token;
  }
  async forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null> {
    const s = this.steps.get(tokenHash);
    return s?.running ? (s.input as Exclude<StepInput, SessionInput>) : null;
  }
  async forSession(): Promise<SessionInput | null> {
    return null;
  }
  stepIdFor(tokenHash: string): string | null {
    return this.steps.get(tokenHash)?.stepId ?? null;
  }
}

const sink: SandboxToolSink = {
  sh: async () => ({
    ok: true,
    value: { exitCode: 1, timedOut: false, stdout: `${CANARY}\n`, stderr: '', stdoutCut: false, stderrCut: false },
  }),
  read: async () => ({ ok: false, refusal: 'not-found' }),
  write: async () => ({ ok: true, value: { bytes: 3 } }),
  edit: async () => {
    throw new Error(`sink down ${CANARY}`);
  },
};

/** A sink whose `serves` read throws outside the door's guards: the door's handler throws. */
const brokenSink = Object.defineProperty({ ...sink }, 'serves', {
  get() {
    throw new Error(`broken ${CANARY}`);
  },
}) as SandboxToolSink;

const source = new FakeSource();
const calls: McpRunCall[] = [];
const hookCalls = { throwing: 0, rejecting: 0 };
let door: McpDoor;
let throwing: McpDoor;
let rejecting: McpDoor;
let broken: McpDoor;

function start(o: Partial<McpDoorOptions>): Promise<McpDoor> {
  return startMcpDoor({ host: '127.0.0.1', port: 0, apiToken: 'a'.repeat(48), source, now: () => T0, ...o });
}

beforeAll(async () => {
  door = await start({ tools: sink, onRunCall: (c) => calls.push(c) });
  throwing = await start({
    tools: sink,
    onRunCall: () => {
      hookCalls.throwing += 1;
      throw new Error('log down');
    },
  });
  rejecting = await start({
    tools: sink,
    onRunCall: (async () => {
      hookCalls.rejecting += 1;
      return Promise.reject(new Error('log down'));
    }) as never,
  });
  broken = await start({ tools: brokenSink, onRunCall: (c) => calls.push(c) });
});
afterAll(async () => {
  await door.close();
  await throwing.close();
  await rejecting.close();
  await broken.close();
});
afterEach(() => {
  calls.length = 0;
});

const call = (token: string | null, name: string, args: Record<string, unknown>, url = door.url) =>
  callDoorTool({ url, token, name, args });

describe('issue #12: run-token tool calls are logged with fixed fields', () => {
  it('get_step_input: the tool, ok and the step', async () => {
    const token = source.addStep(buildInput, 'step-1');
    expect((await readStepInput({ url: door.url, token })).ok).toBe(true);
    expect(calls).toEqual([{ tool: GET_STEP_INPUT_TOOL, outcome: 'ok', code: null, stepId: 'step-1' }]);
  });

  it('sandbox tools: ok (whatever the exit code), a sink refusal, a sink fault, a refused kind', async () => {
    const token = source.addStep(buildInput, 'step-2');
    await call(token, 'sh', { argv: ['/bin/echo', CANARY] });
    await call(token, 'read', { path: `${CANARY}.txt` });
    await call(token, 'edit', { path: 'a.txt', oldText: CANARY, newText: 'b' });
    const verify = source.addStep(verifyInput, 'step-3');
    await call(verify, 'sh', { argv: ['/bin/ls'] });
    expect(calls).toEqual([
      { tool: 'sh', outcome: 'ok', code: null, stepId: 'step-2' },
      { tool: 'read', outcome: 'refused', code: 'not-found', stepId: 'step-2' },
      { tool: 'edit', outcome: 'refused', code: 'unavailable', stepId: 'step-2' },
      { tool: 'sh', outcome: 'refused', code: 'not-allowed', stepId: 'step-3' },
    ]);
    // Never an argument, an answer or the token.
    const text = JSON.stringify(calls);
    expect(text).not.toContain(CANARY);
    expect(text).not.toContain(token);
    expect(text).not.toContain(hashRunToken(token));
  });

  it('an ended step: refused not-running; an unknown tool is `unknown`, never the caller’s name', async () => {
    const ended = source.addStep(buildInput, 'step-4', false);
    expect(await readStepInput({ url: door.url, token: ended })).toEqual({ ok: false, refusal: 'not-running' });
    const token = source.addStep(buildInput, 'step-5');
    await call(token, `exfiltrate_${CANARY}`, {});
    expect(calls).toEqual([
      { tool: GET_STEP_INPUT_TOOL, outcome: 'refused', code: 'not-running', stepId: 'step-4' },
      { tool: 'unknown', outcome: 'refused', code: 'unknown-tool', stepId: 'step-5' },
    ]);
    expect(JSON.stringify(calls)).not.toContain(CANARY);
  });

  it('a token no step holds: a null step', async () => {
    await readStepInput({ url: door.url, token: generateRunToken() });
    expect(calls).toEqual([{ tool: GET_STEP_INPUT_TOOL, outcome: 'refused', code: 'not-running', stepId: null }]);
  });

  it('a refused bearer reaches no tool and is not a run call', async () => {
    await readStepInput({ url: door.url, token: null });
    await readStepInput({ url: door.url, token: 'nonsense' });
    expect(calls).toEqual([]);
  });

  it('a hook that throws or rejects never changes the answer', async () => {
    for (const d of [throwing, rejecting]) {
      const token = source.addStep(buildInput, 'step-6');
      expect(await readStepInput({ url: d.url, token })).toEqual({ ok: true, input: buildInput });
      const r = await call(token, 'write', { path: 'a.txt', content: 'abc' }, d.url);
      expect(r.ok).toBe(true);
    }
    // The hooks ran (once per call) and their failures went nowhere.
    expect(hookCalls).toEqual({ throwing: 2, rejecting: 2 });
  });

  it('a call that throws inside the door is logged as an error with no code', async () => {
    const token = source.addStep(buildInput, 'step-7');
    const r = await call(token, 'write', { path: 'a.txt', content: CANARY }, broken.url);
    expect(r.ok).toBe(false);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([{ tool: 'write', outcome: 'error', code: null, stepId: 'step-7' }]);
    expect(JSON.stringify(calls)).not.toContain(CANARY);
  });
});

describe('runCallOf', () => {
  const text = (t: string) => ({ isError: true, content: [{ type: 'text' as const, text: t }] });
  it('takes only a known code from the result text', () => {
    expect(runCallOf('sh', text('refused: bad-path'), 's')).toEqual({
      tool: 'sh',
      outcome: 'refused',
      code: 'bad-path',
      stepId: 's',
    });
    expect(runCallOf('sh', text(`refused: ${CANARY.toLowerCase()}`), null).code).toBeNull();
    expect(runCallOf('get_step_input', text('error: conflict (run-active): the run moved'), null)).toEqual({
      tool: 'get_step_input',
      outcome: 'error',
      code: 'conflict',
      stepId: null,
    });
    expect(runCallOf('sh', text(`free text ${CANARY}`), null)).toEqual({
      tool: 'sh',
      outcome: 'error',
      code: null,
      stepId: null,
    });
    expect(runCallOf(null, { content: [] }, null)).toEqual({
      tool: 'unknown',
      outcome: 'ok',
      code: null,
      stepId: null,
    });
  });

  it('every sandbox tool name is logged as itself', () => {
    for (const t of ['sh', 'read', 'write', 'edit'] satisfies SandboxToolName[]) {
      expect(runCallOf(t, { content: [] }, null).tool).toBe(t);
    }
  });
});
