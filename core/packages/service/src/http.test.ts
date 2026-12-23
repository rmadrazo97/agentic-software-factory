// The loopback API: routes from the catalogue, loopback only, bearer token, door identity,
// validated input and output, fixed error text. Driven through the real door client and raw
// requests.
import { request as httpRequest } from 'node:http';
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  ApiError,
  createApiClient,
  createConsoleApiClient,
  DOOR_HEADER,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  StoreConflictError,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from './context.js';
import {
  CLI_PERSON_DECISIONS,
  cliSignInLine,
  createHttpApi,
  type HttpApi,
  HttpSetupError,
  ROLE_GATED_DECISIONS,
} from './http.js';
import { SCHEMA_BEHIND_MESSAGE } from './schema-behind.js';

const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let api: HttpApi;
let url: string;
let calls: { name: string; caller: Caller; input: unknown }[];
let doorRefusals: string[];
let next: Partial<Record<HttpActionName, () => Promise<unknown>>>;

const outputs: { [N in HttpActionName]?: ActionOutput<N> } = {
  request: { key: 'ASF-1', state: 'created' },
  pause: { paused: true },
  resume: { paused: false },
  retry: { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001', state: 'queued' },
  accept: { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001', state: 'queued' },
  needsYou: { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false },
  // GH-115 part 3.
  adjust: { key: 'ASF-1', state: 'created' },
  cancel: { key: 'ASF-1', state: 'cancelled' },
  answer: { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001', state: 'queued' },
};

function registerAll(a: HttpApi): void {
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (input, caller) => {
      calls.push({ name, caller, input });
      const n = next[name];
      if (n) return (await n()) as never;
      return outputs[name] as never;
    };
    a.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
}

beforeEach(async () => {
  calls = [];
  doorRefusals = [];
  next = {};
  api = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    owner: OWNER,
    log: quiet,
    onDoorRefused: async (name, door) => {
      doorRefusals.push(`${door}:${name}`);
    },
  });
  registerAll(api);
  url = await api.listen(0);
});
afterEach(async () => {
  await api.close();
});

const cli = () => createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' } });

async function raw(
  path: string,
  o: { body?: string; token?: string | null; door?: string | null; headers?: Record<string, string> } = {},
): Promise<{
  status: number;
  json: { error?: { code: string; rule?: string; message: string } } & Record<string, unknown>;
  text: string;
}> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...o.headers };
  if (o.token !== null) headers.authorization = `Bearer ${o.token ?? TOKEN}`;
  if (o.door !== null) headers[DOOR_HEADER] = o.door ?? 'cli';
  const res = await fetch(`${url}${path}`, { method: 'POST', headers, body: o.body ?? '{}' });
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text), text };
}

describe('routes', () => {
  it('serves exactly the catalogue HTTP actions on 127.0.0.1', async () => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const address = api.server.server.address();
    expect(typeof address === 'object' && address?.address).toBe('127.0.0.1');
    for (const n of HTTP_ACTION_NAMES) expect(ACTIONS[n].path).toMatch(/^\/v1\//);
    expect((await raw('/v1/get-step-input')).status).toBe(404);
    expect((await raw('/v1/nope')).json.error?.code).toBe('not-found');
  });

  it('calls the handler with the owner as caller, through the CLI door client', async () => {
    const out = await cli().request({ app: 'my-app', text: 'add a flag' });
    expect(out).toEqual({ key: 'ASF-1', state: 'created' });
    expect(calls).toEqual([
      {
        name: 'request',
        input: { app: 'my-app', text: 'add a flag' },
        caller: { door: 'cli', owner: OWNER, actor: 'owner:4242@cli' },
      },
    ]);
  });

  it('marks a Slack call with the slack actor', async () => {
    const slack = createApiClient({
      baseUrl: url,
      apiToken: SLACK_TOKEN,
      door: { kind: 'slack', pin: { workspaceId: 'T0001', userId: 'U0001' } },
    });
    await slack.pause({});
    expect(calls[0]?.caller.actor).toBe('owner:4242@slack');
  });
});

