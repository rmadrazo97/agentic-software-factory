// v0.3 §3.6 and §3.8 (invariants 13 extended, 27, 28): the owner's agent signs in at the
// authorization server the door's metadata names (the seams FakeIdp), and calls one tool per
// catalogue action through a stub invoker. The `accept` tool hands over and never reaches
// `accept`; every token fault calls nothing; `/session` lists no mutating tool.
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import {
  ACCEPT_HANDOVER_TOOL,
  ACTIONS,
  AcceptHandoverInputSchema,
  AcceptHandoverSchema,
  type ActionName,
  type ActionOutput,
  ApiError,
  type BriefView,
  type CLI_ONLY_ACTIONS,
  generateRunToken,
  hashRunToken,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  MCP_USER_CACHE_MS,
  type McpDoor,
  type McpDoorOptions,
  type SessionInput,
  type StepInput,
  type StepInputSource,
} from '@asf/api';
import { OAuthProtectedResourceMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MCP_VERIFY_PER_MINUTE, OwnerSessions } from './authorize.js';
import { callDoorTool, listDoorTools, readStepInput, signInToDoor } from './client.js';
import { startMcpDoor } from './server.js';
import { type FakeIdpLike, FakeUsers, StubInvoker, startFakeIdp } from './testing/fakes.js';
import { toolInputJsonSchema } from './tools.js';

const CLIENT_ID = 'Iv1.fakeappclient';
const REDIRECT = 'http://127.0.0.1:53682/callback';
const OWNER = { login: 'owner', id: 4242 };
const MALLORY = { login: 'mallory', id: 666 };
const T0 = new Date('2026-12-01T09:00:00Z');
const UUID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const SHA256 = 'a'.repeat(64);

let now = T0;
const clock = () => now;
const users = new FakeUsers(clock);
let idp: FakeIdpLike;
let door: McpDoor;
let invoker = new StubInvoker();
const stepTokens = new Map<string, StepInput>();
const source: StepInputSource = {
  forRunToken: async (h) => (stepTokens.get(h) as Exclude<StepInput, SessionInput> | undefined) ?? null,
  forSession: async () => {
    throw new Error('session tokens are retired');
  },
};
const sessionUrl = () => door.url.replace(/\/mcp$/, '/session');

const draft: BriefView = {
  route: 'spec',
  title: 'Add a dark mode toggle, contact ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  intent: 'Users want a dark theme. The whole brief stays in the CLI.',
  acceptance: ['Toggle persists', 'Default follows the OS'],
  questions: ['Which pages?'],
  version: 2,
  status: 'draft',
  sha256: SHA256,
  acceptable: true,
  expiresAt: '2026-12-08T09:00:00.000Z',
};

/** A `status { key }` answer with `brief`. */
function itemStatus(key: string, brief: BriefView | null) {
  return {
    kind: 'item' as const,
    item: {
      key,
      app: 'web',
      state: 'triaged' as const,
      reason: null,
      title: brief?.title ?? null,
      runState: null,
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: T0.toISOString(),
      route: brief?.route ?? null,
      createdAt: T0.toISOString(),
    },
    brief,
    run: null,
    step: null,
    events: [],
    lastLogId: 0,
  };
}

