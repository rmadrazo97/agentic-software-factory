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
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceContext, type ServiceLogger } from './context.js';
import { createHttpApi, type HttpApi } from './http.js';
import { createRoleGate } from './people/role-gate.js';
import type { RoleGateRefused } from './people/role-refusal.js';
import { whoamiAction } from './people/whoami-roles.js';

const TOKEN = 'T'.repeat(48);
const CONSOLE_TOKEN = 'C'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const ALICE = { login: 'alice', id: 77 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const T = '2026-12-21T10:00:00.000Z';

let api: HttpApi;
let url: string;
let rolesOn: boolean;
let roles: Record<string, GitHubRole | null | 'unreadable' | 'hang'>;
let roleReads: string[];
/** Each role read's repository and whether it may use the 60 s cache. */
let readModes: { repo: string; cached: boolean }[];
let asked: { forgeId: number; action: string }[];
let calls: { name: string; caller: Caller }[];
/** SA-7: what the gate handed to `onRoleRefused`, and whether the hook fails. */
let refused: RoleGateRefused[];
let refusedFails: boolean;
/** Decision 60's level refuses everyone but the owner (no role on the control repository). */
let levelRefuses: boolean;
/** The persons the gate made an opaque ID for. */
let personsMade: number[];
/** The service log's warnings. */
let warned: { event: string; rule?: unknown }[];

const outputs: { [N in HttpActionName]?: ActionOutput<N> } = {
  request: { key: 'WEB-2', state: 'created' },
  retry: { key: 'WEB-1', state: 'created' },
  close: { key: 'WEB-1', state: 'cancelled', reason: 'wrong' },
  onboard: { key: 'NEW-2', state: 'triaged' },
  pause: { paused: true },
  kill: { cancelled: [], paused: false, killedLiveStep: false },
  history: {
    items: [
      { key: 'WEB-1', app: 'web', title: null, state: 'merged', reason: null, actor: null, at: T, prUrl: null },
      { key: 'API-1', app: 'api', title: null, state: 'merged', reason: null, actor: null, at: T, prUrl: null },
    ],
    next: null,
  },
};

/** What `whoami`'s real handler reads: the switch, two apps, and GitHub's answers from `roles`. */
const whoamiCtx = () =>
  ({
    factory: {
      current: () => ({
        apps: { web: { repo: { owner: 'acme', name: 'web' } }, api: { repo: { owner: 'acme', name: 'api' } } },
        policy: { decisionDoors: ['cli'], ...(rolesOn ? { access: { fromGitHub: true } } : {}) },
      }),
    },
    config: { controlRepo: { owner: 'acme', name: 'control' }, owner: OWNER },
    clock: { now: () => new Date(T) },
    log: quiet,
    forge: {
      permission: async (repo: { name: string }) => {
        roleReads.push(repo.name);
        const r = roles[repo.name];
        if (r === 'unreadable') throw new Error('down');
        return { permission: r ? 'read' : 'none', roleName: r ?? null };
      },
    },
  }) as unknown as ServiceContext;

beforeEach(async () => {
  rolesOn = false;
  roles = {};
  roleReads = [];
  readModes = [];
  asked = [];
  calls = [];
  refused = [];
  refusedFails = false;
  levelRefuses = false;
  personsMade = [];
  warned = [];
  api = createHttpApi({
    apiToken: TOKEN,
    consoleApiToken: CONSOLE_TOKEN,
    onRoleRefused: async (r) => {
      refused.push(r);
      if (refusedFails) throw new Error('log down');
    },
    owner: OWNER,
    log: { ...quiet, warn: (event, fields) => warned.push({ event, ...(fields?.rule ? { rule: fields.rule } : {}) }) },
    verifyUser: async (t) => {
      if (t === 'ghu_hang') return new Promise(() => {});
      if (t === 'ghu_alice') return ALICE;
      if (t === 'ghu_owner') return OWNER;
      throw Object.assign(new Error('bad'), { code: 'bad-token' });
    },
    authorizeCall: async (who, action) => {
      asked.push({ forgeId: who.forgeId, action });
      if (levelRefuses && who.forgeId !== OWNER.id) return { ok: false, rule: 'not-a-member' };
      return { ok: true, person: null };
    },
    rolesOn: () => rolesOn,
    ownerStopRoleWaitMs: 50,
    roleGate: createRoleGate({
      reader: {
        async roleFor(_id, repo, opts) {
          roleReads.push(repo.name);
          readModes.push({ repo: repo.name, cached: opts?.cached === true });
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
      personId: async (id) => {
        personsMade.push(id);
        return `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
      },
    }),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (_input, caller) => {
      calls.push({ name, caller });
      if (name === 'whoami') return (await whoamiAction(whoamiCtx(), {}, caller)) as never;
      return outputs[name] as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  url = await api.listen(0);
});

afterEach(async () => {
  await api.close();
});

async function send(name: HttpActionName, body: unknown, userToken?: string, token = TOKEN) {
  const res = await fetch(`${url}${ACTIONS[name].path}`, {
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

  it('switch on: the CLI token’s stops go through with no role read, whatever GitHub would say of the owner', async () => {
    rolesOn = true;
    for (const control of ['write', null, 'unreadable', 'hang'] as const) {
      roles = { control, web: control };
      for (const body of [{ key: 'WEB-1' }, { app: 'web' }, { all: true }]) {
        expect((await send('kill', body)).status).toBe(200);
      }
      expect((await send('pause', {})).status).toBe(200);
    }
    expect(calls).toHaveLength(16);
    expect(calls.every((c) => c.caller.actor === `owner:${OWNER.id}@cli` && c.caller.user === undefined)).toBe(true);
    expect(roleReads).toEqual([]);
    expect(asked).toEqual([]);
  });

  describe('switch on: a role too low for a stop, or none, on the control repository', () => {
    const STOPS = [
      ['kill', { all: true }],
      ['kill', { app: 'web' }],
      ['kill', { key: 'WEB-1' }],
      ['pause', {}],
    ] as const;

    it.each(['write', 'read', null] as const)(
      '%s: the owner’s own signed-in stop goes, as the door token’s',
      async (r) => {
        rolesOn = true;
        roles = { control: r };
        for (const [name, body] of STOPS) {
          expect((await send(name, body, 'ghu_owner')).status, JSON.stringify(body)).toBe(200);
        }
        expect(calls.map((c) => [c.name, c.caller.actor, c.caller.person])).toEqual(
          STOPS.map(([name]) => [name, `owner:${OWNER.id}@cli`, undefined]),
        );
        expect(warned.map((w) => w.event)).toEqual(Array(4).fill('http.role_refused_stop'));
        expect(warned[0]?.rule).toBe(r === null ? 'role-none' : 'role-too-low');
        // It went through: no `decision.refused` row.
        expect(refused).toEqual([]);
        // Not a stop: `resume` stays gated for the owner.
        expect((await send('resume', {}, 'ghu_owner')).status).toBe(422);
      },
    );

    it.each(['write', 'read', null] as const)(
      '%s: anyone else’s stop is refused, and so is the owner’s on the console',
      async (r) => {
        rolesOn = true;
        roles = { control: r };
        for (const [name, body] of STOPS) {
          for (const [user, token] of [
            ['ghu_alice', TOKEN],
            ['ghu_alice', CONSOLE_TOKEN],
            ['ghu_owner', CONSOLE_TOKEN],
          ] as const) {
            const out = await send(name, body, user, token);
            expect(out.status, `${user} ${JSON.stringify(body)}`).toBe(422);
            expect(out.json.error?.rule).toMatch(/^role-(none|too-low)$/);
          }
        }
        expect(calls).toEqual([]);
        expect(warned).toEqual([]);
        expect(refused).toHaveLength(12);
      },
    );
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

// The switch-on sweep: `request`, `retry`, `close` and `onboard` left decision 60's level, which
// reads the control repository's legacy permission (`read` for any account on a public repository)
// and opens every app to a control-repository writer.
describe('switch-on sweep: request, retry, close and onboard read the role table', () => {
  const ONBOARD = { repo: 'https://github.com/acme/new', name: 'newapp' };

  it('switch off: the level check decides and GitHub is never asked for a role', async () => {
    roles = { control: 'write', web: 'write' };
    expect((await send('request', { app: 'web', text: 'Add a flag' }, 'ghu_alice')).status).toBe(200);
    expect((await send('retry', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(200);
    expect((await send('close', { key: 'WEB-1', reason: 'wrong' }, 'ghu_alice')).status).toBe(200);
    expect((await send('onboard', ONBOARD, 'ghu_alice')).status).toBe(200);
    expect(asked.map((a) => a.action)).toEqual(['request', 'retry', 'close', 'onboard']);
    expect(roleReads).toEqual([]);
  });

  it('switch on: request needs triage on the app’s repository, read live; a control-repository role opens no app', async () => {
    rolesOn = true;
    // A public repository's `read` for any account reaches the gate as no role (`roleName` null).
    roles = { control: 'write', web: null };
    const none = await send('request', { app: 'web', text: 'Add a flag' }, 'ghu_alice');
    expect(none.status).toBe(422);
    expect(none.json.error?.rule).toBe('role-none');
    roles = { control: 'admin', web: 'read' };
    expect((await send('request', { app: 'web', text: 'Add a flag' }, 'ghu_alice')).json.error?.rule).toBe(
      'role-too-low',
    );
    expect(calls).toEqual([]);
    roles = { web: 'triage' };
    readModes = [];
    expect((await send('request', { app: 'web', text: 'Add a flag' }, 'ghu_alice')).status).toBe(200);
    expect(readModes).toEqual([{ repo: 'web', cached: false }]);
    expect(calls[0]?.caller.person).toEqual({ opaqueId: '00000000-0000-4000-8000-000000000077', level: 'propose' });
    expect(asked).toEqual([]);
  });

  it('switch on: retry and close need write on the item’s app’s repository, read live', async () => {
    rolesOn = true;
    roles = { control: 'admin', web: 'triage', api: 'write' };
    for (const [name, body] of [
      ['retry', { key: 'WEB-1' }],
      ['close', { key: 'WEB-1', reason: 'wrong' }],
    ] as const) {
      const r = await send(name, body, 'ghu_alice');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-too-low');
    }
    expect(calls).toEqual([]);
    roles = { web: 'write' };
    readModes = [];
    expect((await send('retry', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(200);
    expect((await send('close', { key: 'WEB-1', reason: 'wrong' }, 'ghu_alice')).status).toBe(200);
    expect(readModes).toEqual([
      { repo: 'web', cached: false },
      { repo: 'web', cached: false },
    ]);
    expect(calls.map((c) => [c.name, c.caller.person?.level])).toEqual([
      ['retry', 'build'],
      ['close', 'build'],
    ]);
    expect((await send('retry', { key: 'NOPE-9' }, 'ghu_alice')).json.error?.rule).toBe('role-none');
    expect(asked).toEqual([]);
  });

  it('switch on: a control-repository writer with no role on the item’s app cannot retry or close it', async () => {
    rolesOn = true;
    roles = { control: 'write', web: null };
    for (const [name, body] of [
      ['retry', { key: 'WEB-1' }],
      ['close', { key: 'WEB-1', reason: 'wrong' }],
    ] as const) {
      const r = await send(name, body, 'ghu_alice');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-none');
    }
    expect(roleReads).toEqual(['web', 'web']);
    expect(calls).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('switch on: a role GitHub cannot read refuses request, retry and close (fail closed)', async () => {
    rolesOn = true;
    roles = { control: 'admin', web: 'unreadable' };
    for (const [name, body] of [
      ['request', { app: 'web', text: 'Add a flag' }],
      ['retry', { key: 'WEB-1' }],
      ['close', { key: 'WEB-1', reason: 'wrong' }],
    ] as const) {
      const r = await send(name, body, 'ghu_alice');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-unreadable');
    }
    expect(calls).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('switch on: onboard stays the owner’s, on the control repository’s write; the named repository is not read', async () => {
    rolesOn = true;
    roles = { control: 'admin', new: 'admin' };
    const r = await send('onboard', ONBOARD, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    expect(roleReads).toEqual([]);
    readModes = [];
    expect((await send('onboard', ONBOARD, 'ghu_owner')).status).toBe(200);
    expect(readModes).toEqual([{ repo: 'control', cached: false }]);
    expect(calls[0]?.caller.person?.level).toBe('ship');
    roles = { control: 'read' };
    expect((await send('onboard', ONBOARD, 'ghu_owner')).json.error?.rule).toBe('role-too-low');
    roles = { control: 'unreadable' };
    expect((await send('onboard', ONBOARD, 'ghu_owner')).json.error?.rule).toBe('role-unreadable');
    expect(asked).toEqual([]);
  });

  it('switch on: the door token alone keeps today’s path for these actions', async () => {
    rolesOn = true;
    expect((await send('request', { app: 'web', text: 'Add a flag' })).status).toBe(200);
    expect((await send('retry', { key: 'WEB-1' })).status).toBe(200);
    expect((await send('close', { key: 'WEB-1', reason: 'wrong' })).status).toBe(200);
    expect((await send('onboard', ONBOARD)).status).toBe(200);
    expect(roleReads).toEqual([]);
    expect(asked).toEqual([
      { forgeId: OWNER.id, action: 'request' },
      { forgeId: OWNER.id, action: 'retry' },
      { forgeId: OWNER.id, action: 'close' },
      { forgeId: OWNER.id, action: 'onboard' },
    ]);
  });

  it('switch on: retrying an onboarding (its app not yet configured) needs admin on the control repository', async () => {
    rolesOn = true;
    roles = { control: 'admin' };
    expect((await send('retry', { key: 'NEW-1' }, 'ghu_owner')).status).toBe(200);
    expect(calls.map((c) => [c.name, c.caller.person?.level])).toEqual([['retry', 'ship']]);
    // The owner's own onboarding needs only the control repository's write; its retry needs admin.
    roles = { control: 'write' };
    expect((await send('retry', { key: 'NEW-1' }, 'ghu_owner')).json.error?.rule).toBe('role-none');
    expect((await send('retry', { key: 'NEW-1' }, 'ghu_alice')).json.error?.rule).toBe('role-none');
    expect(calls).toHaveLength(1);
    expect(asked).toEqual([]);
  });
});

describe('SA-7: a gate refusal is handed on for its run-log row (owner decision D3)', () => {
  it('a console pause by a writer: refused as before, with the control role it was judged on', async () => {
    rolesOn = true;
    roles = { control: 'write' };
    const r = await send('pause', {}, 'ghu_alice', CONSOLE_TOKEN);
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    expect(calls).toEqual([]);
    expect(refused).toEqual([
      {
        forgeId: ALICE.id,
        action: 'pause',
        input: {},
        door: 'console',
        refusal: expect.objectContaining({ rule: 'role-too-low' }),
        judged: { scope: 'control', role: 'write' },
      },
    ]);
  });

  it('a CLI kill of one item: the item’s app and role', async () => {
    rolesOn = true;
    roles = { web: 'triage' };
    expect((await send('kill', { key: 'WEB-1' }, 'ghu_alice')).status).toBe(422);
    expect(refused).toEqual([
      expect.objectContaining({
        action: 'kill',
        input: { key: 'WEB-1' },
        door: 'cli',
        judged: { scope: 'app', app: 'web', role: 'triage' },
      }),
    ]);
  });

  it('a failing hook changes nothing: the same refusal, no handler run', async () => {
    rolesOn = true;
    refusedFails = true;
    roles = { control: 'write' };
    const r = await send('pause', {}, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    expect(refused).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it('nothing is handed on with the switch off, for a pass, or for the owner’s stop that went ahead', async () => {
    roles = { control: 'write' };
    expect((await send('pause', {}, 'ghu_alice')).status).toBe(200);
    rolesOn = true;
    roles = { control: 'maintain' };
    expect((await send('pause', {}, 'ghu_alice')).status).toBe(200);
    roles = { control: 'unreadable', web: 'unreadable', api: 'unreadable' };
    expect((await send('pause', {}, 'ghu_owner')).status).toBe(200);
    expect(refused).toEqual([]);
  });
});

describe('GitHub sign-in F1: while the switch is on, whoami answers any verified person', () => {
  beforeEach(() => {
    levelRefuses = true;
  });

  it('switch off: the level check decides, as before, and GitHub is never asked for a role', async () => {
    roles = { web: 'write' };
    const r = await send('whoami', {}, 'ghu_alice');
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('not-a-member');
    const owner = await send('whoami', {}, 'ghu_owner');
    expect(Object.hasOwn(owner.json, 'roles')).toBe(false);
    expect(asked.map((a) => a.forgeId)).toEqual([ALICE.id, OWNER.id]);
    expect(roleReads).toEqual([]);
  });

  it.each([
    ['CLI', TOKEN],
    ['console', CONSOLE_TOKEN],
  ])('switch on, %s: a role on one app’s repository only is answered with that role', async (_door, token) => {
    rolesOn = true;
    roles = { web: 'write' };
    const r = await send('whoami', {}, 'ghu_alice', token);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ login: 'alice', level: null, owner: false, canDecide: false, canAct: false });
    expect(r.json.roles).toEqual({ factory: null, apps: [{ app: 'web', role: 'write' }] });
    // No level read, and no opaque ID made for the person.
    expect(asked).toEqual([]);
    expect(personsMade).toEqual([]);
    expect(calls[0]?.caller.person).toBeUndefined();
  });

  it('switch on: a signed-in stranger is answered, and told no app’s name', async () => {
    rolesOn = true;
    const r = await send('whoami', {}, 'ghu_alice', CONSOLE_TOKEN);
    expect(r.status).toBe(200);
    expect(r.json.roles).toEqual({ factory: null, apps: [] });
    expect(JSON.stringify(r.json)).not.toMatch(/web|api|acme/);
    // On the CLI only `whoami` opens: what the stranger may read stays the role gate's.
    expect((await send('config', {}, 'ghu_alice')).json.error?.rule).toBe('role-none');
  });

  it.each([
    ['a role on one app only', { web: 'write' }],
    ['no role anywhere', {}],
    ['roles GitHub cannot read', { control: 'unreadable' }],
  ] as const)(
    'switch on, console: config answers a signed-in person with %s; its refresh stays the role gate’s',
    async (_who, held) => {
      rolesOn = true;
      roles = { ...held };
      await send('config', {}, 'ghu_alice', CONSOLE_TOKEN);
      expect(calls.map((c) => c.name)).toEqual(['config']);
      expect(calls[0]?.caller.person).toBeUndefined();
      expect([roleReads, asked, personsMade]).toEqual([[], [], []]);
      const r = await send('config', { refresh: true }, 'ghu_alice', CONSOLE_TOKEN);
      expect(r.json.error?.rule).toMatch(/^role-(none|unreadable)$/);
      expect(calls).toHaveLength(1);
    },
  );

  it('switch off, console: config for a signed-in person is the level check’s, as before', async () => {
    expect((await send('config', {}, 'ghu_alice', CONSOLE_TOKEN)).json.error?.rule).toBe('not-a-member');
    expect(asked).toEqual([{ forgeId: ALICE.id, action: 'config' }]);
  });

  it('switch on, nobody signed in: both doors’ tokens still reach whoami and config, and no role is read', async () => {
    rolesOn = true;
    roles = { control: 'admin', web: 'admin' };
    for (const [token, login] of [
      [TOKEN, 'octo'],
      [CONSOLE_TOKEN, null],
    ] as const) {
      const r = await send('whoami', {}, undefined, token);
      expect(r.status).toBe(200);
      expect(r.json.login).toBe(login);
      expect(r.json.roles).toEqual({ factory: null, apps: [] });
      await send('config', {}, undefined, token);
    }
    expect(calls.map((c) => c.name)).toEqual(['whoami', 'config', 'whoami', 'config']);
    expect(roleReads).toEqual([]);
  });

  it('switch on: the signed-in owner keeps the level path, and sees their own roles', async () => {
    rolesOn = true;
    roles = { control: 'admin', api: 'admin' };
    const r = await send('whoami', {}, 'ghu_owner');
    expect(r.json).toMatchObject({ owner: true, canDecide: true, canAct: true });
    expect(r.json.roles).toEqual({ factory: 'admin', apps: [{ app: 'api', role: 'admin' }] });
    expect(asked).toEqual([{ forgeId: OWNER.id, action: 'whoami' }]);
  });
});
