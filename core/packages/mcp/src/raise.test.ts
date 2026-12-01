// v0.5 §3.1 (V5-3): the `raise` tool on `/mcp`. Only a run token whose step is a running `build`
// or `fix` step reaches the sink; a session token, an owner session, an ended step and a verify
// step cannot raise (triage holds no token at all). The input is checked with the catalogue's
// strict schema and no value is ever echoed.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type BuildInput,
  type FixInput,
  GET_STEP_INPUT_TOOL,
  GET_STEP_INPUT_TOOL_ID,
  generateRunToken,
  hashRunToken,
  type McpDoor,
  type McpDoorOptions,
  RAISE_REFUSALS,
  RAISE_TOOL,
  RAISE_TOOL_ID,
  type RaiseAnswer,
  type RaiseInput,
  type RaiseSink,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type VerifyInput,
} from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callDoorTool, listDoorTools } from './client.js';
import { startMcpDoor } from './server.js';
import { FakeUsers } from './testing/fakes.js';

const T0 = new Date('2026-12-01T12:00:00Z');
const brief = { title: 'Add a dark mode toggle', intent: 'Users want a dark theme.', acceptance: ['Toggle persists'] };
const buildInput: BuildInput = { kind: 'build', key: 'ASF-1', app: 'web', brief };
const fixInput: FixInput = {
  kind: 'fix',
  key: 'ASF-1',
  app: 'web',
  brief,
  failedChecks: [{ name: 'ci / test', conclusion: 'failure' }],
  reviewText: 'Keep the setting name.',
};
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

const CANARY = 'CANARY-7f3a';
const GOOD: RaiseInput = {
  app: 'web',
  title: 'Flaky date test in utils',
  text: 'The test of formatDate fails near midnight UTC.',
  dedupeKey: 'web:utils/date.test.ts#midnight',
  private: false,
};

class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean }>();
  throwNext = false;

  addStep(input: unknown, running = true): string {
    const token = generateRunToken();
    this.steps.set(hashRunToken(token), { input, running });
    return token;
  }

  async forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null> {
    if (this.throwNext) {
      this.throwNext = false;
      throw new Error('db down');
    }
    const s = this.steps.get(tokenHash);
    return s?.running ? (s.input as Exclude<StepInput, SessionInput>) : null;
  }

  async forSession(): Promise<SessionInput | null> {
    return null;
  }
}

/** A scriptable sink: records every call; answers `next` (or throws it). */
class FakeSink implements RaiseSink {
  readonly calls: { tokenHash: string; input: RaiseInput }[] = [];
  next: unknown = { key: 'ASF-9' };

  async raise(tokenHash: string, input: RaiseInput): Promise<RaiseAnswer> {
    this.calls.push({ tokenHash, input });
    if (this.next instanceof Error) throw this.next;
    return this.next as RaiseAnswer;
  }
}

const OWNER = { login: 'owner', id: 4242 };
const OWNER_TOKEN = 'gho_ownersessiontoken0123456789';
let source: FakeSource;
let sink: FakeSink;
let door: McpDoor;
let bare: McpDoor;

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

beforeAll(async () => {
  source = new FakeSource();
  sink = new FakeSink();
  door = await start({ raises: sink });
  bare = await start();
});
afterAll(async () => {
  await door.close();
  await bare.close();
});
afterEach(() => {
  sink.calls.length = 0;
  sink.next = { key: 'ASF-9' };
});

const raise = (token: string | null, args: Record<string, unknown> = GOOD, url = door.url) =>
  callDoorTool({ url, token, name: RAISE_TOOL, args });
const names = async (token: string, url = door.url) => (await listDoorTools({ url, token })).map((t) => t.name);

describe('who sees the raise tool', () => {
  it.each([
    ['build', buildInput],
    ['fix', fixInput],
  ])('a running %s step: get_step_input and raise; raise is not read-only', async (_k, input) => {
    const tools = await listDoorTools({ url: door.url, token: source.addStep(input) });
    expect(tools.map((t) => t.name)).toEqual([GET_STEP_INPUT_TOOL, RAISE_TOOL]);
    const r = tools.find((t) => t.name === RAISE_TOOL);
    expect(r?.readOnlyHint).toBe(false);
    expect(Object.keys((r?.inputSchema.properties ?? {}) as object).sort()).toEqual([
      'app',
      'dedupeKey',
      'evidence',
      'private',
      'text',
      'title',
    ]);
    expect(r?.inputSchema.additionalProperties).toBe(false);
  });

  it('a verify step, an ended step and an unknown token see get_step_input only', async () => {
    expect(await names(source.addStep(verifyInput))).toEqual([GET_STEP_INPUT_TOOL]);
    expect(await names(source.addStep(buildInput, false))).toEqual([GET_STEP_INPUT_TOOL]);
    expect(await names(generateRunToken())).toEqual([GET_STEP_INPUT_TOOL]);
  });

  it('a source fault lists no raise tool (closed)', async () => {
    const token = source.addStep(buildInput);
    source.throwNext = true;
    expect(await names(token)).toEqual([GET_STEP_INPUT_TOOL]);
  });

  it('a door started without a sink never lists it, and a call is an unknown tool', async () => {
    const token = source.addStep(buildInput);
    expect(await names(token, bare.url)).toEqual([GET_STEP_INPUT_TOOL]);
    expect(await raise(token, GOOD, bare.url)).toEqual({ ok: false, refusal: 'unknown-tool' });
  });

  it('the owner signed in on /mcp never sees or reaches it', async () => {
    expect(await names(OWNER_TOKEN)).not.toContain(RAISE_TOOL);
    expect(await raise(OWNER_TOKEN)).toEqual({ ok: false, refusal: 'unknown-tool' });
    expect(sink.calls).toEqual([]);
  });
});

