import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import {
  type BuildInput,
  deriveSessionToken,
  type FixInput,
  GET_STEP_INPUT_TOOL,
  generateRunToken,
  hashRunToken,
  type McpDoor,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type VerifyInput,
} from '@asf/api';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readStepInput } from './client.js';
import { startMcpDoor } from './server.js';

const API_TOKEN = 'a'.repeat(48);
const T0 = new Date('2026-11-30T12:00:00Z');
const brief = { title: 'Add a dark mode toggle', intent: 'Users want a dark theme.', acceptance: ['Toggle persists'] };
const sha = (c: string) => c.repeat(40);

const buildInput: BuildInput = { kind: 'build', key: 'ASF-1', app: 'web', brief };
const fixInput: FixInput = {
  kind: 'fix',
  key: 'ASF-1',
  app: 'web',
  brief,
  failedChecks: [{ name: 'ci / test', conclusion: 'failure' }],
  reviewText: 'Please keep the old setting name.',
};
const verifyInput: VerifyInput = {
  kind: 'verify',
  key: 'ASF-1',
  brief,
  baseSha: sha('a'),
  headSha: sha('b'),
  diff: 'diff --git a/x b/x\n+dark\n',
  diffTruncated: false,
  checks: [{ name: 'ci / test', status: 'success' }],
};
const sessionInput: SessionInput = { kind: 'session', key: 'ASF-1', app: 'web', brief };

/** A scriptable source: steps by token hash with a running flag; briefs by item key. */
class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean }>();
  readonly briefs = new Map<string, unknown>();
  readonly seenHashes: string[] = [];
  throwNext = false;

  addStep(input: unknown, running = true): string {
    const token = generateRunToken();
    this.steps.set(hashRunToken(token), { input, running });
    return token;
  }

  async forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null> {
    this.seenHashes.push(tokenHash);
    if (this.throwNext) {
      this.throwNext = false;
      throw new Error('db down: postgres://secret@host');
    }
    const s = this.steps.get(tokenHash);
    return s?.running ? (s.input as Exclude<StepInput, SessionInput>) : null;
  }

  /** What each `forSession` call was asked: the key and the takeover run, if any. */
  readonly sessionCalls: { key: string; takeoverRunId: string | null }[] = [];
  /** Takeover runs the fake treats as still open, per key (review M1). */
  readonly takeovers = new Map<string, string>();

  async forSession(key: string, o?: { takeoverRunId?: string | null }): Promise<SessionInput | null> {
    const takeoverRunId = o?.takeoverRunId ?? null;
    this.sessionCalls.push({ key, takeoverRunId });
    if (takeoverRunId !== null && this.takeovers.get(key) !== takeoverRunId) return null;
    return (this.briefs.get(key) as SessionInput | undefined) ?? null;
  }
}

let door: McpDoor;
let now = T0;
const source = new FakeSource();

beforeAll(async () => {
  source.briefs.set('ASF-1', sessionInput);
  door = await startMcpDoor({ host: '127.0.0.1', port: 0, apiToken: API_TOKEN, source, now: () => now });
});
afterAll(async () => {
  await door.close();
});

function sessionToken(key: string, ms = 60 * 60 * 1000, apiToken = API_TOKEN): string {
  return deriveSessionToken({ apiToken, key, expiresAt: new Date(now.getTime() + ms), now });
}

const read = (token: string | null) => readStepInput({ url: door.url, token });

describe('binding', () => {
  it('listens on 127.0.0.1 only', () => {
    expect(new URL(door.url).hostname).toBe('127.0.0.1');
    expect(new URL(door.url).pathname).toBe('/mcp');
  });

  it.each(['0.0.0.0', '::', 'localhost', '192.168.1.10', ''])('refuses to bind %j', async (host) => {
    await expect(startMcpDoor({ host, port: 0, apiToken: API_TOKEN, source, now: () => now })).rejects.toThrow(
      /127\.0\.0\.1 only/,
    );
  });
});

