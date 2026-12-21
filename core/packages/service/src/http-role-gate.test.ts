// Sign-in plan item 8: run control and reads by a verified person read the role table while
// `access.fromGitHub` is on; with it off (the default) the level check decides and GitHub is never
// asked for a role.
import {
  ACTIONS,
  type ActionOutput,
  type GitHubRole,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from './context.js';
import { createHttpApi, type HttpApi } from './http.js';
import { createRoleGate } from './people/role-gate.js';

const TOKEN = 'T'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const ALICE = { login: 'alice', id: 77 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const T = '2026-12-21T10:00:00.000Z';

let api: HttpApi;
let url: string;
let rolesOn: boolean;
let roles: Record<string, GitHubRole | null | 'unreadable' | 'hang'>;
let roleReads: string[];
let asked: { forgeId: number; action: string }[];
let calls: { name: string; caller: Caller }[];

const outputs: { [N in HttpActionName]?: ActionOutput<N> } = {
  pause: { paused: true },
  whoami: { login: null, level: null, owner: false, canDecide: false, canAct: false, decisionDoors: [] },
  kill: { cancelled: [], paused: false, killedLiveStep: false },
  history: {
    items: [
      { key: 'WEB-1', app: 'web', title: null, state: 'merged', reason: null, actor: null, at: T, prUrl: null },
      { key: 'API-1', app: 'api', title: null, state: 'merged', reason: null, actor: null, at: T, prUrl: null },
    ],
    next: null,
  },
};

beforeEach(async () => {
  rolesOn = false;
  roles = {};
  roleReads = [];
  asked = [];
  calls = [];
  api = createHttpApi({
    apiToken: TOKEN,
    owner: OWNER,
    log: quiet,
    verifyUser: async (t) => {
      if (t === 'ghu_hang') return new Promise(() => {});
      if (t === 'ghu_alice') return ALICE;
      if (t === 'ghu_owner') return OWNER;
      throw Object.assign(new Error('bad'), { code: 'bad-token' });
    },
    authorizeCall: async (who, action) => {
      asked.push({ forgeId: who.forgeId, action });
      return { ok: true, person: null };
    },
    rolesOn: () => rolesOn,
    ownerStopRoleWaitMs: 50,
    roleGate: createRoleGate({
      reader: {
        async roleFor(_id, repo) {
          roleReads.push(repo.name);
          const r = roles[repo.name];
          if (r === 'unreadable') return { kind: 'unreadable' };
          if (r === 'hang') return new Promise(() => {});
          return r ? { kind: 'role', role: r } : { kind: 'none' };
        },
      },
      apps: () => ({ web: { repo: { owner: 'acme', name: 'web' } }, api: { repo: { owner: 'acme', name: 'api' } } }),
      controlRepo: { owner: 'acme', name: 'control' },
      ownerId: OWNER.id,
      // `NEW-1`: an onboarding, its app the proposed name (not yet in the configuration).
      itemApp: async (key) => ({ 'WEB-1': 'web', 'API-1': 'api', 'NEW-1': 'newapp' })[key] ?? null,
      personId: async (id) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    }),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (_input, caller) => {
      calls.push({ name, caller });
      return outputs[name] as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  url = await api.listen(0);
});

afterEach(async () => {
  await api.close();
});

async function send(name: HttpActionName, body: unknown, userToken?: string) {
  const res = await fetch(`${url}${ACTIONS[name].path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${TOKEN}`,
      ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> & { error?: { rule?: string } } };
}

describe('sign-in plan item 8: run control and reads read the role table', () => {
  it('switch off: the level check decides and GitHub is never asked for a role', async () => {
    roles = { web: 'read' };
    const r = await send('history', {}, 'ghu_alice');
    expect(r.status).toBe(200);
    expect((r.json.items as unknown[]).length).toBe(2);
    expect(asked).toEqual([{ forgeId: ALICE.id, action: 'history' }]);
    expect(roleReads).toEqual([]);
  });

  it('switch on: a person who reads one app sees that app’s rows only, with no level check', async () => {
    rolesOn = true;
    roles = { web: 'read' };
    const r = await send('history', {}, 'ghu_alice');
    expect(r.status).toBe(200);
    expect(r.json.items).toEqual([expect.objectContaining({ key: 'WEB-1', app: 'web' })]);
    expect(asked).toEqual([]);
    expect(calls[0]?.caller.person).toEqual({ opaqueId: '00000000-0000-4000-8000-000000000077', level: 'propose' });
    expect(calls[0]?.caller.actor).toBe('person:00000000-0000-4000-8000-000000000077@cli');
  });

  it('switch on: a role below the need is refused before any handler runs', async () => {
    rolesOn = true;
    roles = { web: 'triage' };
    const r = await send('kill', { key: 'WEB-1' }, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    expect(calls).toEqual([]);
    roles = { web: 'write' };
    expect((await send('kill', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['kill']);
  });

  it('switch on: the door token alone keeps today’s path (the local stop never waits on GitHub)', async () => {
    rolesOn = true;
    expect((await send('pause', {})).status).toBe(200);
    expect((await send('history', {})).status).toBe(200);
    expect(roleReads).toEqual([]);
    expect(asked).toEqual([{ forgeId: OWNER.id, action: 'history' }]);
  });

  it('switch on: the in-process invoker (MCP) is gated and cut the same way', async () => {
    rolesOn = true;
    roles = { api: 'read' };
    const out = await api.invoker.call('history', {}, { door: 'mcp', user: ALICE });
    expect(out.items.map((i) => i.app)).toEqual(['api']);
    roles = {};
    await expect(api.invoker.call('history', {}, { door: 'mcp', user: ALICE })).rejects.toMatchObject({
      rule: 'role-none',
    });
  });

  it('switch on, GitHub roles unreadable: the owner’s own signed-in stop still goes; anyone else’s is refused', async () => {
    rolesOn = true;
    roles = { control: 'unreadable', web: 'unreadable', api: 'unreadable' };
    expect((await send('pause', {}, 'ghu_owner')).status).toBe(200);
    expect((await send('kill', { key: 'WEB-1' }, 'ghu_owner')).status).toBe(200);
    const r = await send('pause', {}, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-unreadable');
    // Not a stop: refused for the owner too (fail closed).
    expect((await send('history', {}, 'ghu_owner')).json.error?.rule).toBe('role-unreadable');
    expect(calls.map((c) => c.name)).toEqual(['pause', 'kill']);
  });

  it('switch on: the signed-in owner stops an onboarding (an app not yet configured) on the control repository’s admin', async () => {
    rolesOn = true;
    roles = { control: 'admin', web: 'admin', api: 'admin' };
    expect((await send('kill', { key: 'NEW-1' }, 'ghu_owner')).status).toBe(200);
    // Holding every configured app and the control repository's admin: the full view.
    const h = await send('history', {}, 'ghu_owner');
    expect(h.status).toBe(200);
    expect((h.json.items as unknown[]).length).toBe(2);
    // A writer with admin on a configured app gets nothing on it.
    roles = { control: 'write', web: 'admin', api: 'admin' };
    expect((await send('kill', { key: 'NEW-1' }, 'ghu_alice')).json.error?.rule).toBe('role-none');
    expect(calls.map((c) => c.name)).toEqual(['kill', 'history']);
  });

  it('switch on, GitHub hangs: the owner’s own signed-in stop goes after a short wait', async () => {
    rolesOn = true;
    roles = { control: 'hang', web: 'hang', api: 'hang' };
    expect((await send('pause', {}, 'ghu_owner')).status).toBe(200);
    expect((await send('kill', { key: 'WEB-1' }, 'ghu_owner')).status).toBe(200);
    // The user check hangs too: the stop goes as the door token's.
    expect((await send('pause', {}, 'ghu_hang')).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['pause', 'kill', 'pause']);
    expect(calls[0]?.caller.person).toBeUndefined();
  });
});

describe('GitHub sign-in F1: whoami is any verified person’s while the switch is on', () => {
  it('switch off: a person’s whoami keeps the level check', async () => {
    const r = await send('whoami', {}, 'ghu_alice');
    expect(r.status).toBe(200);
    expect(asked).toEqual([{ forgeId: ALICE.id, action: 'whoami' }]);
    expect(roleReads).toEqual([]);
  });

  it('switch on: a person with no role on the control repository reaches whoami, with no level read and no person row', async () => {
    rolesOn = true;
    const r = await send('whoami', {}, 'ghu_alice');
    expect(r.status).toBe(200);
    expect(asked).toEqual([]);
    expect(roleReads).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.caller.user).toEqual(ALICE);
    expect(calls[0]?.caller.person).toBeUndefined();
  });

  it('switch on: the owner keeps the level path, and the door token alone keeps today’s path', async () => {
    rolesOn = true;
    expect((await send('whoami', {}, 'ghu_owner')).status).toBe(200);
    expect((await send('whoami', {})).status).toBe(200);
    expect(asked).toEqual([
      { forgeId: OWNER.id, action: 'whoami' },
      { forgeId: OWNER.id, action: 'whoami' },
    ]);
  });
});