describe('who cannot raise', () => {
  it('a v0.2 session token is refused before any tool', async () => {
    expect(await raise('asfs.ASF-1.1767225600.abcdef')).toEqual({ ok: false, refusal: 'session-token-retired' });
  });

  it('no token, or a run token on /session', async () => {
    expect(await raise(null)).toEqual({ ok: false, refusal: 'no-token' });
    const sessionUrl = door.url.replace(/\/mcp$/, '/session');
    expect(await raise(source.addStep(buildInput), GOOD, sessionUrl)).toEqual({ ok: false, refusal: 'malformed' });
    expect(await raise(OWNER_TOKEN, GOOD, sessionUrl)).toEqual({ ok: false, refusal: 'unknown-tool' });
  });

  it('an ended step and an unknown token: not-running', async () => {
    expect(await raise(source.addStep(fixInput, false))).toEqual({ ok: false, refusal: 'not-running' });
    expect(await raise(generateRunToken())).toEqual({ ok: false, refusal: 'not-running' });
  });

  it('a running verify step: not-allowed, whatever the input', async () => {
    const token = source.addStep(verifyInput);
    expect(await raise(token)).toEqual({ ok: false, refusal: 'not-allowed' });
    expect(await raise(token, { junk: true })).toEqual({ ok: false, refusal: 'not-allowed' });
  });

  it('a source fault: unavailable, no detail', async () => {
    const token = source.addStep(buildInput);
    source.throwNext = true;
    expect(await raise(token)).toEqual({ ok: false, refusal: 'unavailable' });
  });

  it('none of these reached the sink', async () => {
    await raise(source.addStep(verifyInput));
    await raise(source.addStep(buildInput, false));
    expect(sink.calls).toEqual([]);
  });
});

