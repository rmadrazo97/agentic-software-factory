// The door with run tokens (v0.1 §10, unchanged in v0.3) and its HTTP guard (v0.3 §3.6:
// loopback `Host`, no `Origin`). OAuth, the action tools and the accept hand-over are in
// `oauth.test.ts`.
import { request as httpRequest } from 'node:http';
import {
  type BuildInput,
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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callDoorTool, listDoorTools, readStepInput } from './client.js';
import { startMcpDoor } from './server.js';
import { StubInvoker } from './testing/fakes.js';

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

/** A scriptable source: steps by token hash with a running flag. */
class FakeSource implements StepInputSource {
  readonly steps = new Map<string, { input: unknown; running: boolean }>();
  readonly seenHashes: string[] = [];
  readonly sessionCalls: string[] = [];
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

  async forSession(key: string): Promise<SessionInput | null> {
    // v0.3: the door never asks for a session input (session tokens are retired).
    this.sessionCalls.push(key);
    return sessionInput;
  }
}

let door: McpDoor;
const source = new FakeSource();
const invoker = new StubInvoker();
const sessionUrl = () => door.url.replace(/\/mcp$/, '/session');

beforeAll(async () => {
  // An invoker is wired but OAuth is off: no bearer reaches it (only run tokens are served).
  door = await startMcpDoor({
    host: '127.0.0.1',
    port: 0,
    apiToken: API_TOKEN,
    source,
    now: () => T0,
    invoke: invoker,
  });
});
afterAll(async () => {
  await door.close();
  expect(invoker.calls).toEqual([]);
  expect(source.sessionCalls).toEqual([]);
});

const read = (token: string | null) => readStepInput({ url: door.url, token });

describe('binding', () => {
  it('listens on 127.0.0.1 only', () => {
    expect(new URL(door.url).hostname).toBe('127.0.0.1');
    expect(new URL(door.url).pathname).toBe('/mcp');
  });

  it.each(['0.0.0.0', '::', 'localhost', '192.168.1.10', ''])('refuses to bind %j', async (host) => {
    await expect(startMcpDoor({ host, port: 0, apiToken: API_TOKEN, source, now: () => T0 })).rejects.toThrow(
      /127\.0\.0\.1 only/,
    );
  });
});

