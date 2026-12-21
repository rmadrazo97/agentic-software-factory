// Sign-in audit SA-1: with `access.fromGitHub` on, asking for work (`request`), retrying and closing an
// item and onboarding a repo are judged by the role table on the app's repository (and, for
// `onboard`, the repository it names), not by a level on the control repository. With the switch
// off (the default) the level check decides, as before, and GitHub is never asked for a role.
import {
  ACTIONS,
  type GitHubRole,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  TEAM_CHAT_ACTIONS,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from './context.js';
import { createHttpApi, type HttpApi } from './http.js';
import { createRoleGate } from './people/role-gate.js';

const TOKEN = 'T'.repeat(48);
const TEAM_TOKEN = 'M'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const ALICE = { login: 'alice', id: 77 };
const ALICE_PERSON = '00000000-0000-4000-8000-000000000077';
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let api: HttpApi;
let url: string;
let rolesOn: boolean;
/** Alice's role per repository name (`control` is the control repository). */
let roles: Record<string, GitHubRole | null | 'unreadable'>;
let roleReads: string[];
let asked: { forgeId: number; action: string }[];
let calls: { name: string; input: unknown; caller: Caller }[];

const outputs: { [N in HttpActionName]?: unknown } = {
  request: { key: 'WEB-9', state: 'created' },
  retry: { key: 'WEB-1', state: 'created' },
  close: { key: 'WEB-1', state: 'cancelled', reason: 'wrong' },
  onboard: { key: 'NEW-1', state: 'triaged' },
};

beforeEach(async () => {
  rolesOn = false;
  roles = {};
  roleReads = [];
  asked = [];
  calls = [];
  api = createHttpApi({
    apiToken: TOKEN,
    slackTeamApiToken: TEAM_TOKEN,
    owner: OWNER,
    log: quiet,
    verifyUser: async (t) => {
      if (t === 'ghu_alice') return ALICE;
      throw Object.assign(new Error('bad'), { code: 'bad-token' });
    },
    // The level check as decision 60 has it: a writer of the control repository is Build, whatever
    // they hold on the app's repository.
    authorizeCall: async (who, action) => {
      asked.push({ forgeId: who.forgeId, action });
      if (who.forgeId === OWNER.id) return { ok: true, person: null };
      return roles.control === 'write'
        ? { ok: true, person: { opaqueId: ALICE_PERSON, level: 'build' } }
        : { ok: false, rule: 'not-a-member' };
    },
    rolesOn: () => rolesOn,
    roleGate: createRoleGate({
      reader: {
        async roleFor(_id, repo) {
          roleReads.push(repo.name);
          const r = roles[repo.name];
          if (r === 'unreadable') return { kind: 'unreadable' };
          return r ? { kind: 'role', role: r } : { kind: 'none' };
        },
      },
      apps: () => ({ web: { repo: { owner: 'acme', name: 'web' } }, api: { repo: { owner: 'acme', name: 'api' } } }),
      controlRepo: { owner: 'acme', name: 'control' },
      ownerId: OWNER.id,
      itemApp: async (key) => ({ 'WEB-1': 'web', 'API-1': 'api' })[key] ?? null,
      personId: async (id) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    }),
    team: {
      resolve: async (chatUser) => (chatUser === 'TAB1:UAB1' ? { person: ALICE_PERSON, forgeId: ALICE.id } : null),
      userOf: () => null,
      soleApp: () => null,
      status: async () => ({ kind: 'factory', health: 'ok', items: [] }) as never,
      needsYou: async () => ({ rows: [] }) as never,
    },
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (input, caller) => {
      calls.push({ name, input, caller });
      return outputs[name] as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  url = await api.listen(0);
});

afterEach(async () => {
  await api.close();
});

async function post(path: string, token: string, body: unknown, userToken?: string) {
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> & { error?: { rule?: string } } };
}

const send = (name: HttpActionName, body: unknown, userToken?: string) =>
  post(ACTIONS[name].path as string, TOKEN, body, userToken);

const ONBOARD = { repo: 'https://github.com/acme/shop', name: 'shop' };

describe('sign-in audit SA-1: request, retry, close and onboard read the role table', () => {
  it('switch off: the level check decides, as before, and GitHub is never asked for a role', async () => {
    roles = { control: 'write' };
    expect((await send('retry', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(200);
    expect((await send('request', { app: 'web', text: 'a button' }, 'ghu_alice')).status).toBe(200);
    expect(asked.map((a) => a.action)).toEqual(['retry', 'request']);
    expect(roleReads).toEqual([]);
  });

  it('switch on: a control-repository writer with no role on the app cannot retry or close its items', async () => {
    rolesOn = true;
    roles = { control: 'write' };
    for (const [name, body] of [
      ['retry', { key: 'WEB-1' }],
      ['close', { key: 'WEB-1', reason: 'wrong' }],
    ] as const) {
      const r = await send(name, body, 'ghu_alice');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-none');
    }
    expect(calls).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('switch on: retry and close need write on the item’s app, and act as that person', async () => {
    rolesOn = true;
    roles = { web: 'triage' };
    const low = await send('retry', { key: 'WEB-1' }, 'ghu_alice');
    expect(low.status).toBe(422);
    expect(low.json.error?.rule).toBe('role-too-low');
    roles = { web: 'write' };
    expect((await send('retry', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(200);
    expect((await send('close', { key: 'WEB-1', reason: 'wrong' }, 'ghu_alice')).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['retry', 'close']);
    expect(calls[0]?.caller.person).toEqual({ opaqueId: ALICE_PERSON, level: 'build' });
    expect(calls[0]?.caller.actor).toBe(`person:${ALICE_PERSON}@cli`);
    // The write of one app is not another's.
    const other = await send('retry', { key: 'API-1' }, 'ghu_alice');
    expect(other.json.error?.rule).toBe('role-none');
  });

  it('switch on: asking for work needs triage on that app; read alone (a public repository’s) is refused', async () => {
    rolesOn = true;
    roles = { control: 'write', web: 'read' };
    const r = await send('request', { app: 'web', text: 'a button' }, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    roles = { web: 'triage' };
    expect((await send('request', { app: 'web', text: 'a button' }, 'ghu_alice')).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['request']);
    expect(calls[0]?.caller.person).toEqual({ opaqueId: ALICE_PERSON, level: 'propose' });
    expect(asked).toEqual([]);
  });

  it('switch on: GitHub roles unreadable refuse a request (fail closed)', async () => {
    rolesOn = true;
    roles = { web: 'unreadable' };
    const r = await send('request', { app: 'web', text: 'a button' }, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-unreadable');
    expect(calls).toEqual([]);
  });

  it('switch on: onboarding needs write on the control repository and admin on the repository it names', async () => {
    rolesOn = true;
    roles = { control: 'write' };
    const none = await send('onboard', ONBOARD, 'ghu_alice');
    expect(none.json.error?.rule).toBe('role-none');
    roles = { control: 'write', shop: 'write' };
    const low = await send('onboard', ONBOARD, 'ghu_alice');
    expect(low.json.error?.rule).toBe('role-too-low');
    roles = { control: 'read', shop: 'admin' };
    expect((await send('onboard', ONBOARD, 'ghu_alice')).json.error?.rule).toBe('role-too-low');
    roles = { control: 'write', shop: 'admin' };
    expect((await send('onboard', ONBOARD, 'ghu_alice')).status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['onboard']);
    expect(roleReads).toContain('shop');
  });

  it('switch on: the door token alone keeps today’s path (the owner’s own terminal)', async () => {
    rolesOn = true;
    expect((await send('retry', { key: 'WEB-1' })).status).toBe(200);
    expect(roleReads).toEqual([]);
    expect(asked).toEqual([{ forgeId: OWNER.id, action: 'retry' }]);
  });

  it('switch on: a team chat request is judged on the named app’s repository', async () => {
    rolesOn = true;
    const path = TEAM_CHAT_ACTIONS.request.path;
    roles = { control: 'write' };
    const r = await post(path, TEAM_TOKEN, { chatUser: 'TAB1:UAB1', app: 'web', text: 'a button' });
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-none');
    expect(asked).toEqual([]);
    roles = { web: 'triage' };
    const ok = await post(path, TEAM_TOKEN, { chatUser: 'TAB1:UAB1', app: 'web', text: 'a button' });
    expect(ok.status).toBe(200);
    expect(calls.map((c) => c.name)).toEqual(['request']);
    expect(calls[0]?.input).toEqual({ app: 'web', text: 'a button' });
  });
});