describe('the input', () => {
  const bad: [string, Record<string, unknown>][] = [
    ['an extra field (raisedBy is never input)', { ...GOOD, raisedBy: 'core:implementer' }],
    ['a run ID as input', { ...GOOD, runId: '00000000-0000-4000-8000-000000000000' }],
    ['a two-line title', { ...GOOD, title: `first\n${CANARY}` }],
    ['a title over 80', { ...GOOD, title: `${CANARY}${'x'.repeat(80)}` }],
    ['a text over 4000', { ...GOOD, text: `${CANARY}${'x'.repeat(4000)}` }],
    ['a NUL in the text', { ...GOOD, text: `${CANARY}\0` }],
    ['a key outside the pattern', { ...GOOD, dedupeKey: `${CANARY} with spaces` }],
    ['a maskable key', { ...GOOD, dedupeKey: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' }],
    ['no private flag', { app: 'web', title: 'T', text: 'x', dedupeKey: 'k' }],
    ['an unknown evidence kind', { ...GOOD, evidence: { kind: 'trust-me', note: CANARY } }],
    ['a blank command', { ...GOOD, evidence: { kind: 'command', script: '   ' } }],
    ['an app that is not a name', { ...GOOD, app: `../${CANARY}` }],
  ];

  it.each(bad)('%s: malformed, nothing echoed, the sink not called', async (_n, args) => {
    const token = source.addStep(buildInput);
    const r = await raise(token, args);
    expect(r).toEqual({ ok: false, refusal: 'malformed' });
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(sink.calls).toEqual([]);
  });

  it('a valid raise reaches the sink with the token hash (never the token) and the parsed input', async () => {
    const token = source.addStep(buildInput);
    const input = { ...GOOD, private: true, evidence: { kind: 'command', script: 'npm test -- date' } };
    expect(await raise(token, input)).toEqual({ ok: true, value: { key: 'ASF-9' } });
    expect(sink.calls).toEqual([{ tokenHash: hashRunToken(token), input }]);
    expect(JSON.stringify(sink.calls)).not.toContain(token);
  });
});

describe('the answer', () => {
  it.each(RAISE_REFUSALS)('the sink refuses %s: the code alone', async (code) => {
    sink.next = { refused: code };
    expect(await raise(source.addStep(fixInput))).toEqual({ ok: false, refusal: code });
  });

  it.each<[string, unknown]>([
    ['a thrown error', new Error(`postgres://secret ${CANARY}`)],
    ['a key that is not an item key', { key: CANARY }],
    ['an unknown refusal', { refused: CANARY }],
    ['both a key and a refusal', { key: 'ASF-2', refused: 'cap-open' }],
    ['an evidence result', { key: 'ASF-2', evidence: 'checked' }],
    ['nothing', null],
  ])('%s: unavailable, no detail', async (_n, next) => {
    sink.next = next;
    const r = await raise(source.addStep(buildInput));
    expect(r).toEqual({ ok: false, refusal: 'unavailable' });
    expect(JSON.stringify(r)).not.toContain(CANARY);
  });
});

// fake-claude's `raise` behaviour calls the tool over MCP the way `claude` does (initialize,
// notifications/initialized, tools/call) with the MCP config a launch writes. `@asf/mcp` imports
// api only, so the generator is loaded by path (as `testing/fakes.ts` loads the FakeIdp).
describe('end to end with fake-claude', () => {
  const FAKE_CLAUDE_PATH = fileURLToPath(new URL('../../seams/src/fakes/fake-claude.ts', import.meta.url));
  interface FakeClaudeModule {
    fakeClaudeSource(i: { nodePath: string; version: string }): string;
    FAKE_CLAUDE_ENV: string;
  }
  let dir: string;
  let mod: FakeClaudeModule;
  beforeAll(async () => {
    mod = (await import(/* @vite-ignore */ FAKE_CLAUDE_PATH)) as FakeClaudeModule;
    dir = mkdtempSync(join(tmpdir(), 'asf-mcp-raise-'));
    writeFileSync(join(dir, 'claude.mjs'), mod.fakeClaudeSource({ nodePath: process.execPath, version: '2.1.332' }));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function runClaude(token: string, allowed: string[], name: string): Promise<unknown[]> {
    const work = mkdtempSync(join(dir, `${name}-`));
    const mcpConfig = join(work, 'mcp.json');
    writeFileSync(
      mcpConfig,
      JSON.stringify({
        mcpServers: { factory: { type: 'http', url: door.url, headers: { Authorization: `Bearer ${token}` } } },
      }),
    );
    const answersFile = join(dir, `${name}.jsonl`);
    const argv = ['--tools', 'Read,Edit', '--allowedTools', allowed.join(','), '--mcp-config', mcpConfig];
    const env = {
      PATH: process.env.PATH ?? '',
      [mod.FAKE_CLAUDE_ENV]: JSON.stringify({ behaviour: 'raise', raise: { answersFile, times: 2 } }),
    };
    await new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, [join(dir, 'claude.mjs'), ...argv], {
        cwd: work,
        env,
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      p.stdin.end('Call get_step_input.\n');
      p.on('error', reject);
      p.on('exit', () => resolve());
    });
    return readFileSync(answersFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as unknown);
  }

  it('a build step with the tool allowed raises; the sink answers each call', async () => {
    sink.next = { key: 'ASF-12' };
    const token = source.addStep(buildInput);
    const answers = await runClaude(token, ['Read', 'Edit', GET_STEP_INPUT_TOOL_ID, RAISE_TOOL_ID], 'allowed');
    expect(answers).toEqual([
      { ok: true, value: { key: 'ASF-12' } },
      { ok: true, value: { key: 'ASF-12' } },
    ]);
    expect(sink.calls.map((c) => c.tokenHash)).toEqual([hashRunToken(token), hashRunToken(token)]);
  });

  it('without the tool in --allowedTools: a permission denial, nothing reaches the door', async () => {
    const answers = await runClaude(source.addStep(buildInput), ['Read', 'Edit', GET_STEP_INPUT_TOOL_ID], 'denied');
    expect(answers).toEqual([{ denied: true }, { denied: true }]);
    expect(sink.calls).toEqual([]);
  });

  it('a verify token with the tool allowed by a fooled harness: refused not-allowed', async () => {
    const answers = await runClaude(source.addStep(verifyInput), [GET_STEP_INPUT_TOOL_ID, RAISE_TOOL_ID], 'verify');
    expect(answers).toEqual([
      { ok: false, text: 'refused: not-allowed' },
      { ok: false, text: 'refused: not-allowed' },
    ]);
    expect(sink.calls).toEqual([]);
  });
});