describe('a run token reads its step input (unchanged from v0.1)', () => {
  it('lists exactly one tool, get_step_input, read-only', async () => {
    const tools = await listDoorTools({ url: door.url, token: source.addStep(buildInput) });
    expect(tools.map((t) => t.name)).toEqual([GET_STEP_INPUT_TOOL]);
    expect(tools[0]?.readOnlyHint).toBe(true);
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

  it('a verify diff near the cap arrives whole', async () => {
    const big = { ...verifyInput, diff: `+${'x'.repeat(200 * 1024 - 2)}\n` };
    expect(await read(source.addStep(big))).toEqual({ ok: true, input: big });
  });

  it('a run token calls no action tool and no accept hand-over', async () => {
    const token = source.addStep(buildInput);
    for (const [name, args] of [
      ['accept', { key: 'ASF-1' }],
      ['request', { app: 'web', text: 'x' }],
      ['status', {}],
      ['answer', { key: 'ASF-1', answers: [{ n: 1, recommended: true }] }],
    ] as const) {
      expect(await callDoorTool({ url: door.url, token, name, args }), name).toEqual({
        ok: false,
        refusal: 'unknown-tool',
      });
    }
  });

  it('a run token with a key reads nothing (a run token reaches only its own step)', async () => {
    const token = source.addStep(buildInput);
    expect(await readStepInput({ url: door.url, token, key: 'ASF-2' })).toEqual({ ok: false, refusal: 'malformed' });
  });

  it('a run token is refused on /session', async () => {
    const token = source.addStep(buildInput);
    expect(await readStepInput({ url: sessionUrl(), token })).toEqual({ ok: false, refusal: 'malformed' });
  });
});

describe('refusals', () => {
  it('no token', async () => {
    expect(await read(null)).toEqual({ ok: false, refusal: 'no-token' });
  });

  it.each(['nonsense', 'asfr_short', `asfr_${'A'.repeat(44)}`, `ghp_${'a'.repeat(36)}`, API_TOKEN, 'x'.repeat(5000)])(
    'malformed token %# (OAuth off: only run tokens are served)',
    async (token) => {
      expect(await read(token)).toEqual({ ok: false, refusal: 'malformed' });
    },
  );

  it.each(['asfs.ASF-1.1.x', `asfs.ASF-1.1893456000.${'A'.repeat(43)}`])(
    'a v0.2 session token is retired %#',
    async (token) => {
      expect(await read(token)).toEqual({ ok: false, refusal: 'session-token-retired' });
    },
  );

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

  it('a run token never serves a session input', async () => {
    expect(await read(source.addStep(sessionInput))).toEqual({ ok: false, refusal: 'unavailable' });
  });

  it('a source failure says unavailable and leaks nothing', async () => {
    const token = source.addStep(buildInput);
    source.throwNext = true;
    const r = await callDoorTool({ url: door.url, token, name: GET_STEP_INPUT_TOOL });
    expect(r).toEqual({ ok: false, refusal: 'unavailable' });
    expect(JSON.stringify(r)).not.toMatch(/postgres|secret/);
  });

  it('a token passed as a tool argument is not accepted', async () => {
    const token = source.addStep(buildInput);
    const r = await callDoorTool({ url: door.url, token: null, name: GET_STEP_INPUT_TOOL, args: { token } });
    expect(r).toEqual({ ok: false, refusal: 'no-token' });
    const other = source.addStep(verifyInput);
    const r2 = await callDoorTool({ url: door.url, token: other, name: GET_STEP_INPUT_TOOL, args: { token } });
    expect(r2).toEqual({ ok: false, refusal: 'malformed' });
    expect(JSON.stringify(r2)).not.toContain('Add a dark mode toggle');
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
    return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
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
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8'),
              headers: res.headers,
            }),
          );
        },
      );
      req.on('error', (e: NodeJS.ErrnoException) =>
        e.code === 'EPIPE' || e.code === 'ECONNRESET' ? resolve({ status: 413, body: '', headers: {} }) : reject(e),
      );
      req.end(i.body ?? initBody);
    });
  }
  const auth = () => ({ authorization: `Bearer ${source.addStep(buildInput)}` });

  it('answers a well-formed loopback request', async () => {
    expect((await raw({ headers: auth() })).status).toBe(200);
  });

  it('answers 401 with a Bearer challenge and no metadata link when OAuth is off', async () => {
    const r = await raw({});
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toBe('Bearer');
    expect(r.body).toContain('refused: no-token');
  });

  it('refuses a non-loopback Host header (DNS rebinding) as bad-origin, before the token', async () => {
    for (const host of ['evil.example:7462', '127.0.0.1.evil.example', '10.0.0.1']) {
      const r = await raw({ headers: { ...auth(), host } });
      expect(r.status, host).toBe(403);
      expect(r.body).toContain('refused: bad-origin');
    }
  });

  it('refuses any Origin header, loopback ones too', async () => {
    for (const origin of ['https://evil.example', 'http://localhost:3000', 'http://127.0.0.1:7462', 'null']) {
      const r = await raw({ headers: { ...auth(), origin } });
      expect(r.status, origin).toBe(403);
      expect(r.body).toContain('refused: bad-origin');
    }
  });

  it('refuses other paths and methods', async () => {
    expect((await raw({ path: '/v1/status', headers: auth() })).status).toBe(404);
    expect((await raw({ method: 'GET', body: '', headers: auth() })).status).toBe(405);
    expect((await raw({ method: 'DELETE', body: '', headers: auth() })).status).toBe(405);
  });

  it('serves no protected-resource metadata while OAuth is off', async () => {
    expect((await raw({ method: 'GET', path: '/.well-known/oauth-protected-resource', body: '' })).status).toBe(404);
  });

  it('refuses a non-JSON body and an oversized body', async () => {
    expect((await raw({ headers: { ...auth(), 'content-type': 'text/plain' } })).status).toBe(415);
    expect((await raw({ body: '{', headers: auth() })).status).toBe(400);
    expect((await raw({ body: JSON.stringify({ pad: 'x'.repeat(70 * 1024) }), headers: auth() })).status).toBe(413);
  });
});
