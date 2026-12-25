// v1.x CHT (wave 2 wiring): the team routes' guards (inv CHT-1, CHT-5) and the service-side link
// ports. The team routes exist only when the chat door is on (X-1); only the `slack` door's token
// reaches them; a call carries no user token; an unlinked chat account reaches no handler
// (`forbidden`, `unlinked`); a linked one acts at its own person's level, as that person; without
// the person check wired a team call is refused, never the owner's. A person reads their own items only.
import { ACTIONS, ApiError, HTTP_ACTION_NAMES, type HttpActionName, type Run, type WorkItem } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from '../context.js';
import { createHttpApi, type DoorAuthorization, type HttpApi, type TeamChatRouteOptions } from '../http.js';
import { isMemberFor, LinkedLogins, linkActionsFor, teamRoutesFor } from './chat-link.js';
import { createRoleGate, type RoleGate } from './role-gate.js';
import type { RoleGateRefused } from './role-refusal.js';

const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
/** fix-cht-shd: the team door's own token (team routes and link actions only). */
const TEAM_TOKEN = 'M'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const ALICE = { person: '00000000-0000-4000-8000-0000000000a1', forgeId: 3201 };
const LINKED = 'T0TEAM001:U0ALICE01';

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

function team(over: Partial<TeamChatRouteOptions> = {}): TeamChatRouteOptions {
  return {
    resolve: async (chatUser) => (chatUser === LINKED ? ALICE : null),
    userOf: () => null,
    soleApp: () => 'my-app',
    status: async () => ({ kind: 'mine', items: [] }),
    needsYou: async () => ({ items: [] }),
    ...over,
  };
}

async function start(o: {
  team?: TeamChatRouteOptions;
  authorize?: (who: { forgeId: number; ownerToken: boolean }, action: HttpActionName) => Promise<DoorAuthorization>;
  link?: boolean;
  /** The switch-on sweep: this role gate, with `access.fromGitHub` on unless `rolesOn` is false. */
  roleGate?: RoleGate;
  rolesOn?: boolean;
  /** SA-7: the role gate's refusals handed on for their run-log row. */
  onRoleRefused?: (r: RoleGateRefused) => Promise<void>;
}) {
  const calls: { name: string; caller: Caller; input: unknown }[] = [];
  api = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    slackTeamApiToken: TEAM_TOKEN,
    owner: OWNER,
    log: quiet,
    ...(o.team ? { team: o.team } : {}),
    ...(o.link
      ? {
          optional: {
            chatWhoami: async () => ({ linked: true }),
            chatLinkCode: async () => ({ code: 'ABCDE-FGHJK', expiresAt: new Date(0).toISOString() }),
            chatUnlink: async () => ({ unlinked: true }),
          },
        }
      : {}),
    ...(o.authorize ? { authorizeCall: o.authorize } : {}),
    ...(o.roleGate ? { roleGate: o.roleGate, rolesOn: () => o.rolesOn !== false } : {}),
    ...(o.onRoleRefused ? { onRoleRefused: o.onRoleRefused } : {}),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (input, caller) => {
      calls.push({ name, caller, input });
      return (name === 'request' ? { key: 'GH-1', state: 'created' } : {}) as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  const url = await api.listen(0);
  const post = async (path: string, body: unknown, token = TEAM_TOKEN, extra: Record<string, string> = {}) => {
    const r = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...extra },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> & { error?: { rule?: string } } };
  };
  return { calls, post };
}

const asPerson = async (who: { forgeId: number }): Promise<DoorAuthorization> =>
  who.forgeId === ALICE.forgeId
    ? { ok: true, person: { opaqueId: ALICE.person, level: 'propose' } }
    : { ok: false, rule: 'not-a-member' };

