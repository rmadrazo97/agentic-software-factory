// plan-ofs WP7c (§7.5, §7.6, §10 S8): who reaches `settingsPropose` on the loopback API and the MCP
// invoker. Served only while the applied tree is OFS (off: exactly an unbound route, and the console's
// token is refused at the door as before); Ship level (`replay`'s); never an agent: not a CLI in an
// agent session, not the MCP door's `/session`; the console only with its person's own sign-in;
// never the Slack door.
import {
  AGENT_SHELL_HEADER,
  createApiClient,
  createConsoleApiClient,
  DOOR_HEADER,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  type SettingsProposeInput,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';

const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
const CONSOLE_TOKEN = 'C'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const PATH = '/v1/settings/proposals';
const BODY: SettingsProposeInput = {
  edits: [{ kind: 'setOperation', key: 'dailyRunCap', value: 500 }],
  reason: 'quiet week',
};
const OUT = { pr: { number: 7, url: 'https://github.com/o/c/pull/7' }, branch: 'factory/settings/x-1', files: [] };

let api: HttpApi;
let url: string;
let on: boolean;
let handled: { caller: Caller; user: unknown }[];
let asked: { forgeId: number; ownerToken: boolean; action: HttpActionName }[];
/** Forge ids below Ship. */
let below: Set<number>;

beforeEach(async () => {
  on = true;
  handled = [];
  asked = [];
  below = new Set([77]);
  api = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    consoleApiToken: CONSOLE_TOKEN,
    owner: OWNER,
    log: quiet,
    optional: {
      settingsPropose: async (_input, caller, user) => {
        handled.push({ caller, user });
        return OUT;
      },
    },
    settingsOn: () => on,
    verifyUser: async (token) => (token === 'ana-token' ? { login: 'ana', id: 7 } : { login: 'bo', id: 77 }),
    authorizeCall: async (who, action) => {
      asked.push({ ...who, action });
      return below.has(who.forgeId) && action === 'replay'
        ? { ok: false, rule: 'level-too-low' }
        : { ok: true, person: null };
    },
  });
  for (const name of HTTP_ACTION_NAMES) {
    const h: ActionHandler<HttpActionName> = async () => ({}) as never;
    api.forModule(ACTION_OWNERS[name]).handle(name, h);
  }
  url = await api.listen(0);
});
afterEach(() => api.close());

async function post(
  o: { token?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<{ status: number; json: { error?: { code: string; rule?: string } } & Record<string, unknown> }> {
  const res = await fetch(`${url}${PATH}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${o.token ?? TOKEN}`,
      [DOOR_HEADER]: 'cli',
      ...o.headers,
    },
    body: JSON.stringify(o.body ?? BODY),
  });
  return { status: res.status, json: JSON.parse(await res.text()) };
}