/** One valid input and a stub answer per action tool (every action but the CLI-only ones). */
type CliOnlyAction = (typeof CLI_ONLY_ACTIONS)[number];
const CASES: { [N in Exclude<ActionName, CliOnlyAction>]: { input: Record<string, unknown>; output: unknown } } = {
  request: { input: { app: 'web', text: 'Add dark mode' }, output: { key: 'ASF-1', state: 'created' } },
  needsYou: {
    input: {},
    output: {
      rows: [
        {
          kind: 'question',
          id: `question:${UUID}:3`,
          key: 'ASF-9',
          app: 'web',
          runId: UUID,
          count: 3,
          expiresAt: T0.toISOString(),
        },
      ],
      briefsTotal: 0,
      openSessionPrs: 0,
    },
  },
  status: { input: { key: 'ASF-1' }, output: itemStatus('ASF-1', draft) },
  kill: { input: { all: true }, output: { cancelled: [], paused: true, killedLiveStep: false } },
  pause: { input: {}, output: { paused: true } },
  resume: { input: {}, output: { paused: false } },
  retry: { input: { key: 'ASF-1' }, output: { key: 'ASF-1', runId: UUID, state: 'queued' } },
  // Inbox reads.
  whoami: {
    input: {},
    output: { login: 'octo', level: 'ship', owner: true, canDecide: false, canAct: true, decisionDoors: ['cli'] },
  },
  history: {
    input: { limit: 10 },
    output: {
      items: [
        {
          key: 'ASF-2',
          app: 'web',
          title: 'Dark mode',
          state: 'merged',
          reason: null,
          actor: 'service',
          at: T0.toISOString(),
          prUrl: null,
        },
      ],
      next: null,
    },
  },
  // v0.5 §3.3 (V5-0).
  close: { input: { key: 'ASF-3', reason: 'later' }, output: { key: 'ASF-3', state: 'cancelled', reason: 'later' } },
  // v0.8 3.6 (V8-0).
  replay: {
    input: { runner: 'next' },
    output: {
      phase: 'planned',
      setId: 'a'.repeat(64),
      runner: 'next',
      incumbent: 'default',
      fixedAt: '2026-12-01T00:00:00Z',
      items: 3,
      runs: 18,
      graded: 0,
      worstCaseUsd: 36,
      advisory: true,
      tooFewItems: true,
      excluded: [{ reason: 'private', count: 1 }],
      waiting: 'live-work',
      ended: null,
      table: null,
    },
  },
  config: { input: { refresh: true }, output: { apps: [] } },
  getStepInput: {
    input: { key: 'ASF-1' },
    output: { kind: 'session', key: 'ASF-1', app: 'web', brief: { title: 't', intent: 'i', acceptance: ['a'] } },
  },
  answer: {
    input: {
      key: 'ASF-9',
      answers: [
        { n: 1, text: 'All pages' },
        { n: 2, recommended: true },
      ],
    },
    output: { key: 'ASF-9', runId: UUID, state: 'queued' },
  },
  onboard: {
    input: { repo: 'https://github.com/owner/shop', name: 'shop' },
    output: { key: 'ASF-10', state: 'triaged' },
  },
  // v0.4 §3.2 (V4-0): the digest tool comes from the catalogue like every other.
  digest: {
    input: { week: '2026-W49' },
    output: {
      window: {
        week: '2026-W49',
        start: '2026-11-30T00:00:00.000Z',
        end: '2026-12-07T00:00:00.000Z',
        weeks: 4,
        countsOnly: true,
        early: true,
      },
      heartbeat: [],
      needsYou: [],
      needsYouMore: 0,
      limitFailures: [],
      refusals: [],
      unverified: 0,
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
    },
  },
};

/** The tool name of an action that has one (the catalogue types `mcpTool` as nullable). */
const toolOf = (n: ActionName): string => ACTIONS[n].mcpTool ?? '';
const caseOf = (n: ActionName) => CASES[n as Exclude<ActionName, CliOnlyAction>];

function stubAll(inv: StubInvoker): void {
  for (const [n, c] of Object.entries(CASES)) {
    (inv.answers as Record<string, () => unknown>)[n] = () => structuredClone(c.output);
  }
}

async function start(o: Partial<McpDoorOptions> = {}): Promise<McpDoor> {
  return startMcpDoor({
    host: '127.0.0.1',
    port: 0,
    apiToken: 'a'.repeat(48),
    source,
    now: clock,
    verifyUser: users.verifyUser,
    ownerId: OWNER.id,
    invoke: invoker,
    oauth: { issuer: idp.issuer, resource: 'http://127.0.0.1/mcp', clientId: CLIENT_ID },
    ...o,
  });
}

/** The person's browser at the fake IdP: signed in at once, redirected with the code. */
async function browse(u: URL): Promise<string> {
  const r = await fetch(u, { redirect: 'manual' });
  return new URL(r.headers.get('location') ?? '').searchParams.get('code') ?? '';
}

const signIn = (url = door.url) => signInToDoor({ url, clientId: CLIENT_ID, redirectUrl: REDIRECT, browse });

let ownerToken = '';

beforeAll(async () => {
  idp = await startFakeIdp({ clientId: CLIENT_ID, user: OWNER, users, now: clock });
  door = await start();
  ownerToken = await signIn();
});
afterAll(async () => {
  await door.close();
  await idp.close();
});
beforeEach(() => {
  now = T0;
  invoker = new StubInvoker();
  stubAll(invoker);
});

/** Restarts the shared door with the current invoker (the door holds the invoker it was given). */
async function withDoor<T>(f: (d: McpDoor) => Promise<T>, o: Partial<McpDoorOptions> = {}): Promise<T> {
  const d = await start(o);
  try {
    return await f(d);
  } finally {
    await d.close();
  }
}