describe('the reference MCP client reads each input kind', () => {
  it('lists exactly one tool, get_step_input, taking no arguments', async () => {
    const client = new Client({ name: 't', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(door.url)));
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((t) => t.name)).toEqual([GET_STEP_INPUT_TOOL]);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
  });

  it.each([
    ['build', buildInput],
    ['fix', fixInput],
    ['verify', verifyInput],
  ] as const)('%s: a running step reads its input with its run token', async (_kind, input) => {
    const token = source.addStep(input);
    expect(await read(token)).toEqual({ ok: true, input });
    // The door hands the source the hash only, never the token.
    expect(source.seenHashes.at(-1)).toBe(hashRunToken(token));
    expect(source.seenHashes).not.toContain(token);
  });

  it('session: factory start reads the accepted brief with a session token', async () => {
    expect(await read(sessionToken('ASF-1'))).toEqual({ ok: true, input: sessionInput });
  });

  it('review M1: a takeover token reaches the source with its run; a token for another run reads no brief', async () => {
    const run = '0f1e2d3c-4b5a-4968-8776-655443322110';
    source.takeovers.set('ASF-1', run);
    const token = (r: string) =>
      deriveSessionToken({
        apiToken: API_TOKEN,
        key: 'ASF-1',
        expiresAt: new Date(now.getTime() + 60_000),
        now,
        takeoverRunId: r,
      });
    expect(await read(token(run))).toEqual({ ok: true, input: sessionInput });
    expect(source.sessionCalls.at(-1)).toEqual({ key: 'ASF-1', takeoverRunId: run });
    expect(await read(token('11111111-2222-4333-8444-555555555555'))).toEqual({ ok: false, refusal: 'no-brief' });
    // A plain token is asked about as plain: the source decides its own (stricter) rule.
    await read(sessionToken('ASF-1'));
    expect(source.sessionCalls.at(-1)).toEqual({ key: 'ASF-1', takeoverRunId: null });
    source.takeovers.delete('ASF-1');
  });

  it('a verify diff near the cap arrives whole', async () => {
    const big = { ...verifyInput, diff: `+${'x'.repeat(200 * 1024 - 2)}\n` };
    expect(await read(source.addStep(big))).toEqual({ ok: true, input: big });
  });
});