describe('CHT team routes (http)', () => {
  it('off (X-1): without the chat door no team route is bound', async () => {
    const { post } = await start({ authorize: asPerson });
    // The DM door's token: no route. The team door's token is not even honoured while the door is off.
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' }, SLACK_TOKEN)).status).toBe(404);
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' })).status).toBe(401);
  });

  it('a linked person requests as themselves, at their own level; `app` absent is the one app', async () => {
    const { calls, post } = await start({ team: team(), authorize: asPerson });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'Add a flag' });
    expect(r).toMatchObject({ status: 200, json: { key: 'GH-1' } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toEqual({ app: 'my-app', text: 'Add a flag' });
    expect(calls[0]?.caller.person).toEqual({ opaqueId: ALICE.person, level: 'propose' });
    expect(calls[0]?.caller.actor).toBe(`person:${ALICE.person}@slack`);
  });

  it('CHT-1: an unlinked chat account reaches no handler; the CLI token holds no team route; no user token', async () => {
    const { calls, post } = await start({ team: team(), authorize: asPerson });
    const unlinked = await post('/v1/chat/request', { chatUser: 'T0TEAM001:U0STRANGE', text: 'x' });
    expect(unlinked.status).toBe(403);
    expect(unlinked.json.error?.rule).toBe('unlinked');
    const cli = await post('/v1/chat/status', { chatUser: LINKED }, TOKEN);
    expect(cli.status).toBe(403);
    expect(cli.json.error?.rule).toBe('door');
    const withUser = await post('/v1/chat/status', { chatUser: LINKED }, TEAM_TOKEN, { 'x-asf-user-token': 'ghu_x' });
    expect(withUser.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("fix-cht-shd (security w23 #3): the team door's token reaches its own routes only; the owner's DM token none of them", async () => {
    const { calls, post } = await start({ team: team(), authorize: asPerson, link: true });
    // The team token: every catalogue action (owner actions included) is refused before any handler.
    for (const name of HTTP_ACTION_NAMES) {
      const r = await post(ACTIONS[name].path as string, {});
      expect([name, r.status, r.json.error?.rule]).toEqual([name, 403, 'door']);
    }
    expect(calls).toHaveLength(0);
    // …and it does reach the team routes and the three link actions.
    expect((await post('/v1/chat/status', { chatUser: LINKED })).status).toBe(200);
    expect((await post('/v1/chat/whoami', { chatUser: LINKED })).json).toEqual({ linked: true });
    expect((await post('/v1/chat/unlink', { chatUser: LINKED })).json).toEqual({ unlinked: true });
    // The owner's pinned DM door token (acts as the owner) reaches no team route and no link action.
    for (const path of ['/v1/chat/request', '/v1/chat/status', '/v1/chat/whoami', '/v1/chat/unlink']) {
      const r = await post(path, { chatUser: LINKED, text: 'x' }, SLACK_TOKEN);
      expect([path, r.status, r.json.error?.rule]).toEqual([path, 403, 'door']);
    }
    expect(calls).toHaveLength(0);
  });

  it('fix-cht-shd: the team token must be its own, and it is not honoured while the team routes are off', async () => {
    expect(() =>
      createHttpApi({
        apiToken: TOKEN,
        slackApiToken: SLACK_TOKEN,
        slackTeamApiToken: SLACK_TOKEN,
        team: team(),
        owner: OWNER,
        log: quiet,
      }),
    ).toThrow(/own API token/);
    const { post } = await start({ authorize: asPerson });
    expect((await post('/v1/status', {})).status).toBe(401);
  });

  it("the person check is not optional: unwired, a team call is refused (never the owner's)", async () => {
    const { calls, post } = await start({ team: team() });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'x' });
    expect(r.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it('a linked person who lost their level is refused at that level, read now', async () => {
    const { calls, post } = await start({
      team: team(),
      authorize: async () => ({ ok: false, rule: 'level-too-low' }),
    });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'x' });
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('level-too-low');
    expect(calls).toHaveLength(0);
  });

  it('several apps and no `app`: refused app-needed; team `ask` needs ask on and a known login', async () => {
    const { post } = await start({ team: team({ soleApp: () => null }), authorize: asPerson });
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' })).json.error?.rule).toBe('app-needed');
    expect((await post('/v1/chat/ask', { chatUser: LINKED, question: 'why?' })).json.error?.rule).toBe('not-enabled');
  });
});

describe('the switch-on sweep: a team request reads the GitHub role on the app’s repository', () => {
  /** A role gate over two apps; `roles` by repository name, `reads` records each read and its mode. */
  function gate(roles: Record<string, 'read' | 'triage' | 'write' | null>) {
    const reads: { repo: string; cached: boolean }[] = [];
    const g = createRoleGate({
      reader: {
        async roleFor(_id, repo, opts) {
          reads.push({ repo: repo.name, cached: opts?.cached === true });
          const r = roles[repo.name] ?? null;
          return r ? { kind: 'role', role: r } : { kind: 'none' };
        },
      },
      apps: () => ({
        'my-app': { repo: { owner: 'acme', name: 'my-app' } },
        other: { repo: { owner: 'acme', name: 'other' } },
      }),
      controlRepo: { owner: 'acme', name: 'control' },
      ownerId: OWNER.id,
      itemApp: async () => null,
      personId: async () => ALICE.person,
    });
    return { g, reads };
  }
  const levelAsked: HttpActionName[] = [];
  const level = async (_who: unknown, action: HttpActionName): Promise<DoorAuthorization> => {
    levelAsked.push(action);
    return { ok: true, person: { opaqueId: ALICE.person, level: 'propose' } };
  };

  it('switch off with the gate wired: the level check decides and no role is read', async () => {
    levelAsked.length = 0;
    const { g, reads } = gate({ 'my-app': null });
    const { calls, post } = await start({ team: team(), authorize: level, roleGate: g, rolesOn: false });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'Add a flag' });
    expect(r).toMatchObject({ status: 200, json: { key: 'GH-1' } });
    expect(calls[0]?.input).toEqual({ app: 'my-app', text: 'Add a flag' });
    expect(levelAsked).toEqual(['request']);
    expect(reads).toEqual([]);
  });

  it('triage on the app’s repository: requests, read live, with no level check', async () => {
    levelAsked.length = 0;
    const { g, reads } = gate({ 'my-app': 'triage' });
    const { calls, post } = await start({ team: team(), authorize: level, roleGate: g });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'Add a flag' });
    expect(r).toMatchObject({ status: 200, json: { key: 'GH-1' } });
    expect(calls[0]?.input).toEqual({ app: 'my-app', text: 'Add a flag' });
    expect(calls[0]?.caller.person).toEqual({ opaqueId: ALICE.person, level: 'propose' });
    expect(reads).toEqual([{ repo: 'my-app', cached: false }]);
    expect(levelAsked).toEqual([]);
  });

  it('no role on the app named (a public repository’s reader, a control-repository writer) is refused', async () => {
    const { g } = gate({ control: 'write', 'my-app': 'triage', other: null });
    const { calls, post } = await start({ team: team(), authorize: level, roleGate: g });
    const r = await post('/v1/chat/request', { chatUser: LINKED, app: 'other', text: 'x' });
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-none');
    expect(calls).toHaveLength(0);
  });

  it('read on the app’s repository is below triage: refused', async () => {
    const { g } = gate({ 'my-app': 'read' });
    const { calls, post } = await start({ team: team(), authorize: level, roleGate: g });
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' })).json.error?.rule).toBe('role-too-low');
    expect(calls).toHaveLength(0);
  });

  it('SA-7: a team refusal is handed on for its run-log row, with the app and role it was judged on', async () => {
    const refused: RoleGateRefused[] = [];
    const { g } = gate({ 'my-app': 'read' });
    const { calls, post } = await start({
      team: team(),
      authorize: level,
      roleGate: g,
      onRoleRefused: async (r) => {
        refused.push(r);
        throw new Error('log down');
      },
    });
    const r = await post('/v1/chat/request', { chatUser: LINKED, text: 'x' });
    // A failing hook changes nothing: the same refusal, no handler run.
    expect(r.status).toBe(422);
    expect(r.json.error?.rule).toBe('role-too-low');
    expect(calls).toHaveLength(0);
    expect(refused).toEqual([
      {
        forgeId: ALICE.forgeId,
        action: 'request',
        input: { app: 'my-app' },
        door: 'slack',
        refusal: expect.objectContaining({ rule: 'role-too-low' }),
        judged: { scope: 'app', app: 'my-app', role: 'read' },
      },
    ]);
  });

  it('several apps and no `app`: refused app-needed before any role is read', async () => {
    const { g, reads } = gate({ 'my-app': 'write', other: 'write' });
    const { calls, post } = await start({ team: team({ soleApp: () => null }), authorize: level, roleGate: g });
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' })).json.error?.rule).toBe('app-needed');
    expect(reads).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

function item(key: string, requester: string | null, state: WorkItem['state'] = 'triaged'): WorkItem {
  return {
    id: `00000000-0000-4000-8000-${key.replace(/\D/g, '').padStart(12, '0')}`,
    key,
    app: 'my-app',
    requesterId: 1,
    state,
    route: null,
    reason: null,
    parentId: null,
    requester,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('CHT team views over the store', () => {
  const items = [item('GH-1', ALICE.person), item('GH-2', 'someone-else'), item('GH-3', ALICE.person, 'in_review')];
  /** As the store answers: newest first (the array's end is newest), filtered, then the limit. */
  const listOver = (all: WorkItem[]) => async (f: { states?: readonly string[]; requester?: string; limit?: number }) =>
    [...all]
      .reverse()
      .filter((i) => f.states?.includes(i.state) ?? true)
      .filter((i) => f.requester === undefined || i.requester === f.requester)
      .slice(0, f.limit ?? 1000)
      .reverse();
  const runOf = (i: WorkItem) =>
    ({ id: `run-${i.key}`, state: 'waiting', waitKind: 'review', reason: null, headSha: null, prNumber: 7 }) as Run;
  /** `agent`: a review agent is on and has not looked at the change yet, so nothing is handed over. */
  const ctxOver = (all: WorkItem[], ownerId = OWNER.id, agent = false) =>
    ({
      factory: { current: () => ({ policy: agent ? { reviewAgent: {} } : {} }) },
      store: {
        listRuns: async (f: { workItemId: string }) =>
          all.filter((i) => i.id === f.workItemId && i.state === 'in_review').map(runOf),
        getRun: async (id: string) => all.map(runOf).find((x) => x.id === id) ?? null,
        listSteps: async () => [],
        listLog: async () => [],
        getFactoryState: async () => ({ paused: false }),
        getWorkItemByKey: async (k: string) => all.find((i) => i.key === k) ?? null,
        listWorkItems: listOver(all),
        getLatestBrief: async () => ({
          status: 'draft',
          body: { title: 'Add a flag', questions: [] },
          redactedAt: null,
        }),
        forgeIdOf: async () => ALICE.forgeId,
        personId: async () => ({ id: ALICE.person, created: false }),
      },
      people: { levelOf: async () => ({ kind: 'level', level: 'propose' }) },
      config: { owner: { ...OWNER, id: ownerId } },
      log: quiet,
    }) as never;
  const ctx = ctxOver(items);
  const book = {
    issueCode: () => ({ code: 'ABCDE-FGHJK', expiresAt: new Date(0) }),
    resolve: async (k: string) => (k === LINKED ? ALICE.person : null),
    unlink: async () => true,
  };

  it("status lists and reads the person's own items; another's key reads as not found", async () => {
    const r = teamRoutesFor(ctx, book, new LinkedLogins());
    const p = (await r.resolve(LINKED)) as NonNullable<Awaited<ReturnType<typeof r.resolve>>>;
    expect(p).toEqual(ALICE);
    expect(await r.resolve('T0TEAM001:U0STRANGE')).toBeNull();
    const mine = await r.status(p, {});
    expect(mine.kind === 'mine' && mine.items.map((i) => i.key)).toEqual(['GH-1', 'GH-3']);
    expect(await r.status(p, { key: 'GH-1' })).toMatchObject({
      kind: 'item',
      item: { key: 'GH-1', title: 'Add a flag' },
    });
    await expect(r.status(p, { key: 'GH-2' })).rejects.toMatchObject({ code: 'not-found' });
    // fix-cht-shd (correctness w23 #4): Alice is not the owner, and the accept page is owner-only,
    // so her draft brief is not offered to her as `accept`; her PR is hers to review.
    expect((await r.needsYou(p)).items).toEqual([{ key: 'GH-3', what: 'review' }]);
  });

  it('a change is theirs to review once it is handed over; status says the sentence of every door', async () => {
    const r = teamRoutesFor(ctxOver(items, OWNER.id, true), book, new LinkedLogins());
    expect((await r.needsYou(ALICE)).items).toEqual([]);
    expect(await r.status(ALICE, { key: 'GH-3' })).toMatchObject({
      item: {
        plain: { text: 'Checking that the change does what was asked', who: 'factory' },
        progress: { percent: 50, step: 'check' },
      },
    });
  });

  it('fix-cht-shd (correctness w23 #4): only the owner, linked in chat, is offered `accept`', async () => {
    const r = teamRoutesFor(ctxOver(items, ALICE.forgeId), book, new LinkedLogins());
    expect((await r.needsYou(ALICE)).items).toEqual([
      { key: 'GH-1', what: 'accept' },
      { key: 'GH-3', what: 'review' },
    ]);
  });

  it('fix-cht-shd (correctness w23 #7): status and needs-you find the person past 500 newer open items', async () => {
    const many = [
      item('GH-1', ALICE.person, 'in_review'),
      item('GH-2', ALICE.person, 'queued'),
      ...Array.from({ length: 600 }, (_, i) => item(`GH-${i + 10}`, 'someone-else', 'queued')),
    ];
    const r = teamRoutesFor(ctxOver(many), book, new LinkedLogins());
    const mine = await r.status(ALICE, {});
    expect(mine.kind === 'mine' && mine.items.map((i) => i.key)).toEqual(['GH-1', 'GH-2']);
    expect((await r.needsYou(ALICE)).items).toEqual([{ key: 'GH-1', what: 'review' }]);
  });

  it('logins are remembered in memory only, and only plain forge logins', () => {
    const l = new LinkedLogins();
    const r = teamRoutesFor(ctx, book, l);
    expect(r.userOf(ALICE)).toBeNull();
    l.remember({ id: ALICE.forgeId, login: 'bad login<script>' });
    expect(r.userOf(ALICE)).toBeNull();
    l.remember({ id: ALICE.forgeId, login: 'alice-dev' });
    expect(r.userOf(ALICE)).toEqual({ id: ALICE.forgeId, login: 'alice-dev' });
  });

  it('link actions refuse another workspace; membership fails closed on a forge outage', async () => {
    const a = linkActionsFor(book, 'T0TEAM001');
    expect(await a.chatWhoami({ chatUser: LINKED })).toEqual({ linked: true });
    await expect(a.chatWhoami({ chatUser: 'T0OTHER01:U0ALICE01' })).rejects.toBeInstanceOf(ApiError);
    const down = isMemberFor({
      people: {
        levelOf: async () => {
          throw new Error('forge down');
        },
      },
      factory: { current: () => null },
      log: quiet,
    } as never);
    expect(await down(3201)).toBe(false);
    const none = isMemberFor({
      people: { levelOf: async () => ({ kind: 'non-member' }) },
      factory: { current: () => null },
      log: quiet,
    } as never);
    expect(await none(3201)).toBe(false);
  });
});