describe('sign-in: the door is a resource server only', () => {
  it('serves RFC 9728 metadata per endpoint, naming the configured authorization server', async () => {
    const base = new URL(door.url).origin;
    for (const [path, resource] of [
      ['/.well-known/oauth-protected-resource', `${base}/mcp`],
      ['/.well-known/oauth-protected-resource/mcp', `${base}/mcp`],
      ['/.well-known/oauth-protected-resource/session', `${base}/session`],
    ] as const) {
      const r = await fetch(`${base}${path}`);
      expect(r.status, path).toBe(200);
      const m = OAuthProtectedResourceMetadataSchema.parse(await r.json());
      expect(m.resource).toBe(resource);
      expect(m.authorization_servers).toEqual([idp.issuer]);
    }
    // No authorization server of ours: nothing to authorize at, register with or get a token from.
    for (const path of ['/.well-known/oauth-authorization-server', '/authorize', '/token', '/register']) {
      expect((await fetch(`${base}${path}`)).status, path).toBe(404);
    }
  });

  it('a request with no token gets 401 naming the metadata, and reaches nothing', async () => {
    const r = await fetch(door.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: '{}',
    });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${new URL(door.url).origin}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  it("signs in once with the SDK's OAuth client (PKCE, pre-registered client ID) on /mcp and /session", async () => {
    expect(ownerToken).toMatch(/^gho_/);
    const t = await signIn(sessionUrl());
    expect(t).toMatch(/^gho_/);
    expect(t).not.toBe(ownerToken);
  });

  it('then every action is a tool: request and answer go through the invoker as the mcp door', async () => {
    await withDoor(async (d) => {
      const req = await callDoorTool({ url: d.url, token: ownerToken, name: 'request', args: CASES.request.input });
      expect(req).toEqual({ ok: true, value: CASES.request.output });
      const ans = await callDoorTool({ url: d.url, token: ownerToken, name: 'answer', args: CASES.answer.input });
      expect(ans).toEqual({ ok: true, value: CASES.answer.output });
      expect(invoker.calls).toEqual([
        { name: 'request', input: CASES.request.input, door: 'mcp' },
        { name: 'answer', input: CASES.answer.input, door: 'mcp' },
      ]);
    });
  });
});

describe('invariant 28: one tool per catalogue action, from its Zod definition', () => {
  it('/mcp lists every action tool and the accept hand-over; each schema equals the catalogue’s', async () => {
    const tools = await listDoorTools({ url: door.url, token: ownerToken });
    const expected = [...MCP_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool), ACCEPT_HANDOVER_TOOL];
    expect(tools.map((t) => t.name).sort()).toEqual([...expected].sort());
    for (const n of MCP_ACTION_NAMES) {
      const t = tools.find((x) => x.name === ACTIONS[n].mcpTool);
      const { $schema: _s, ...catalogue } = z.toJSONSchema(ACTIONS[n].input, { io: 'input' }) as Record<
        string,
        unknown
      >;
      expect(t?.inputSchema, n).toEqual({ ...catalogue, type: 'object' });
      expect(t?.inputSchema, n).toEqual(toolInputJsonSchema(ACTIONS[n].input));
      expect(t?.readOnlyHint, n).toBe(!ACTIONS[n].mutates);
    }
    const accept = tools.find((t) => t.name === ACCEPT_HANDOVER_TOOL);
    expect(accept?.inputSchema).toEqual(toolInputJsonSchema(AcceptHandoverInputSchema));
    expect(accept?.inputSchema).toMatchObject({ type: 'object', required: ['key'], additionalProperties: false });
    expect(Object.keys((accept?.inputSchema.properties ?? {}) as object)).toEqual(['key']);
    expect(accept?.readOnlyHint).toBe(true);
  });

  it('each action tool calls its action once, with the parsed input and door mcp; the output is masked', async () => {
    invoker.answers.request = () => ({ key: 'ASF-1', state: 'created' });
    invoker.answers.config = () => ({ note: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' }) as never;
    await withDoor(async (d) => {
      for (const n of MCP_ACTION_NAMES) {
        const r = await callDoorTool({ url: d.url, token: ownerToken, name: toolOf(n), args: caseOf(n).input });
        expect(r.ok, n).toBe(true);
        expect(invoker.calls.at(-1), n).toEqual({ name: n, input: caseOf(n).input, door: 'mcp' });
      }
      expect(invoker.names()).toEqual(MCP_ACTION_NAMES);
      const masked = await callDoorTool({ url: d.url, token: ownerToken, name: 'config', args: {} });
      expect(JSON.stringify(masked)).not.toContain('ghp_');
      expect(masked).toEqual({ ok: true, value: { note: 'token [github-token]' } });
    });
  });

  it('status passes the sentence, who acts next and the percentage on as they are (V1 plan, item 8)', async () => {
    const one = itemStatus('ASF-1', null);
    // A sentence about a secret: the mask leaves it alone.
    const text = "This didn't work: a secret was found in the change, so it was not sent to GitHub";
    const fields = {
      plain: { text, who: 'owner' },
      progress: { percent: 33, step: 'build', back: 'Back to Build: the tests failed' },
    } as const;
    const { route: _route, createdAt: _createdAt, ...row } = one.item;
    const ok = { status: 'ok' } as const;
    const list: ActionOutput<'status'> = {
      kind: 'factory',
      health: {
        postgres: ok,
        vm: ok,
        harnessPin: { ...ok, pinned: '2.1.0', found: '2.1.0' },
        config: { ...ok, appliedCommit: null, lastFailedCommit: null },
        ciCheck: [],
        extraUsageOffConfirmedAt: null,
      },
      paused: false,
      pauseReason: null,
      dailyRuns: { used: 0, cap: 10 },
      liveStep: null,
      items: [{ ...row, ...fields }],
    };
    const answers: [Record<string, string>, ActionOutput<'status'>][] = [
      [{ key: 'ASF-1' }, { ...one, item: { ...one.item, ...fields } }],
      [{}, list],
    ];
    await withDoor(async (d) => {
      for (const [args, answer] of answers) {
        invoker.answers.status = () => ACTIONS.status.output.parse(answer);
        const r = await callDoorTool({ url: d.url, token: ownerToken, name: 'status', args });
        expect(r).toEqual({ ok: true, value: answer });
      }
    });
  });

  it('an input the catalogue refuses calls nothing', async () => {
    await withDoor(async (d) => {
      for (const [name, args] of [
        ['request', { app: 'web' }],
        ['request', { app: 'web', text: 'x', extra: 1 }],
        ['answer', { key: 'ASF-9', answers: [{ n: 1, text: 'a', recommended: true }] }],
        ['answer', { key: 'ASF-9', answers: [{ n: 6, text: 'a' }] }],
        ['onboard', { repo: 'https://github.com/owner/shop.git', name: 'shop' }],
        ['onboard', { repo: 'https://evil.example/owner/shop', name: 'shop' }],
        ['kill', { key: 'ASF-1', all: true }],
        ['get_step_input', {}],
      ] as const) {
        const r = await callDoorTool({ url: d.url, token: ownerToken, name, args });
        expect(r, `${name} ${JSON.stringify(args)}`).toMatchObject({
          ok: false,
          error: { error: { code: 'invalid-input' } },
        });
      }
      expect(invoker.calls).toEqual([]);
    });
  });

  it("an action's refusal comes back as its ApiError body; any other failure as unavailable, with no detail", async () => {
    invoker.answers.answer = () => {
      throw new ApiError('forbidden', 'only the requester answers', 'not-requester');
    };
    invoker.answers.status = () => {
      throw new Error('db down: postgres://secret@host');
    };
    await withDoor(async (d) => {
      expect(await callDoorTool({ url: d.url, token: ownerToken, name: 'answer', args: CASES.answer.input })).toEqual({
        ok: false,
        error: { error: { code: 'forbidden', rule: 'not-requester', message: 'only the requester answers' } },
      });
      const down = await callDoorTool({ url: d.url, token: ownerToken, name: 'status', args: {} });
      expect(down).toEqual({ ok: false, refusal: 'unavailable' });
      expect(JSON.stringify(down)).not.toMatch(/postgres|secret/);
    });
  });

  it('get_step_input with an owner session takes a key and answers that item’s accepted brief', async () => {
    await withDoor(async (d) => {
      const r = await readStepInput({ url: d.url, token: ownerToken, key: 'ASF-1' });
      expect(r).toEqual({ ok: true, input: CASES.getStepInput.output });
      expect(invoker.calls).toEqual([{ name: 'getStepInput', input: { key: 'ASF-1' }, door: 'mcp' }]);
    });
  });

  it('without an invoker the owner sees no action tool', async () => {
    await withDoor(
      async (d) => {
        expect(await listDoorTools({ url: d.url, token: ownerToken })).toEqual([]);
      },
      { invoke: undefined },
    );
  });
});

describe('§3.8, invariant 13 extended: accept hands over and calls nothing', () => {
  it('the accept tool with a valid owner bearer returns the hand-over; accept never reaches the invoker', async () => {
    invoker.answers.status = () => itemStatus('ASF-9', draft);
    await withDoor(async (d) => {
      const r = await callDoorTool({ url: d.url, token: ownerToken, name: 'accept', args: { key: 'ASF-9' } });
      expect(r.ok).toBe(true);
      const h = AcceptHandoverSchema.parse((r as { value: unknown }).value);
      expect(h).toEqual({
        key: 'ASF-9',
        title: 'Add a dark mode toggle, contact [github-token]',
        route: 'spec',
        criteria: 2,
        questions: 1,
        command: 'factory accept ASF-9',
      });
      // Only the read-only status was asked; nothing that accepts, starts or changes a brief.
      expect(invoker.calls).toEqual([{ name: 'status', input: { key: 'ASF-9' }, door: 'mcp' }]);
      expect(JSON.stringify(r)).not.toContain(draft.intent);
    });
  });

  it('v1.x ACC: with the accept page bound the hand-over carries its link (origin and key only)', async () => {
    invoker.answers.status = () => itemStatus('ASF-9', draft);
    await withDoor(
      async (d) => {
        const r = await callDoorTool({ url: d.url, token: ownerToken, name: 'accept', args: { key: 'ASF-9' } });
        const h = AcceptHandoverSchema.parse((r as { value: unknown }).value);
        expect(h.url).toBe('http://127.0.0.1:7463/accept/ASF-9');
        expect(h.command).toBe('factory accept ASF-9');
        expect(invoker.calls).toEqual([{ name: 'status', input: { key: 'ASF-9' }, door: 'mcp' }]);
      },
      { acceptLink: (key) => `http://127.0.0.1:7463/accept/${key}` },
    );
  });

  it('the hand-over takes {key} only: no version, hash, typed key or user token', async () => {
    await withDoor(async (d) => {
      for (const args of [
        { key: 'ASF-9', confirmKey: 'ASF-9', version: 2, sha256: SHA256, userToken: ownerToken },
        { key: 'ASF-9', userToken: ownerToken },
        {},
      ]) {
        const r = await callDoorTool({ url: d.url, token: ownerToken, name: 'accept', args });
        expect(r).toMatchObject({ ok: false, error: { error: { code: 'invalid-input' } } });
      }
      expect(invoker.calls).toEqual([]);
    });
  });

  it('no draft to accept: not-found or conflict, still nothing called but status', async () => {
    await withDoor(async (d) => {
      invoker.answers.status = () => itemStatus('ASF-9', null);
      expect(
        await callDoorTool({ url: d.url, token: ownerToken, name: 'accept', args: { key: 'ASF-9' } }),
      ).toMatchObject({ ok: false, error: { error: { code: 'not-found', rule: 'no-brief' } } });
      invoker.answers.status = () => itemStatus('ASF-9', { ...draft, status: 'accepted' });
      expect(
        await callDoorTool({ url: d.url, token: ownerToken, name: 'accept', args: { key: 'ASF-9' } }),
      ).toMatchObject({ ok: false, error: { error: { code: 'conflict', rule: 'not-draft' } } });
      expect(invoker.names()).toEqual(['status', 'status']);
    });
  });

  it('the invoker refuses accept from the mcp door (the door check runs first)', async () => {
    await expect(
      invoker.call(
        'accept',
        { key: 'ASF-9', confirmKey: 'ASF-9', version: 1, sha256: SHA256, userToken: 'x' },
        { door: 'mcp' },
      ),
    ).rejects.toMatchObject({ code: 'forbidden', rule: 'door' });
  });

  it('accept with a run token changes nothing: no such tool for a step', async () => {
    const run = generateRunToken();
    stepTokens.set(hashRunToken(run), { kind: 'build', key: 'ASF-9', app: 'web', brief: draft });
    await withDoor(async (d) => {
      expect(await callDoorTool({ url: d.url, token: run, name: 'accept', args: { key: 'ASF-9' } })).toEqual({
        ok: false,
        refusal: 'unknown-tool',
      });
      expect(invoker.calls).toEqual([]);
    });
  });
});

/** A raw POST (fetch drops a `Host` header; node:http sends it as given). */
function rawPost(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'pause', arguments: {} },
  });
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'POST', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('invariant 27: one refusal per token fault, each calling nothing', () => {
  async function refusedEverywhere(token: string | null, code: string, headers?: Record<string, string>) {
    await withDoor(async (d) => {
      for (const url of [d.url, d.url.replace(/\/mcp$/, '/session')]) {
        if (headers) {
          const r = await rawPost(url, {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...headers,
          });
          expect(r.status, url).toBe(403);
          expect(r.body, url).toContain(`refused: ${code}`);
          continue;
        }
        for (const name of ['pause', 'status', 'accept']) {
          const r = await callDoorTool({ url, token, name, args: name === 'accept' ? { key: 'ASF-9' } : {} });
          expect(r, `${url} ${name}`).toEqual({ ok: false, refusal: code });
        }
      }
      expect(invoker.calls).toEqual([]);
    });
  }

  it('no token', async () => {
    await refusedEverywhere(null, 'no-token');
  });

  it("another user's valid forge session", async () => {
    idp.setUser(MALLORY);
    const mallory = await signIn();
    idp.setUser(OWNER);
    await expect(users.verifyUser(mallory)).resolves.toEqual(MALLORY);
    await refusedEverywhere(mallory, 'not-owner');
  });

  it('an expired token, and one the forge never issued', async () => {
    const t = await signIn();
    users.expire(t);
    await refusedEverywhere(t, 'expired');
    await refusedEverywhere(`gho_${'x'.repeat(36)}`, 'expired');
  });

  it('a v0.2 `asfs.` session token', async () => {
    await refusedEverywhere(`asfs.ASF-1.1893456000.${'A'.repeat(43)}`, 'session-token-retired');
  });

  it('an Origin header, even with the owner bearer', async () => {
    await refusedEverywhere(ownerToken, 'bad-origin', { origin: 'http://127.0.0.1:1234' });
  });

  it('a non-loopback Host, even with the owner bearer', async () => {
    await refusedEverywhere(ownerToken, 'bad-origin', { host: 'attacker.example' });
  });

  it('a malformed bearer', async () => {
    await refusedEverywhere('x'.repeat(600), 'malformed');
  });

  it('the forge unreadable: unavailable, nothing cached', async () => {
    const t = await signIn();
    users.down = true;
    try {
      await refusedEverywhere(t, 'unavailable');
    } finally {
      users.down = false;
    }
  });

  it('an expired or invalid token is challenged to sign in again (RFC 6750 invalid_token)', async () => {
    const r = await fetch(door.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer gho_${'y'.repeat(36)}`,
      },
      body: '{}',
    });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toMatch(/^Bearer error="invalid_token", resource_metadata="/);
  });

  it('OAuth half configured (no owner ID, no metadata or no verifier) refuses every OAuth bearer', async () => {
    for (const o of [{ ownerId: undefined }, { oauth: undefined }, { verifyUser: undefined }]) {
      await withDoor(async (d) => {
        expect(await callDoorTool({ url: d.url, token: ownerToken, name: 'status', args: {} })).toEqual({
          ok: false,
          refusal: 'malformed',
        });
      }, o);
    }
    expect(invoker.calls).toEqual([]);
  });

  it('the proxy mode is not built (spike S3-2 has not run): the door does not start', async () => {
    await expect(
      start({ oauth: { issuer: idp.issuer, resource: 'http://127.0.0.1/mcp', mode: 'proxy' } }),
    ).rejects.toThrow(/proxy is not built/);
    await expect(start({ oauth: { issuer: 'http://evil.example', resource: 'x' } })).rejects.toThrow(/https/);
  });
});

describe('the 60-second user cache', () => {
  it('asks the forge once per token per 60 s, keyed by its SHA-256, and checks the owner ID on every call', async () => {
    const t = await signIn();
    await withDoor(async (d) => {
      const before = users.calls.length;
      for (let i = 0; i < 3; i += 1) {
        expect((await callDoorTool({ url: d.url, token: t, name: 'pause', args: {} })).ok).toBe(true);
      }
      // connect (initialize, initialized) and the call are each a request; one forge check in all.
      expect(users.calls.length - before).toBe(1);
      now = new Date(T0.getTime() + MCP_USER_CACHE_MS);
      expect((await callDoorTool({ url: d.url, token: t, name: 'pause', args: {} })).ok).toBe(true);
      expect(users.calls.length - before).toBe(2);
      // A token the forge stops accepting is refused once the cached result has aged out.
      users.expire(t);
      now = new Date(T0.getTime() + 2 * MCP_USER_CACHE_MS);
      expect(await callDoorTool({ url: d.url, token: t, name: 'pause', args: {} })).toEqual({
        ok: false,
        refusal: 'expired',
      });
    });
  });

  it('keeps the token only as its SHA-256, never the token itself', async () => {
    const t = await signIn();
    const sessions = new OwnerSessions({ verifyUser: users.verifyUser, ownerId: OWNER.id }, clock);
    expect(await sessions.verify(t)).toEqual({ ok: true, user: OWNER });
    expect(sessions.size).toBe(1);
    expect(sessions.hasKey(createHash('sha256').update(t, 'utf8').digest('hex'))).toBe(true);
    expect(sessions.hasKey(t)).toBe(false);
  });

  it('v0.8 (3.5): while levels are on another verified user is served, and every call carries that user', async () => {
    idp.setUser(MALLORY);
    const other = await signIn();
    idp.setUser(OWNER);
    let levels = true;
    const sessions = new OwnerSessions(
      { verifyUser: users.verifyUser, ownerId: OWNER.id, anyPerson: () => levels },
      clock,
    );
    expect(await sessions.verify(other)).toEqual({ ok: true, user: MALLORY });
    // Read on every call: without levels the door is the owner's again (cached session included).
    levels = false;
    expect(await sessions.verify(other)).toMatchObject({ ok: false, refusal: { code: 'not-owner' } });
    const { invokeCaller } = await import('./calls.js');
    expect(invokeCaller({ kind: 'owner', user: MALLORY }, 'mcp')).toEqual({ door: 'mcp', user: MALLORY });
    expect(invokeCaller({ kind: 'owner', user: MALLORY }, 'session')).toEqual({
      door: 'mcp',
      user: MALLORY,
      sessionUserId: MALLORY.id,
    });
    // Without it (v0.3's door), the owner alone.
    const ownerOnly = new OwnerSessions({ verifyUser: users.verifyUser, ownerId: OWNER.id }, clock);
    expect(await ownerOnly.verify(other)).toMatchObject({ ok: false, refusal: { code: 'not-owner' } });
  });

  it('a cached session of another user stays refused on every call', async () => {
    idp.setUser(MALLORY);
    const mallory = await signIn();
    idp.setUser(OWNER);
    await withDoor(async (d) => {
      const before = users.calls.length;
      for (let i = 0; i < 2; i += 1) {
        expect(await callDoorTool({ url: d.url, token: mallory, name: 'status', args: {} })).toEqual({
          ok: false,
          refusal: 'not-owner',
        });
      }
      expect(users.calls.length - before).toBe(1);
    });
  });
});

describe('m3: bearer checks are bounded (code in a sandbox can reach the door)', () => {
  function counting(
    fail: (token: string) => Error | null = () => Object.assign(new Error('bad'), { code: 'expired' }),
  ) {
    const calls: string[] = [];
    let t = T0.getTime();
    const sessions = new OwnerSessions(
      {
        ownerId: OWNER.id,
        verifyUser: async (token) => {
          calls.push(createHash('sha256').update(token).digest('hex'));
          const e = fail(token);
          if (e) throw e;
          return OWNER;
        },
      },
      () => new Date(t),
    );
    return { sessions, calls, advance: (ms: number) => (t += ms) };
  }

  it('a refused token is refused again for 60 s without asking the forge', async () => {
    const c = counting();
    for (let i = 0; i < 5; i += 1) {
      expect(await c.sessions.verify('ghu_bogus')).toEqual({
        ok: false,
        refusal: { status: 401, code: 'expired', challenge: 'invalid-token' },
      });
    }
    expect(c.calls).toHaveLength(1);
    c.advance(MCP_USER_CACHE_MS);
    await c.sessions.verify('ghu_bogus');
    expect(c.calls).toHaveLength(2);
  });

  it('at most MCP_VERIFY_PER_MINUTE forge checks of new tokens a minute; then unavailable, cached owners still served', async () => {
    let owner = true;
    const c = counting((token) =>
      owner && token === 'ghu_owner' ? null : Object.assign(new Error('x'), { code: 'expired' }),
    );
    expect((await c.sessions.verify('ghu_owner')).ok).toBe(true);
    owner = false;
    for (let i = 1; i < MCP_VERIFY_PER_MINUTE; i += 1) await c.sessions.verify(`ghu_flood_${i}`);
    expect(c.calls).toHaveLength(MCP_VERIFY_PER_MINUTE);
    expect(await c.sessions.verify('ghu_flood_over')).toEqual({
      ok: false,
      refusal: { status: 503, code: 'unavailable', challenge: null },
    });
    expect(c.calls).toHaveLength(MCP_VERIFY_PER_MINUTE);
    // The owner's cached session is not a forge check: still served.
    expect((await c.sessions.verify('ghu_owner')).ok).toBe(true);
    // A minute later the window has room again.
    c.advance(60_000);
    await c.sessions.verify('ghu_flood_over');
    expect(c.calls).toHaveLength(MCP_VERIFY_PER_MINUTE + 1);
  });

  it('a forge outage is not remembered as a refusal', async () => {
    let down = true;
    const c = counting(() => (down ? Object.assign(new Error('x'), { code: 'unavailable' }) : null));
    expect(await c.sessions.verify('ghu_owner')).toMatchObject({ ok: false, refusal: { code: 'unavailable' } });
    down = false;
    expect((await c.sessions.verify('ghu_owner')).ok).toBe(true);
  });
});

describe('/session: the launcher’s session gets read-only tools only', () => {
  it('lists exactly the read-only catalogue tools, and no hand-over', async () => {
    const tools = await listDoorTools({ url: sessionUrl(), token: ownerToken });
    expect(tools.map((t) => t.name).sort()).toEqual(MCP_SESSION_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool).sort());
    for (const t of tools) expect(t.readOnlyHint, t.name).toBe(true);
    for (const n of MCP_ACTION_NAMES.filter((x) => ACTIONS[x].mutates)) {
      expect(tools.map((t) => t.name)).not.toContain(ACTIONS[n].mcpTool);
    }
  });

  it('a mutating tool or the hand-over called on /session is unknown, and calls nothing', async () => {
    await withDoor(async (d) => {
      const url = d.url.replace(/\/mcp$/, '/session');
      for (const n of MCP_ACTION_NAMES.filter((x) => ACTIONS[x].mutates)) {
        const name = toolOf(n);
        expect(await callDoorTool({ url, token: ownerToken, name, args: caseOf(n).input }), name).toEqual({
          ok: false,
          refusal: 'unknown-tool',
        });
      }
      expect(await callDoorTool({ url, token: ownerToken, name: 'accept', args: { key: 'ASF-9' } })).toEqual({
        ok: false,
        refusal: 'unknown-tool',
      });
      expect(invoker.calls).toEqual([]);
      const r = await readStepInput({ url, token: ownerToken, key: 'ASF-1' });
      expect(r.ok).toBe(true);
      expect(invoker.names()).toEqual(['getStepInput']);
    });
  });

  it('a /session call carries the verified owner ID (the takeover marker’s reader); /mcp never does', async () => {
    await withDoor(async (d) => {
      expect(
        (await readStepInput({ url: d.url.replace(/\/mcp$/, '/session'), token: ownerToken, key: 'ASF-1' })).ok,
      ).toBe(true);
      expect((await readStepInput({ url: d.url, token: ownerToken, key: 'ASF-1' })).ok).toBe(true);
      expect(invoker.calls.map((c) => c.sessionUserId)).toEqual([OWNER.id, undefined]);
    });
  });
});

describe('door.auth (request V3-5): the door reports each bearer check, never the token', () => {
  it('ok for the owner; each refusal by its outcome; nothing for a run token', async () => {
    const seen: string[] = [];
    await withDoor(
      async (d) => {
        const session = d.url.replace(/\/mcp$/, '/session');
        const expectOnly = async (f: () => Promise<unknown>, outcome: string) => {
          seen.length = 0;
          await f();
          expect(new Set(seen), outcome).toEqual(new Set([outcome]));
        };
        await expectOnly(() => readStepInput({ url: session, token: ownerToken, key: 'ASF-1' }), 'ok');
        await expectOnly(() => callDoorTool({ url: d.url, token: null, name: 'status', args: {} }), 'no-token');
        await expectOnly(
          () => callDoorTool({ url: d.url, token: `gho_${'x'.repeat(36)}`, name: 'status', args: {} }),
          'bad-token',
        );
        await expectOnly(
          () =>
            callDoorTool({ url: d.url, token: `asfs.ASF-1.1893456000.${'A'.repeat(43)}`, name: 'status', args: {} }),
          'session-token-retired',
        );
        await expectOnly(
          () =>
            rawPost(d.url, {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: `Bearer ${ownerToken}`,
              origin: 'http://127.0.0.1:1234',
            }),
          'bad-origin',
        );
        seen.length = 0;
        await readStepInput({ url: d.url, token: generateRunToken() });
        expect(seen).toEqual([]);
        expect(JSON.stringify(seen)).not.toContain(ownerToken);
      },
      { onAuth: (o) => seen.push(o) },
    );
  });

  it('a throwing hook never changes the answer', async () => {
    await withDoor(
      async (d) => {
        expect((await readStepInput({ url: d.url, token: ownerToken, key: 'ASF-1' })).ok).toBe(true);
      },
      {
        onAuth: () => {
          throw new Error('logger down');
        },
      },
    );
  });
});