describe('refusals', () => {
  it('no token', async () => {
    expect(await read(null)).toEqual({ ok: false, refusal: 'no-token' });
  });

  it.each([
    'nonsense',
    'asfr_short',
    `asfr_${'A'.repeat(44)}`,
    'asfs.ASF-1.1.x',
    `ghp_${'a'.repeat(36)}`,
    API_TOKEN,
    'x'.repeat(5000),
  ])('malformed token %#', async (token) => {
    expect(await read(token)).toEqual({ ok: false, refusal: 'malformed' });
  });

  it('a wrong run token (never issued)', async () => {
    expect(await read(generateRunToken())).toEqual({ ok: false, refusal: 'not-running' });
  });

  it("another step's token once that step is no longer running", async () => {
    const ended = source.addStep(buildInput, false);
    expect(await read(ended)).toEqual({ ok: false, refusal: 'not-running' });
  });

  it('a run token stops working when its step stops running', async () => {
    const token = source.addStep(buildInput);
    expect((await read(token)).ok).toBe(true);
    const step = source.steps.get(hashRunToken(token));
    if (step) step.running = false;
    expect(await read(token)).toEqual({ ok: false, refusal: 'not-running' });
  });

  it('a session token signed with another API token', async () => {
    expect(await read(sessionToken('ASF-1', 60_000, 'b'.repeat(48)))).toEqual({ ok: false, refusal: 'bad-signature' });
  });

  it("another item's token, rewritten to name this item", async () => {
    source.briefs.set('ASF-2', { ...sessionInput, key: 'ASF-2' });
    const other = sessionToken('ASF-2');
    expect((await read(other)).ok).toBe(true);
    expect(await read(other.replace('asfs.ASF-2.', 'asfs.ASF-1.'))).toEqual({ ok: false, refusal: 'bad-signature' });
  });

  it('a session token with its expiry pushed out', async () => {
    const t = sessionToken('ASF-1');
    const [p, key, exp, mac] = t.split('.');
    expect(await read([p, key, String(Number(exp) + 3600), mac].join('.'))).toEqual({
      ok: false,
      refusal: 'bad-signature',
    });
  });

  it('an expired session token', async () => {
    const t = sessionToken('ASF-1', 60_000);
    now = new Date(T0.getTime() + 61_000);
    try {
      expect(await read(t)).toEqual({ ok: false, refusal: 'expired' });
    } finally {
      now = T0;
    }
  });

  it('a session token valid for more than 8 hours (review m6)', async () => {
    const exp = Math.floor(now.getTime() / 1000) + 9 * 3600;
    const mac = createHmac('sha256', API_TOKEN).update(`asf-session-v1\nASF-1\n${exp}`, 'utf8').digest('base64url');
    expect(await read(`asfs.ASF-1.${exp}.${mac}`)).toEqual({ ok: false, refusal: 'too-long' });
  });

  it('a session token for an item with no accepted brief', async () => {
    expect(await read(sessionToken('ASF-9'))).toEqual({ ok: false, refusal: 'no-brief' });
  });

  it("the source answering with another item's brief is never served", async () => {
    source.briefs.set('ASF-3', { ...sessionInput, key: 'ASF-1' });
    expect(await read(sessionToken('ASF-3'))).toEqual({ ok: false, refusal: 'unavailable' });
  });

  it('a run token never serves a session input', async () => {
    expect(await read(source.addStep(sessionInput))).toEqual({ ok: false, refusal: 'unavailable' });
  });

  it('a source failure says unavailable and leaks nothing', async () => {
    const token = source.addStep(buildInput);
    source.throwNext = true;
    const client = new Client({ name: 't', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(door.url), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    const r = await client.callTool({ name: GET_STEP_INPUT_TOOL, arguments: {} });
    await client.close();
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/postgres|secret/);
  });

  it('a token passed as a tool argument is not accepted', async () => {
    const token = source.addStep(buildInput);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(door.url)));
    const r = await client.callTool({ name: GET_STEP_INPUT_TOOL, arguments: { token } });
    await client.close();
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain('Add a dark mode toggle');
  });
});

describe('HTTP guard', () => {
  const initBody = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } },
  });

  function raw(i: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) {
    const u = new URL(door.url);
    return new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          host: u.hostname,
          port: u.port,
          method: i.method ?? 'POST',
          path: i.path ?? u.pathname,
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...i.headers,
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', (e: NodeJS.ErrnoException) =>
        e.code === 'EPIPE' || e.code === 'ECONNRESET' ? resolve(413) : reject(e),
      );
      req.end(i.body ?? initBody);
    });
  }

  it('answers a well-formed loopback request', async () => {
    expect(await raw({})).toBe(200);
  });

  it('refuses a non-loopback Host header (DNS rebinding)', async () => {
    expect(await raw({ headers: { host: 'evil.example:7462' } })).toBe(403);
  });

  it('refuses a non-loopback Origin', async () => {
    expect(await raw({ headers: { origin: 'https://evil.example' } })).toBe(403);
    expect(await raw({ headers: { origin: 'http://localhost:3000' } })).toBe(200);
  });

  it('refuses other paths and methods', async () => {
    expect(await raw({ path: '/v1/status' })).toBe(404);
    expect(await raw({ method: 'GET', body: '' })).toBe(405);
    expect(await raw({ method: 'DELETE', body: '' })).toBe(405);
  });

  it('refuses a non-JSON body and an oversized body', async () => {
    expect(await raw({ headers: { 'content-type': 'text/plain' } })).toBe(415);
    expect(await raw({ body: '{' })).toBe(400);
    expect(await raw({ body: JSON.stringify({ pad: 'x'.repeat(70 * 1024) }) })).toBe(413);
  });
});