describe('refusals', () => {
  it('v1.x CHT: no served schema takes a chatUser (wave 1 fix: the team inputs are wave 2 wiring)', async () => {
    const body = JSON.stringify({ app: 'my-app', text: 'add a flag', chatUser: 'T0001:U0001' });
    for (const token of [TOKEN, SLACK_TOKEN]) {
      const r = await raw('/v1/request', { body, token });
      expect(r.status).toBe(400);
      expect(r.json.error).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    }
    await expect(
      api.invoker.call('status', { chatUser: 'T0001:U0001' } as never, { door: 'mcp' }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    expect(calls).toEqual([]);
  });

  it('refuses a missing or wrong token before any handler', async () => {
    expect((await raw('/v1/pause', { token: null })).status).toBe(401);
    const bad = await raw('/v1/pause', { token: 'x'.repeat(48) });
    expect(bad.status).toBe(401);
    expect(bad.json.error?.code).toBe('unauthorized');
    expect(calls).toEqual([]);
  });

  it('refuses an action the door does not hold: Slack never reaches accept (v0.3: retry is on every door)', async () => {
    const input: ActionInput<'accept'> = {
      key: 'ASF-1',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      userToken: 'ghu_xxxxxxxxxxxxxxxxxxxx',
    };
    const accept = await raw('/v1/accept', { token: SLACK_TOKEN, door: 'slack', body: JSON.stringify(input) });
    expect(accept.status).toBe(403);
    expect(accept.json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    expect(accept.text).not.toContain('ghu_');
    expect(calls).toEqual([]);
    expect(doorRefusals).toEqual(['slack:accept']);
    // v0.3 (plan-v0.3 §3.7, invariant 28): retry is held by every door, so it reaches its handler.
    const retry = await raw('/v1/retry', { token: SLACK_TOKEN, door: 'slack', body: JSON.stringify({ key: 'ASF-1' }) });
    expect(retry.status).not.toBe(403);
    expect(doorRefusals).toEqual(['slack:accept']);
  });

  it('binds the door to the token, not the header: the Slack token cannot pass for the CLI (review m2)', async () => {
    const input: ActionInput<'accept'> = {
      key: 'ASF-1',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      userToken: 'ghu_xxxxxxxxxxxxxxxxxxxx',
    };
    for (const door of ['cli', null, 'mcp']) {
      const r = await raw('/v1/accept', { token: SLACK_TOKEN, door, body: JSON.stringify(input) });
      expect(r.status).toBe(403);
      expect(r.json.error?.rule).toBe('door');
    }
    expect(calls).toEqual([]);
    expect(doorRefusals).toEqual(['slack:accept', 'slack:accept', 'slack:accept']);
    // The CLI token is the CLI door whatever the header says.
    await raw('/v1/pause', { door: 'slack' });
    await raw('/v1/pause', { door: null });
    expect(calls.map((c) => c.caller.door)).toEqual(['cli', 'cli']);
  });

  it('without a Slack token configured, no call can come through the Slack door', async () => {
    const solo = createHttpApi({ apiToken: TOKEN, owner: OWNER, log: quiet });
    registerAll(solo);
    const soloUrl = await solo.listen(0);
    try {
      const res = await fetch(`${soloUrl}/v1/pause`, {
        method: 'POST',
        headers: { authorization: `Bearer ${SLACK_TOKEN}`, 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.status).toBe(401);
    } finally {
      await solo.close();
    }
    expect(() => createHttpApi({ apiToken: TOKEN, slackApiToken: TOKEN, owner: OWNER, log: quiet })).toThrow(
      HttpSetupError,
    );
  });

  it('V1 plan, item 7: `undo` is served to the CLI door only, at the level it names', async () => {
    const asked: string[] = [];
    const solo = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK_TOKEN,
      owner: OWNER,
      log: quiet,
      optional: { undo: async () => ({ state: 'nothing', notUndone: { total: 0, rows: [] } }) },
      authorizeCall: async (_who, action) => {
        asked.push(action);
        return { ok: true, person: null };
      },
    });
    registerAll(solo);
    // `UNDO_ACTION` is on no list of optional actions: the MCP door never learns of it.
    expect(solo.optionalActions()).toEqual([]);
    const at = await solo.listen(0);
    try {
      const post = (token: string, body: unknown) =>
        fetch(`${at}/v1/undo`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      const ok = await post(TOKEN, { key: 'GH-1' });
      expect([ok.status, await ok.json()]).toEqual([200, { state: 'nothing', notUndone: { total: 0, rows: [] } }]);
      expect(asked).toEqual(['replay']);
      expect((await post(SLACK_TOKEN, { key: 'GH-1' })).status).toBe(403);
      expect((await post(TOKEN, { key: 'GH-1', to: 'a'.repeat(40) })).status).toBe(400);
    } finally {
      await solo.close();
    }
  });

  it('refuses a browser (Origin) and a non-loopback Host header', async () => {
    const origin = await raw('/v1/pause', { headers: { origin: 'http://evil.example' } });
    expect(origin.status).toBe(403);
    expect(origin.json.error?.rule).toBe('origin');
    const port = new URL(url).port;
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/v1/pause',
          method: 'POST',
          headers: {
            host: `evil.example:${port}`,
            authorization: `Bearer ${TOKEN}`,
            [DOOR_HEADER]: 'cli',
            'content-type': 'application/json',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses invalid input without echoing it', async () => {
    const r = await raw('/v1/request', {
      body: JSON.stringify({ app: 'my-app', text: '', extra: 'sk-ant-api03-secret' }),
    });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    expect(r.text).not.toContain('sk-ant');
    const notJson = await raw('/v1/pause', { body: '{"a":' });
    expect(notJson.status).toBe(400);
    const big = await raw('/v1/request', { body: JSON.stringify({ app: 'a', text: 'x'.repeat(70_000) }) });
    expect(big.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('never sends an output the catalogue does not allow', async () => {
    next.pause = async () => ({ paused: true, leaked: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' });
    const r = await raw('/v1/pause');
    expect(r.status).toBe(500);
    expect(r.json.error).toMatchObject({ code: 'internal', rule: 'bad-output' });
    expect(r.text).not.toContain('ghp_');
  });

  it('maps ApiError, StoreConflictError and other errors to fixed answers', async () => {
    next.request = async () => {
      throw new ApiError('refused', 'the app is not configured', 'unknown-app');
    };
    await expect(cli().request({ app: 'x', text: 'y' })).rejects.toMatchObject({
      code: 'refused',
      rule: 'unknown-app',
      status: 422,
    });
    next.retry = async () => {
      throw new StoreConflictError('state', 'run moved');
    };
    await expect(cli().retry({ key: 'ASF-1' })).rejects.toMatchObject({ code: 'conflict', status: 409 });
    next.resume = async () => {
      throw new StoreConflictError('not-found', 'x');
    };
    await expect(cli().resume({})).rejects.toMatchObject({ code: 'not-found' });
    next.pause = async () => {
      throw new Error('connect ECONNREFUSED postgres://asf:hunter2@db');
    };
    const r = await raw('/v1/pause');
    expect(r.status).toBe(500);
    expect(r.json.error).toEqual({ code: 'internal', message: 'internal error' });
  });

  it('#33: a missing table or column names a database behind the code, in fixed text', async () => {
    const missing = (code: string) =>
      Object.assign(new Error('relation "item_visuals" does not exist'), { name: 'DatabaseError', code });
    const logged: { event: string; fields: unknown }[] = [];
    const a = createHttpApi({
      apiToken: TOKEN,
      owner: OWNER,
      log: { info() {}, warn() {}, error: (event, fields) => logged.push({ event, fields }) },
    });
    registerAll(a);
    const u = await a.listen(0);
    try {
      next.pause = async () => {
        throw missing('42P01');
      };
      const res = await fetch(`${u}/v1/pause`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, [DOOR_HEADER]: 'cli', 'content-type': 'application/json' },
        body: '{}',
      });
      const r = { status: res.status, body: await res.text() };
      expect(r.status).toBe(500);
      const err = (JSON.parse(r.body) as { error: { code: string; rule: string; message: string } }).error;
      expect(err.code).toBe('internal');
      expect(err.rule).toBe('schema-behind');
      expect(err.message).toBe(SCHEMA_BEHIND_MESSAGE);
      expect(r.body).not.toContain('item_visuals');
      expect(logged).toContainEqual({
        event: 'http.handler_failed',
        fields: { action: 'pause', door: 'cli', error: 'DatabaseError', rule: 'schema-behind' },
      });
    } finally {
      await a.close();
    }

    // The invoker (MCP door, the intake's calls) answers the same; a wrapped cause counts too.
    next.resume = async () => {
      throw new Error('store failed', { cause: missing('42703') });
    };
    const e = await api.invoker.call('resume', {}, { door: 'mcp' }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'internal', rule: 'schema-behind', message: SCHEMA_BEHIND_MESSAGE });

    // Any other database error stays a bare internal error.
    next.resume = async () => {
      throw missing('23502');
    };
    const other = await api.invoker.call('resume', {}, { door: 'mcp' }).catch((x: unknown) => x);
    expect(other).toMatchObject({ code: 'internal', message: 'internal error' });
    expect((other as ApiError).rule).toBeUndefined();
  });

  it('masks secrets in an ApiError message', async () => {
    next.request = async () => {
      throw new ApiError('refused', 'bad xoxb-1234-5678-abcdefghij');
    };
    const r = await raw('/v1/request', { body: JSON.stringify({ app: 'a', text: 'b' }) });
    expect(r.text).not.toContain('xoxb-1234');
  });
});

describe('route table', () => {
  it('lets a module register only the actions it owns, once', () => {
    const a = createHttpApi({ apiToken: TOKEN, owner: OWNER, log: quiet });
    const h: ActionHandler<'config'> = async () => {
      throw new Error('unused');
    };
    expect(() => a.forModule('intake').handle('config', h)).toThrow(HttpSetupError);
    a.forModule('core').handle('config', h);
    expect(() => a.forModule('core').handle('config', h)).toThrow(HttpSetupError);
    expect(a.missing()).toEqual(HTTP_ACTION_NAMES.filter((n) => n !== 'config'));
  });

  it('refuses to listen with a handler missing', async () => {
    const a = createHttpApi({ apiToken: TOKEN, owner: OWNER, log: quiet });
    await expect(a.listen(0)).rejects.toThrow(/no handler/);
    await a.close();
  });
});

describe('v0.3: the in-process invoker (ActionInvoker)', () => {
  it('runs the same handler with the door, the owner actor and the session user ID', async () => {
    expect(await api.invoker.call('pause', {}, { door: 'mcp', sessionUserId: OWNER.id })).toEqual({ paused: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.caller).toEqual({ door: 'mcp', owner: OWNER, actor: 'owner:4242@mcp', sessionUserId: 4242 });
    expect(await api.invoker.call('resume', {}, { door: 'mcp' })).toEqual({ paused: false });
    expect(calls[1]?.caller).toEqual({ door: 'mcp', owner: OWNER, actor: 'owner:4242@mcp' });
  });

  it('inv-13 (extended): accept and takeover from mcp or slack reach no handler and are recorded', async () => {
    for (const door of ['mcp', 'slack'] as const) {
      for (const name of ['accept', 'takeover'] as const) {
        const input =
          name === 'accept'
            ? { key: 'ASF-1', confirmKey: 'ASF-1', version: 1, sha256: 'a'.repeat(64), userToken: 'ghu_x' }
            : { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001' };
        await expect(api.invoker.call(name, input as never, { door })).rejects.toMatchObject({
          code: 'forbidden',
          rule: 'door',
        });
      }
    }
    expect(calls).toEqual([]);
    expect(doorRefusals).toEqual(['mcp:accept', 'mcp:takeover', 'slack:accept', 'slack:takeover']);
  });

  it('validates input and output with the catalogue and maps errors as the HTTP API does', async () => {
    await expect(api.invoker.call('status', { key: 'no key' } as never, { door: 'mcp' })).rejects.toMatchObject({
      code: 'invalid-input',
    });
    expect(calls).toEqual([]);
    next.pause = async () => ({ paused: 'yes' });
    await expect(api.invoker.call('pause', {}, { door: 'mcp' })).rejects.toMatchObject({ code: 'internal' });
    next.resume = async () => {
      throw new StoreConflictError('state', 'moved');
    };
    await expect(api.invoker.call('resume', {}, { door: 'mcp' })).rejects.toMatchObject({
      code: 'conflict',
      rule: 'state',
    });
    next.resume = async () => {
      throw new Error('secret ghp_abcdefabcdefabcdefabcdefabcdefabcdef12');
    };
    const e = await api.invoker.call('resume', {}, { door: 'mcp' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).message).toBe('internal error');
  });
});

// v0.8 security review 1, correctness review 2 (plan-v0.8 3.5, inv-78): every door action is
// authorized at the acting person's level, read now; a person's user token binds the call to them.
describe('v0.8: doors act at the acting person’s level', () => {
  const PERSON = { login: 'p-proposer', id: 3102 };
  const OPAQUE = '0b8a2d5e-2f0e-4c1a-9d7e-1f2a3b4c5d6e';
  const LEVELS: Record<number, 'propose' | 'build' | 'ship'> = { [OWNER.id]: 'ship', [PERSON.id]: 'propose' };
  const NEED: Partial<Record<HttpActionName, 'propose' | 'build' | 'ship'>> = {
    request: 'propose',
    kill: 'build',
    retry: 'build',
    replay: 'ship',
  };
  const RANK = { propose: 1, build: 2, ship: 3 } as const;
  let asked: { forgeId: number; ownerToken: boolean; action: string }[];
  let forgeDown: boolean;
  let lvApi: HttpApi;
  let lvUrl: string;
  let warned: string[];
  const SLACK = 'S'.repeat(48);

  beforeEach(async () => {
    asked = [];
    forgeDown = false;
    warned = [];
    lvApi = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK,
      owner: OWNER,
      log: { ...quiet, warn: (event) => warned.push(event) },
      verifyUser: async (t) => {
        if (forgeDown) throw Object.assign(new Error('down'), { code: 'unavailable' });
        if (t === 'ghu_person') return PERSON;
        if (t === 'ghu_owner') return OWNER;
        throw Object.assign(new Error('bad'), { code: 'bad-token' });
      },
      authorizeCall: async (who, action) => {
        asked.push({ ...who, action });
        const held = LEVELS[who.forgeId];
        if (!held) return { ok: false, rule: 'not-a-member' };
        if (RANK[held] < RANK[NEED[action] ?? 'propose']) return { ok: false, rule: 'level-too-low' };
        return { ok: true, person: { opaqueId: OPAQUE, level: held } };
      },
    });
    registerAll(lvApi);
    next.kill = async () => ({ cancelled: [], paused: false, killedLiveStep: false });
    lvUrl = await lvApi.listen(0);
  });
  afterEach(async () => {
    await lvApi.close();
  });
  const as = (userToken?: string) =>
    createApiClient({ baseUrl: lvUrl, apiToken: TOKEN, door: { kind: 'cli' }, ...(userToken ? { userToken } : {}) });

  it("a Propose holder's own token: request runs as that person; kill and retry are refused, nothing called", async () => {
    await as('ghu_person').request({ app: 'web', text: 'Add a flag' });
    const c = calls.at(-1);
    expect(c?.caller.person).toEqual({ opaqueId: OPAQUE, level: 'propose' });
    expect(c?.caller.actor).toBe(`person:${OPAQUE}@cli`);
    const before = calls.length;
    await expect(as('ghu_person').kill({ key: 'ASF-1' })).rejects.toMatchObject({
      code: 'refused',
      rule: 'level-too-low',
    });
    await expect(as('ghu_person').retry({ key: 'ASF-1' })).rejects.toMatchObject({ rule: 'level-too-low' });
    expect(calls.length).toBe(before);
    expect(asked.map((a) => [a.forgeId, a.action])).toEqual([
      [PERSON.id, 'request'],
      [PERSON.id, 'kill'],
      [PERSON.id, 'retry'],
    ]);
  });

  it("the owner's door token alone is the owner, checked at the owner's level; stop actions skip the check", async () => {
    await as().retry({ key: 'ASF-1' });
    expect(asked.at(-1)).toEqual({ forgeId: OWNER.id, ownerToken: true, action: 'retry' });
    const n = asked.length;
    await as().kill({ key: 'ASF-1' });
    await as().pause({});
    expect(asked.length).toBe(n);
  });

  it('accept binds its own person from its body: no door check', async () => {
    await as('ghu_person').accept({
      key: 'ASF-1',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      userToken: 'u',
    });
    expect(asked).toEqual([]);
  });

  it('a refused token is unauthorized; the forge down refuses, except a stop action (the owner token then)', async () => {
    await expect(as('ghu_wrong').request({ app: 'web', text: 'x' })).rejects.toMatchObject({
      code: 'unauthorized',
      rule: 'user-token',
    });
    forgeDown = true;
    await expect(as('ghu_person').request({ app: 'web', text: 'x' })).rejects.toMatchObject({ code: 'unavailable' });
    await as('ghu_person').kill({ key: 'ASF-1' });
    expect(calls.at(-1)?.name).toBe('kill');
    expect(calls.at(-1)?.caller.person).toBeUndefined();
  });

  it('a stop with a token the forge refuses goes as the door token’s, on the CLI and Slack, with its own warning', async () => {
    const before = calls.length;
    const slack = createApiClient({
      baseUrl: lvUrl,
      apiToken: SLACK,
      door: { kind: 'slack', pin: { workspaceId: 'T1', userId: 'U1' } },
      userToken: 'ghu_wrong',
    });
    for (const c of [as('ghu_wrong'), slack]) {
      await c.kill({ all: true });
      await c.pause({});
    }
    expect(calls.slice(before).map((c) => [c.name, c.caller.actor, c.caller.user, c.caller.person])).toEqual([
      ['kill', `owner:${OWNER.id}@cli`, undefined, undefined],
      ['pause', `owner:${OWNER.id}@cli`, undefined, undefined],
      ['kill', `owner:${OWNER.id}@slack`, undefined, undefined],
      ['pause', `owner:${OWNER.id}@slack`, undefined, undefined],
    ]);
    expect(asked).toEqual([]);
    expect(warned).toEqual(Array(4).fill('http.user_refused_stop'));
    // An outage keeps its own warning.
    forgeDown = true;
    await as('ghu_wrong').pause({});
    expect(warned.at(-1)).toBe('http.user_unverified_stop');
  });

  it('every other action still refuses that token, `resume` included, and calls nothing', async () => {
    const before = calls.length;
    const c = as('ghu_wrong');
    for (const call of [
      () => c.resume({}),
      () => c.retry({ key: 'ASF-1' }),
      () => c.request({ app: 'web', text: 'x' }),
      () => c.status({}),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'unauthorized', rule: 'user-token' });
    }
    expect(calls.length).toBe(before);
    expect(warned).toEqual([]);
  });

  it('the in-process invoker authorizes the MCP door’s verified user too', async () => {
    await expect(lvApi.invoker.call('replay', { runner: 'next' }, { door: 'mcp', user: PERSON })).rejects.toMatchObject(
      { code: 'refused', rule: 'level-too-low' },
    );
    await lvApi.invoker.call('request', { app: 'web', text: 'x' }, { door: 'mcp', user: PERSON });
    expect(calls.at(-1)?.caller.actor).toBe(`person:${OPAQUE}@mcp`);
  });
});

// GH-115 part 2 (specs/GH-115/2-console-accept-door.md): the console door comes from its own token.
describe('the console door (GH-115 part 2)', () => {
  const CONSOLE_TOKEN = 'C'.repeat(48);
  const TEAM_TOKEN = 'M'.repeat(48);
  const NONCE = 'n'.repeat(43);
  let con: HttpApi;
  let conUrl: string;

  beforeEach(async () => {
    con = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK_TOKEN,
      consoleApiToken: CONSOLE_TOKEN,
      owner: OWNER,
      log: quiet,
      onDoorRefused: async (name, door) => {
        doorRefusals.push(`${door}:${name}`);
      },
    });
    registerAll(con);
    conUrl = await con.listen(0);
  });
  afterEach(async () => {
    await con.close();
  });

  const post = async (path: string, token: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${conUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { error?: { code: string; rule?: string } } };
  };

  it('the console token gives door console', async () => {
    const c = createConsoleApiClient({ baseUrl: conUrl, apiToken: CONSOLE_TOKEN });
    await c.needsYou({});
    await c.accept({
      key: 'ASF-1',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      userToken: 'ghu_x',
      nonce: NONCE,
      signedInAt: '2026-12-12T08:00:00.000Z',
    });
    expect(calls.map((x) => [x.name, x.caller.door, x.caller.actor])).toEqual([
      ['needsYou', 'console', 'owner:4242@console'],
      ['accept', 'console', 'owner:4242@console'],
    ]);
    expect(calls[1]?.input).toMatchObject({ nonce: NONCE, signedInAt: '2026-12-12T08:00:00.000Z' });
  });

  it('GH-115 part 3: the console client sends adjust, cancel and answer with their proof (the console’s input)', async () => {
    const c = createConsoleApiClient({ baseUrl: conUrl, apiToken: CONSOLE_TOKEN });
    const proof = { nonce: NONCE, userToken: 'ghu_x', signedInAt: '2026-12-12T08:00:00.000Z' };
    await c.adjust({ key: 'ASF-1', mode: 'triage', version: 1, note: 'n', ...proof });
    await c.adjust({
      key: 'ASF-1',
      mode: 'accept',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      answers: [{ n: 1, text: 'a' }],
      ...proof,
    });
    await c.cancel({ key: 'ASF-1', ...proof });
    await c.answer({ key: 'ASF-1', answers: [{ n: 1, text: 'a' }], ...proof });
    expect(calls.map((x) => [x.name, x.caller.door])).toEqual([
      ['adjust', 'console'],
      ['adjust', 'console'],
      ['cancel', 'console'],
      ['answer', 'console'],
    ]);
    for (const call of calls) expect(call.input).toMatchObject(proof);
  });

  it('the console door holds `ask`, and the service hears who asks', async () => {
    const heard: unknown[] = [];
    const solo = createHttpApi({
      apiToken: TOKEN,
      consoleApiToken: CONSOLE_TOKEN,
      owner: OWNER,
      log: quiet,
      verifyUser: async () => ({ login: 'ana', id: 7 }),
      optional: {
        ask: async (input, caller, user) => {
          heard.push([input, caller.door, user]);
          return { claims: [], notFound: true };
        },
      },
    });
    registerAll(solo);
    const baseUrl = await solo.listen(0);
    try {
      const c = createConsoleApiClient({ baseUrl, apiToken: CONSOLE_TOKEN });
      expect(await c.ask({ question: 'When do deploys go out?' }, 'ghu_ana')).toEqual({ claims: [], notFound: true });
      expect(heard).toEqual([[{ question: 'When do deploys go out?' }, 'console', { login: 'ana', id: 7 }]]);
    } finally {
      await solo.close();
    }
  });

  it('a console token with x-asf-door: cli stays console; the CLI token with x-asf-door: console stays cli', async () => {
    expect((await post('/v1/needs-you', CONSOLE_TOKEN, {}, { [DOOR_HEADER]: 'cli' })).status).toBe(200);
    expect((await post('/v1/needs-you', TOKEN, {}, { [DOOR_HEADER]: 'console' })).status).toBe(200);
    expect(calls.map((x) => x.caller.door)).toEqual(['console', 'cli']);
  });

  it('the console door never holds replay, takeover or getStepInput, whatever x-asf-door says', async () => {
    for (const [path, body] of [
      ['/v1/replay', { runner: 'next' }],
      ['/v1/takeover', { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001' }],
      ['/v1/step-input', { key: 'ASF-1' }],
    ] as const) {
      const r = await post(path, CONSOLE_TOKEN, body, { [DOOR_HEADER]: 'cli' });
      expect(r.status, path).toBe(403);
      expect(r.json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    }
    expect(calls).toEqual([]);
  });

  it('GH-115 part 3: the console door reaches adjust, cancel and answer as door console; kill or close need a sign-in', async () => {
    const proof = { nonce: NONCE, userToken: 'ghu_x', signedInAt: '2026-12-12T08:00:00.000Z' };
    expect(
      (await post('/v1/adjust', CONSOLE_TOKEN, { key: 'ASF-1', mode: 'triage', version: 1, note: 'n', ...proof }))
        .status,
    ).toBe(200);
    expect((await post('/v1/cancel', CONSOLE_TOKEN, { key: 'ASF-1', ...proof })).status).toBe(200);
    expect(
      (await post('/v1/answer', CONSOLE_TOKEN, { key: 'ASF-1', answers: [{ n: 1, text: 'a' }], ...proof })).status,
    ).toBe(200);
    expect(calls.map((x) => [x.name, x.caller.door, x.caller.actor])).toEqual([
      ['adjust', 'console', 'owner:4242@console'],
      ['cancel', 'console', 'owner:4242@console'],
      ['answer', 'console', 'owner:4242@console'],
    ]);
    // The console door (2026-12-16): kill and close are held, but never on the console's token alone.
    for (const [path, body] of [
      ['/v1/kill', { key: 'ASF-1' }],
      ['/v1/close', { key: 'ASF-1', reason: 'later' }],
    ] as const) {
      const r = await post(path, CONSOLE_TOKEN, body);
      expect(r.json.error, path).toMatchObject({ code: 'refused', rule: 'sign-in-again' });
    }
    expect(calls).toHaveLength(3);
  });

  it('only the CLI may ask to remember an answer: the console is refused it, and no handler is called', async () => {
    const answers = [{ n: 1, text: 'a', remember: true }];
    const accept = { key: 'ASF-1', mode: 'accept', confirmKey: 'ASF-1', version: 1, sha256: 'a'.repeat(64), answers };
    const proof = { nonce: NONCE, userToken: 'ghu_x', signedInAt: '2026-12-12T08:00:00.000Z' };
    const r = await post('/v1/adjust', CONSOLE_TOKEN, { ...accept, ...proof });
    expect([r.status, r.json.error?.rule]).toEqual([400, 'schema']);
    expect((await post('/v1/adjust', SLACK_TOKEN, { ...accept, userToken: 'ghu_x' })).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await post('/v1/adjust', TOKEN, { ...accept, userToken: 'ghu_x' })).status).toBe(200);
  });

  it('GH-115 part 3: the console proof is the console’s alone: another door carrying it is refused schema', async () => {
    const proof = { nonce: NONCE, userToken: 'ghu_x', signedInAt: '2026-12-12T08:00:00.000Z' };
    const answer = { key: 'ASF-1', answers: [{ n: 1, text: 'a' }] };
    for (const [field, value] of Object.entries(proof)) {
      for (const token of [TOKEN, SLACK_TOKEN]) {
        const r = await post('/v1/answer', token, { ...answer, [field]: value });
        expect(r.status, `${field} ${token[0]}`).toBe(400);
        expect(r.json.error, field).toMatchObject({ code: 'invalid-input', rule: 'schema' });
      }
      // The CLI's cancel and triage-mode adjust hold no proof either.
      const c = await post('/v1/cancel', TOKEN, { key: 'ASF-1', [field]: value });
      expect(c.json.error, `cancel ${field}`).toMatchObject({ code: 'invalid-input', rule: 'schema' });
      const a = await post('/v1/adjust', TOKEN, {
        key: 'ASF-1',
        mode: 'triage',
        version: 1,
        note: 'n',
        [field]: value,
      });
      expect(a.json.error, `adjust ${field}`).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    }
    // The CLI's accept-mode adjust takes its user token, but not the console's nonce or sign-in time.
    const accept = {
      key: 'ASF-1',
      mode: 'accept',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      answers: [{ n: 1, text: 'a' }],
      userToken: 'ghu_x',
    };
    for (const field of ['nonce', 'signedInAt'] as const) {
      const r = await post('/v1/adjust', TOKEN, { ...accept, [field]: proof[field] });
      expect(r.json.error, field).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    }
    expect(calls).toEqual([]);
    // Without them, the CLI's answer passes the schema and meets the sign-in check (signin 0.2: the
    // CLI's token alone names no person); the console's with them reaches its handler.
    const bare = await post('/v1/answer', TOKEN, answer);
    expect([bare.status, bare.json.error?.rule]).toEqual([422, 'sign-in-again']);
    expect((await post('/v1/answer', CONSOLE_TOKEN, { ...answer, ...proof })).status).toBe(200);
    expect(calls.map((x) => [x.name, x.caller.door])).toEqual([['answer', 'console']]);
  });

  it('GH-115 part 3: adjust and cancel are refused on the Slack door (MCP and chat come in parts 4 and 5)', async () => {
    for (const [path, body] of [
      ['/v1/adjust', { key: 'ASF-1', mode: 'triage', version: 1, note: 'n' }],
      ['/v1/cancel', { key: 'ASF-1' }],
    ] as const) {
      const r = await post(path, SLACK_TOKEN, body);
      expect(r.status, path).toBe(403);
      expect(r.json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    }
    expect(calls).toEqual([]);
  });

  it('with no console token configured, nothing passes as console', async () => {
    // The default API of this file has no console token.
    const r = await raw('/v1/needs-you', { token: CONSOLE_TOKEN, door: 'console' });
    expect(r.status).toBe(401);
    const empty = createHttpApi({ apiToken: TOKEN, consoleApiToken: null, owner: OWNER, log: quiet });
    registerAll(empty);
    const emptyUrl = await empty.listen(0);
    try {
      const res = await fetch(`${emptyUrl}/v1/needs-you`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${CONSOLE_TOKEN}`,
          'content-type': 'application/json',
          [DOOR_HEADER]: 'console',
        },
        body: '{}',
      });
      expect(res.status).toBe(401);
    } finally {
      await empty.close();
    }
    expect(calls).toEqual([]);
  });

  it('a console token equal to the CLI, Slack or team token fails at start', () => {
    const team = { resolve: async () => null, userOf: () => null, soleApp: () => null } as never;
    const base = { apiToken: TOKEN, slackApiToken: SLACK_TOKEN, owner: OWNER, log: quiet };
    expect(() => createHttpApi({ ...base, consoleApiToken: TOKEN })).toThrow(HttpSetupError);
    expect(() => createHttpApi({ ...base, consoleApiToken: SLACK_TOKEN })).toThrow(HttpSetupError);
    expect(() => createHttpApi({ ...base, team, slackTeamApiToken: TEAM_TOKEN, consoleApiToken: TEAM_TOKEN })).toThrow(
      HttpSetupError,
    );
    expect(() => createHttpApi({ ...base, consoleApiToken: CONSOLE_TOKEN })).not.toThrow();
  });
});

// The console door (2026-12-16; docs/console-v2/console-door.md): the reads, run control and
// onboarding. Reads take the console's token alone; every state-changing call names its signed-in
// person (`x-asf-user-token`) and runs at that person's level. Undo, replay and takeover stay off it.
describe('the console door: reads, run control and onboard (2026-12-16)', () => {
  const CONSOLE_TOKEN = 'C'.repeat(48);
  const ANA = { login: 'ana', id: 7 };
  const BEA = { login: 'bea', id: 8 };
  const LEVELS: Record<number, 'propose' | 'build' | 'ship'> = {
    [OWNER.id]: 'ship',
    [ANA.id]: 'propose',
    [BEA.id]: 'build',
  };
  const NEED: Partial<Record<HttpActionName, 'propose' | 'build' | 'ship'>> = {
    retry: 'build',
    close: 'build',
    pause: 'build',
    resume: 'build',
    kill: 'build',
    onboard: 'build',
    replay: 'ship',
  };
  const RANK = { propose: 1, build: 2, ship: 3 } as const;
  const opaque = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
  const OPERATIONS = {
    appliedCommit: 'a'.repeat(40),
    operations: {
      paused: true,
      pauseReason: 'code',
      pausedApps: [],
      dailyRunCap: 10,
      liveSteps: 1,
      sessionPollSeconds: 60,
    },
    code: { paused: true },
    scopes: [],
    restartNeeded: ['host.yaml'],
    drift: { checkedAt: null, items: [] },
  };
  let con: HttpApi;
  let conUrl: string;
  let forgeDown: boolean;
  let ofs: boolean;
  let learn: boolean;
  let optionalCalls: { name: string; door: string; actor: string }[];

  beforeEach(async () => {
    forgeDown = false;
    ofs = true;
    learn = true;
    optionalCalls = [];
    const seen =
      <T>(name: string, out: T) =>
      async (_input: unknown, caller: Caller) => {
        optionalCalls.push({ name, door: caller.door, actor: caller.actor });
        return out as never;
      };
    con = createHttpApi({
      apiToken: TOKEN,
      consoleApiToken: CONSOLE_TOKEN,
      owner: OWNER,
      log: quiet,
      verifyUser: async (t) => {
        if (forgeDown) throw Object.assign(new Error('down'), { code: 'unavailable' });
        if (t === 'ghu_ana') return ANA;
        if (t === 'ghu_bea') return BEA;
        throw Object.assign(new Error('bad'), { code: 'bad-token' });
      },
      authorizeCall: async (who, action) => {
        const held = LEVELS[who.forgeId];
        if (!held) return { ok: false, rule: 'not-a-member' };
        if (RANK[held] < RANK[NEED[action] ?? 'propose']) return { ok: false, rule: 'level-too-low' };
        return { ok: true, person: { opaqueId: opaque(who.forgeId), level: held } };
      },
      optional: {
        slots: seen('slots', { slots: [] }),
        vmToolchains: seen('vmToolchains', { appliedCommit: null, apps: [], check: null }),
        learnSuggestions: seen('learnSuggestions', { suggestions: [] }),
        operations: seen('operations', OPERATIONS),
      },
      operationsOn: () => ofs,
      learnOn: () => learn,
      visuals: async (key, door) => {
        optionalCalls.push({ name: 'visuals', door, actor: '' });
        return { key, visuals: [] };
      },
    });
    registerAll(con);
    next.kill = async () => ({ cancelled: [], paused: false, killedLiveStep: false });
    next.close = async () => ({ key: 'ASF-1', state: 'cancelled', reason: 'later' });
    next.onboard = async () => ({ key: 'ASF-2', state: 'triaged' });
    // The config and digest views are large; reaching the handler is what is checked here.
    next.config = async () => {
      throw new ApiError('not-found', 'stub');
    };
    next.digest = async () => {
      throw new ApiError('not-found', 'stub');
    };
    conUrl = await con.listen(0);
  });
  afterEach(async () => {
    await con.close();
  });

  const post = async (path: string, body: unknown, userToken?: string) => {
    const res = await fetch(`${conUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${CONSOLE_TOKEN}`,
        ...(userToken ? { 'x-asf-user-token': userToken } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { error?: { code: string; rule?: string } } };
  };
  const console_ = () => createConsoleApiClient({ baseUrl: conUrl, apiToken: CONSOLE_TOKEN });

  const MUTATIONS = [
    ['/v1/request', 'request', { app: 'web', text: 'Add a flag' }],
    ['/v1/retry', 'retry', { key: 'ASF-1' }],
    ['/v1/close', 'close', { key: 'ASF-1', reason: 'later' }],
    ['/v1/pause', 'pause', {}],
    ['/v1/resume', 'resume', {}],
    ['/v1/kill', 'kill', { key: 'ASF-1' }],
    ['/v1/onboard', 'onboard', { repo: 'https://github.com/octo/web', name: 'web' }],
  ] as const;

  it('GitHub sign-in plan item 15: status { key } with the person’s token reaches its handler with that verified person (the nonce’s binding)', async () => {
    // The item view is large; reaching the handler with the caller is what is checked here.
    next.status = async () => {
      throw new ApiError('not-found', 'stub');
    };
    const c = console_();
    await expect(c.status({ key: 'ASF-1' }, 'ghu_bea')).rejects.toMatchObject({ code: 'not-found' });
    expect(calls.at(-1)).toMatchObject({ name: 'status', caller: { door: 'console', user: BEA } });
    // The console's token alone: nobody is named, so the nonce is bound to nobody.
    await expect(c.status({ key: 'ASF-1' })).rejects.toMatchObject({ code: 'not-found' });
    expect(calls.at(-1)?.name).toBe('status');
    expect(calls.at(-1)?.caller).not.toHaveProperty('user');
    // A token GitHub refuses never reaches the handler.
    const before = calls.length;
    await expect(c.status({ key: 'ASF-1' }, 'ghu_nobody')).rejects.toMatchObject({ code: 'unauthorized' });
    expect(calls).toHaveLength(before);
  });

  it('each run control action and onboard runs as the signed-in person, at their level, as door console', async () => {
    for (const [path, name, body] of MUTATIONS) {
      const r = await post(path, body, 'ghu_bea');
      expect(r.status, path).toBe(200);
      expect(calls.at(-1)?.name).toBe(name);
      expect(calls.at(-1)?.caller).toMatchObject({
        door: 'console',
        actor: `person:${opaque(BEA.id)}@console`,
        person: { level: 'build' },
      });
    }
    expect(calls).toHaveLength(MUTATIONS.length);
  });

  it('the console client sends the person’s token on each one', async () => {
    const c = console_();
    await c.request({ app: 'web', text: 'x' }, 'ghu_ana');
    await c.retry({ key: 'ASF-1' }, 'ghu_bea');
    await c.close({ key: 'ASF-1', reason: 'later' }, 'ghu_bea');
    await c.pause({}, 'ghu_bea');
    await c.resume({ app: 'web' }, 'ghu_bea');
    await c.kill({ all: true }, 'ghu_bea');
    await c.onboard({ repo: 'https://github.com/octo/web', name: 'web' }, 'ghu_bea');
    expect(calls.map((x) => [x.name, x.caller.actor])).toEqual([
      ['request', `person:${opaque(ANA.id)}@console`],
      ...['retry', 'close', 'pause', 'resume', 'kill', 'onboard'].map((n) => [n, `person:${opaque(BEA.id)}@console`]),
    ]);
  });

  it('without a user token each is refused sign-in-again, and no handler is called', async () => {
    for (const [path, , body] of MUTATIONS) {
      const r = await post(path, body);
      expect(r.json.error, path).toMatchObject({ code: 'refused', rule: 'sign-in-again' });
    }
    // The client too: an empty token is no token.
    await expect(console_().kill({ key: 'ASF-1' }, '')).rejects.toMatchObject({ rule: 'sign-in-again' });
    expect(calls).toEqual([]);
  });

  it('a person below the level is refused; a bad token is refused; the forge down never makes it the owner', async () => {
    const low = await post('/v1/kill', { key: 'ASF-1' }, 'ghu_ana');
    expect(low.json.error).toMatchObject({ code: 'refused', rule: 'level-too-low' });
    for (const [path, body] of [
      ['/v1/kill', { all: true }],
      ['/v1/pause', {}],
    ] as const) {
      const bad = await post(path, body, 'ghu_wrong');
      expect(bad.json.error, path).toMatchObject({ code: 'unauthorized', rule: 'user-token' });
    }
    forgeDown = true;
    // On the CLI a stop action falls back to the owner's token; the console's token is no person.
    for (const [path, body] of [
      ['/v1/kill', { key: 'ASF-1' }],
      ['/v1/pause', {}],
    ] as const) {
      const r = await post(path, body, 'ghu_bea');
      expect(r.json.error, path).toMatchObject({ code: 'unavailable' });
    }
    expect(calls).toEqual([]);
  });

  it('the reads work with the console token alone: config (its refresh is Sync) and digest', async () => {
    expect((await post('/v1/config', { refresh: true })).json.error).toMatchObject({ code: 'not-found' });
    expect((await post('/v1/digest', {})).json.error).toMatchObject({ code: 'not-found' });
    expect(calls.map((x) => [x.name, x.caller.door, x.input])).toEqual([
      ['config', 'console', { refresh: true }],
      ['digest', 'console', {}],
    ]);
    // With a person's token, a read runs as that person.
    await post('/v1/config', {}, 'ghu_ana');
    expect(calls.at(-1)?.caller.actor).toBe(`person:${opaque(ANA.id)}@console`);
  });

  // The console's token alone reads at the owner's level (as `status` and `needsYou` always have).
  it('the optional reads: slots, vm toolchains, learn suggestions and operations; off is not found', async () => {
    const c = console_();
    expect(await c.slots({})).toEqual({ slots: [] });
    expect(await c.vmToolchains({})).toEqual({ appliedCommit: null, apps: [], check: null });
    expect(await c.learnSuggestions({})).toEqual({ suggestions: [] });
    expect(await c.operations({}, 'ghu_ana')).toEqual(OPERATIONS);
    expect(optionalCalls).toEqual([
      { name: 'slots', door: 'console', actor: `person:${opaque(OWNER.id)}@console` },
      { name: 'vmToolchains', door: 'console', actor: `person:${opaque(OWNER.id)}@console` },
      { name: 'learnSuggestions', door: 'console', actor: `person:${opaque(OWNER.id)}@console` },
      { name: 'operations', door: 'console', actor: `person:${opaque(ANA.id)}@console` },
    ]);
    ofs = false;
    learn = false;
    expect((await post('/v1/operations', {})).json.error).toMatchObject({ code: 'not-found' });
    expect((await post('/v1/learn/suggestions', {})).json.error).toMatchObject({ code: 'not-found' });
    expect(optionalCalls).toHaveLength(4);
  });

  it('the item’s visuals are read with GET; any other GET stays refused', async () => {
    const get = (path: string) => fetch(`${conUrl}${path}`, { headers: { authorization: `Bearer ${CONSOLE_TOKEN}` } });
    const v = await get('/v1/items/ASF-1/visuals');
    expect(v.status).toBe(200);
    expect(await v.json()).toEqual({ key: 'ASF-1', visuals: [] });
    expect(optionalCalls).toEqual([{ name: 'visuals', door: 'console', actor: '' }]);
    for (const path of ['/healthz', '/v1/items/ASF-1/other', '/v1/items/ASF-1/visuals/a/b']) {
      const r = await get(path);
      expect(r.status, path).toBe(403);
    }
  });

  it('still refused on the console: replay, takeover, getStepInput and undo, with or without a sign-in', async () => {
    for (const [path, body] of [
      ['/v1/replay', { runner: 'next' }],
      ['/v1/takeover', { key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001' }],
      ['/v1/step-input', { key: 'ASF-1' }],
      ['/v1/undo', { app: 'web' }],
    ] as const) {
      for (const token of [undefined, 'ghu_bea']) {
        const r = await post(path, body, token);
        expect(r.status, path).toBe(403);
        expect(r.json.error, path).toMatchObject({ code: 'forbidden', rule: 'door' });
      }
    }
    expect(calls).toEqual([]);
  });
});

// signin 0.2 (decision "sign in with GitHub" §10 step 2, security map gap 4): the CLI door's token
// names a door, never a person. A decision through it names its signed-in person or is refused by
// the service; the stop actions stay the token's local break-glass, and reads are unchanged.
describe('signin 0.2: the CLI token alone is no person for a decision', () => {
  let forgeDown: boolean;
  let asked: { forgeId: number; ownerToken: boolean; action: string }[];
  let sApi: HttpApi;
  let sUrl: string;
  const RUN_ID = '00000000-0000-4000-8000-000000000001';
  const DECISIONS: [HttpActionName, unknown][] = [
    ['adjust', { key: 'ASF-1', mode: 'triage', version: 1, note: 'n' }],
    ['cancel', { key: 'ASF-1' }],
    ['answer', { key: 'ASF-1', answers: [{ n: 1, text: 'a' }] }],
    ['takeover', { key: 'ASF-1', runId: RUN_ID }],
  ];

  const start = async (wired: { authorize: boolean; rolesOn?: boolean }) => {
    sApi = createHttpApi({
      apiToken: TOKEN,
      owner: OWNER,
      log: quiet,
      ...(wired.rolesOn !== undefined ? { rolesOn: () => wired.rolesOn === true } : {}),
      verifyUser: async (t) => {
        if (forgeDown) throw Object.assign(new Error('down'), { code: 'unavailable' });
        if (t === 'ghu_owner') return OWNER;
        throw Object.assign(new Error('bad'), { code: 'bad-token' });
      },
      ...(wired.authorize
        ? {
            authorizeCall: async (who: { forgeId: number; ownerToken: boolean }, action: HttpActionName) => {
              asked.push({ ...who, action });
              return { ok: true as const, person: null };
            },
          }
        : {}),
    });
    registerAll(sApi);
    next.takeover = async () => ({ key: 'ASF-1', runId: RUN_ID, expiresAt: '2026-12-21T10:00:00.000Z' });
    sUrl = await sApi.listen(0);
  };
  beforeEach(() => {
    forgeDown = false;
    asked = [];
  });
  afterEach(async () => {
    await sApi.close();
  });
  const send = async (name: HttpActionName, body: unknown, userToken?: string) => {
    const res = await fetch(`${sUrl}${ACTIONS[name].path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
      },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      json: (await res.json()) as { error?: { code: string; message: string; rule?: string } },
    };
  };

  for (const authorize of [true, false]) {
    it(`each decision on the token alone is refused sign-in-again, naming \`factory login\`; nothing runs (authorizeCall ${authorize ? 'wired' : 'absent'})`, async () => {
      await start({ authorize });
      expect([...CLI_PERSON_DECISIONS].sort()).toEqual(['adjust', 'answer', 'cancel', 'takeover']);
      for (const [name, body] of DECISIONS) {
        const r = await send(name, body);
        expect(r.status, name).toBe(422);
        expect(r.json.error, name).toMatchObject({
          code: 'refused',
          rule: 'sign-in-again',
          message: cliSignInLine(name),
        });
        expect(r.json.error?.message, name).toContain('factory login');
      }
      expect(calls).toEqual([]);
      expect(asked).toEqual([]);
    });

    it(`the owner's own sign-in (the header) decides on the CLI, as the verified person (authorizeCall ${authorize ? 'wired' : 'absent'})`, async () => {
      await start({ authorize });
      for (const [name, body] of DECISIONS) {
        expect((await send(name, body, 'ghu_owner')).status, name).toBe(200);
      }
      expect(calls.map((c) => [c.name, c.caller.door, c.caller.user])).toEqual(
        DECISIONS.map(([n]) => [n, 'cli', { login: OWNER.login, id: OWNER.id }]),
      );
      if (authorize) {
        expect(asked).toEqual(DECISIONS.map(([n]) => ({ forgeId: OWNER.id, ownerToken: false, action: n })));
      }
    });
  }

  it('sign-in plan item 7: with access.fromGitHub on, a signed-in CLI adjust, cancel or answer skips the level check (its handler reads the role); takeover does not', async () => {
    await start({ authorize: true, rolesOn: true });
    expect([...ROLE_GATED_DECISIONS].sort()).toEqual(['adjust', 'answer', 'cancel']);
    for (const [name, body] of DECISIONS) {
      expect((await send(name, body, 'ghu_owner')).status, name).toBe(200);
    }
    expect(asked).toEqual([{ forgeId: OWNER.id, ownerToken: false, action: 'takeover' }]);
    expect(calls.map((c) => [c.name, c.caller.user?.id, c.caller.person])).toEqual(
      DECISIONS.map(([n]) => [n, OWNER.id, undefined]),
    );
    // The token alone is still no person, switch on or off.
    expect((await send('cancel', { key: 'ASF-1' })).json.error?.rule).toBe('sign-in-again');
  });

  it('sign-in plan item 7: with access.fromGitHub off, every signed-in CLI decision keeps the level check', async () => {
    await start({ authorize: true, rolesOn: false });
    for (const [name, body] of DECISIONS) {
      expect((await send(name, body, 'ghu_owner')).status, name).toBe(200);
    }
    expect(asked.map((a) => a.action)).toEqual(DECISIONS.map(([n]) => n));
  });

  it('a refused sign-in is refused (unauthorized); a forge outage refuses a decision (unavailable), never the owner', async () => {
    await start({ authorize: true });
    const bad = await send('cancel', { key: 'ASF-1' }, 'ghu_revoked');
    expect([bad.status, bad.json.error?.code, bad.json.error?.rule]).toEqual([401, 'unauthorized', 'user-token']);
    forgeDown = true;
    const down = await send('cancel', { key: 'ASF-1' }, 'ghu_owner');
    expect(down.json.error?.code).toBe('unavailable');
    expect(calls).toEqual([]);
  });

  it("accept-mode adjust names its person in its body's userToken (its handler verifies it): no header needed", async () => {
    await start({ authorize: true });
    const body = {
      key: 'ASF-1',
      mode: 'accept',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: 'a'.repeat(64),
      answers: [{ n: 1, text: 'a' }],
      userToken: 'ghu_owner',
    };
    expect((await send('adjust', body)).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['adjust']);
  });

  it('kept: kill and pause on the token alone (the local break-glass, also with the forge down), and reads', async () => {
    await start({ authorize: true });
    next.kill = async () => ({ cancelled: [], paused: false, killedLiveStep: false });
    expect((await send('kill', { key: 'ASF-1' })).status).toBe(200);
    expect((await send('pause', {})).status).toBe(200);
    forgeDown = true;
    expect((await send('kill', { key: 'ASF-1' }, 'ghu_owner')).status).toBe(200);
    forgeDown = false;
    expect((await send('needsYou', {})).status).toBe(200);
    expect(calls.map((c) => [c.name, c.caller.actor])).toEqual([
      ['kill', `owner:${OWNER.id}@cli`],
      ['pause', `owner:${OWNER.id}@cli`],
      ['kill', `owner:${OWNER.id}@cli`],
      ['needsYou', `owner:${OWNER.id}@cli`],
    ]);
  });
});

describe('Remote MCP door (spec 5.3): the service refuses a remote caller everything but the three reads', () => {
  const remote = { door: 'mcp' as const, user: { login: OWNER.login, id: OWNER.id }, remote: true as const };

  it('whoami, needsYou and status reach their handlers; any other action, optional ones included, is refused first', async () => {
    // The stub handlers' answers may not parse; what counts here is that each handler was reached.
    for (const name of ['status', 'needsYou', 'whoami'] as const) {
      await api.invoker.call(name, {}, remote).catch(() => undefined);
    }
    expect(calls.map((c) => c.name)).toEqual(['status', 'needsYou', 'whoami']);
    for (const name of ['request', 'kill', 'pause', 'retry', 'config', 'accept'] as const) {
      await expect(api.invoker.call(name, {} as never, remote), name).rejects.toMatchObject({
        code: 'forbidden',
        rule: 'remote-door',
      });
    }
    for (const name of ['operations', 'ask', 'slots', 'settingsPropose'] as const) {
      await expect(api.invokeOptional(name, {} as never, remote), name).rejects.toMatchObject({
        code: 'forbidden',
        rule: 'remote-door',
      });
    }
    expect(calls).toHaveLength(3);
  });

  it('a remote caller needs the MCP door and a verified person', async () => {
    const { user: _user, ...noUser } = remote;
    await expect(api.invoker.call('status', {}, noUser)).rejects.toMatchObject({ rule: 'remote-door' });
    await expect(api.invoker.call('status', {}, { ...remote, door: 'cli' })).rejects.toMatchObject({
      rule: 'remote-door',
    });
    expect(calls).toHaveLength(0);
  });
});
