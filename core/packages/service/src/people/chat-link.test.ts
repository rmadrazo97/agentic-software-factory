// v1.x CHT (wave 2 wiring): the team routes' guards (inv CHT-1, CHT-5) and the service-side link
// ports. The team routes exist only when the chat door is on (X-1); only the `slack` door's token
// reaches them; a call carries no user token; an unlinked chat account reaches no handler
// (`forbidden`, `unlinked`); a linked one acts at its own person's level, as that person; without
// the person check wired a team call is refused, never the owner's. A person reads their own items only.
import { ApiError, HTTP_ACTION_NAMES, type HttpActionName, type WorkItem } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type Caller, type ServiceLogger } from '../context.js';
import { createHttpApi, type DoorAuthorization, type HttpApi, type TeamChatRouteOptions } from '../http.js';
import { isMemberFor, LinkedLogins, linkActionsFor, teamRoutesFor } from './chat-link.js';

const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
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
}) {
  const calls: { name: string; caller: Caller; input: unknown }[] = [];
  api = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    owner: OWNER,
    log: quiet,
    ...(o.team ? { team: o.team } : {}),
    ...(o.authorize ? { authorizeCall: o.authorize } : {}),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (input, caller) => {
      calls.push({ name, caller, input });
      return (name === 'request' ? { key: 'GH-1', state: 'created' } : {}) as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  const url = await api.listen(0);
  const post = async (path: string, body: unknown, token = SLACK_TOKEN, extra: Record<string, string> = {}) => {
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
    expect((await post('/v1/chat/request', { chatUser: LINKED, text: 'x' })).status).toBe(404);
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
    const withUser = await post('/v1/chat/status', { chatUser: LINKED }, SLACK_TOKEN, { 'x-asf-user-token': 'ghu_x' });
    expect(withUser.status).toBe(400);
    expect(calls).toHaveLength(0);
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
  const ctx = {
    store: {
      getWorkItemByKey: async (k: string) => items.find((i) => i.key === k) ?? null,
      listWorkItems: async (f: { states?: readonly string[] }) =>
        items.filter((i) => f.states?.includes(i.state) ?? true),
      getLatestBrief: async () => ({ status: 'draft', body: { title: 'Add a flag' }, redactedAt: null }),
      forgeIdOf: async () => ALICE.forgeId,
      personId: async () => ({ id: ALICE.person, created: false }),
    },
    people: { levelOf: async () => ({ kind: 'level', level: 'propose' }) },
    log: quiet,
  } as never;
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
    expect((await r.needsYou(p)).items).toEqual([
      { key: 'GH-1', what: 'accept' },
      { key: 'GH-3', what: 'review' },
    ]);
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
      log: quiet,
    } as never);
    expect(await down(3201)).toBe(false);
    const none = isMemberFor({ people: { levelOf: async () => ({ kind: 'non-member' }) }, log: quiet } as never);
    expect(await none(3201)).toBe(false);
  });
});