describe('settingsPropose on the loopback API (§7.5, §7.6)', () => {
  it('off (a legacy tree): the route answers as an unbound one; the console is refused at the door', async () => {
    on = false;
    const unbound = await fetch(`${url}/v1/no-such-route`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: '{}',
    });
    const r = await post();
    expect(r.status).toBe(unbound.status);
    expect(r.json).toEqual(JSON.parse(await unbound.text()));
    expect((await post({ token: CONSOLE_TOKEN })).json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    expect(api.optionalActions()).not.toContain('settingsPropose');
    expect(handled).toEqual([]);
  });

  it('no handler bound (a start on a legacy tree): unbound even if the tree now reads OFS', async () => {
    await api.close();
    api = createHttpApi({
      apiToken: TOKEN,
      consoleApiToken: CONSOLE_TOKEN,
      owner: OWNER,
      log: quiet,
      settingsOn: () => true,
    });
    for (const name of HTTP_ACTION_NAMES) {
      const h: ActionHandler<HttpActionName> = async () => ({}) as never;
      api.forModule(ACTION_OWNERS[name]).handle(name, h);
    }
    url = await api.listen(0);
    expect((await post()).json.error).toMatchObject({ code: 'not-found' });
    expect((await post({ token: CONSOLE_TOKEN })).json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    expect(api.optionalActions()).not.toContain('settingsPropose');
    // The invoker's own answer for an optional action with no handler (as for any unbound one).
    await expect(api.invokeOptional('settingsPropose', BODY, { door: 'mcp' })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('on: the owner’s CLI token proposes, authorized at Ship (replay’s level)', async () => {
    expect(api.optionalActions()).toContain('settingsPropose');
    const out = await createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' } }).settingsPropose?.(BODY);
    expect(out).toEqual(OUT);
    expect(asked).toEqual([{ forgeId: OWNER.id, ownerToken: true, action: 'replay' }]);
    expect(handled.map((h) => h.caller.door)).toEqual(['cli']);
  });

  it('a person below Ship is refused (level-too-low), nothing proposed', async () => {
    const r = await post({ headers: { [USER_TOKEN_HEADER]: 'bo-token' } });
    expect(r.json.error).toMatchObject({ code: 'refused', rule: 'level-too-low' });
    expect(handled).toEqual([]);
  });

  it('an agent session is refused: the CLI’s agent-shell marker, whatever its value', async () => {
    for (const v of ['1', '0', '']) {
      const r = await post({ headers: { [AGENT_SHELL_HEADER]: v } });
      expect(r.json.error).toMatchObject({ code: 'forbidden', rule: 'agent-session' });
    }
    const client = createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' }, agentShell: true });
    await expect(client.settingsPropose?.(BODY)).rejects.toMatchObject({ rule: 'agent-session' });
    expect(handled).toEqual([]);
  });

  it('the console: refused without its person’s sign-in; with it, as that person', async () => {
    const none = await post({ token: CONSOLE_TOKEN });
    expect(none.json.error).toMatchObject({ code: 'refused', rule: 'sign-in-again' });
    const r = await post({ token: CONSOLE_TOKEN, headers: { [USER_TOKEN_HEADER]: 'ana-token' } });
    expect(r.status).toBe(200);
    expect(handled).toEqual([{ caller: expect.objectContaining({ door: 'console' }), user: { login: 'ana', id: 7 } }]);
  });

  it('the console client proposes as the signed-in person (their user token)', async () => {
    const consoleClient = createConsoleApiClient({ baseUrl: url, apiToken: CONSOLE_TOKEN });
    await expect(consoleClient.settingsPropose(BODY, 'ana-token')).resolves.toEqual(OUT);
    expect(handled).toEqual([{ caller: expect.objectContaining({ door: 'console' }), user: { login: 'ana', id: 7 } }]);
    await expect(consoleClient.settingsPropose(BODY, 'bo-token')).rejects.toMatchObject({ rule: 'level-too-low' });
  });

  it('the Slack door does not hold it', async () => {
    const r = await post({ token: SLACK_TOKEN, headers: { [DOOR_HEADER]: 'slack' } });
    expect(r.json.error).toMatchObject({ code: 'forbidden', rule: 'door' });
    expect(handled).toEqual([]);
  });

  it('an input outside the served union is refused by the schema (addApp is onboarding’s only)', async () => {
    const addApp = { edits: [{ kind: 'addApp', app: 'x', repo: { owner: 'o', name: 'x' } }], reason: 'r' };
    expect((await post({ body: addApp })).json.error).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    const big = { edits: [{ kind: 'setOperation', key: 'dailyRunCap', value: 5000 }], reason: 'r' };
    expect((await post({ body: big })).json.error).toMatchObject({ code: 'invalid-input', rule: 'schema' });
    expect(handled).toEqual([]);
  });
});

describe('settingsPropose through the MCP invoker (§7.6, S8)', () => {
  it('the owner on /mcp proposes; /session (an agent’s read-only endpoint) is refused', async () => {
    await expect(
      api.invokeOptional('settingsPropose', BODY, { door: 'mcp', user: { login: 'octo', id: 4242 } }),
    ).resolves.toEqual(OUT);
    await expect(
      api.invokeOptional('settingsPropose', BODY, {
        door: 'mcp',
        user: { login: 'octo', id: 4242 },
        sessionUserId: 4242,
      }),
    ).rejects.toMatchObject({ code: 'forbidden', rule: 'agent-session' });
    expect(handled.map((h) => h.caller.door)).toEqual(['mcp']);
  });

  it('off: no action at all', async () => {
    on = false;
    await expect(api.invokeOptional('settingsPropose', BODY, { door: 'mcp' })).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});
