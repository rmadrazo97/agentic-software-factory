// GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the chat decision routes' HTTP guards.
// - They are bound only with the team routes (`DeployConfig.chat` set) and their decision handlers.
// - Only the team chat door's own token (`slackTeamApiTokenPath`, `team: true`) reaches them; the
//   pinned v0.1 Slack door's token and the CLI's are refused `door`, before any handler.
// - A call carries no user token; an unlinked chat account is refused `unlinked` before any handler
//   (so no run-log row is written; the handlers write the rows of resolved accounts).
// Requests go through Fastify's `inject` (no socket), after `listen` fixed the port for the Host check.
import { HTTP_ACTION_NAMES, type HttpActionName, TEAM_CHAT_DECISION_ACTIONS, TEAM_CHAT_DECISION_NAMES } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from './context.js';
import { createHttpApi, type HttpApi, type TeamChatDecisionHandlers, type TeamChatRouteOptions } from './http.js';

const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
const TEAM_TOKEN = 'M'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const OWNER_P = { person: '00000000-0000-4000-8000-0000000000a1', forgeId: OWNER.id };
const LINKED = 'T0TEAM001:U0OWNER01';
const UNLINKED = 'T0TEAM001:U0STRANGE';

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

/** Every handler records its call; none decides anything. */
function decisions(calls: { name: string; p: unknown; input: unknown }[]): TeamChatDecisionHandlers {
  const rec =
    <T>(name: string, out: T) =>
    async (p: unknown, input: unknown) => {
      calls.push({ name, p, input });
      return out;
    };
  return {
    decisionDoor: rec('decisionDoor', { on: true, owner: true }),
    accept: rec('accept', { kind: 'handover' as const, key: 'GH-1', to: 'page' as const }),
    adjust: rec('adjust', { kind: 'triage' as const, key: 'GH-1', state: 'created' as const }),
    confirm: rec('confirm', {
      kind: 'decided' as const,
      key: 'GH-1',
      runId: '00000000-0000-4000-8000-000000000001',
      state: 'queued' as const,
    }),
    cancel: rec('cancel', { kind: 'decided' as const, key: 'GH-1', state: 'cancelled' as const }),
    answer: rec('answer', {
      kind: 'decided' as const,
      key: 'GH-1',
      runId: '00000000-0000-4000-8000-000000000002',
      state: 'queued' as const,
    }),
  };
}

function team(over: Partial<TeamChatRouteOptions> = {}): TeamChatRouteOptions {
  return {
    resolve: async (chatUser) => (chatUser === LINKED ? OWNER_P : null),
    userOf: () => null,
    soleApp: () => 'my-app',
    status: async () => ({ kind: 'mine', items: [] }),
    needsYou: async () => ({ items: [] }),
    ...over,
  };
}

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

async function start(o: { team?: TeamChatRouteOptions; lines?: string[] }) {
  const log: ServiceLogger = o.lines
    ? {
        info: (e, f) => o.lines?.push(`${e} ${JSON.stringify(f ?? {})}`),
        warn: (e, f) => o.lines?.push(`${e} ${JSON.stringify(f ?? {})}`),
        error: (e, f) => o.lines?.push(`${e} ${JSON.stringify(f ?? {})}`),
      }
    : quiet;
  const a = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    slackTeamApiToken: TEAM_TOKEN,
    owner: OWNER,
    log,
    ...(o.team ? { team: o.team } : {}),
    authorizeCall: async () => ({ ok: true, person: null }),
  });
  api = a;
  const handled: string[] = [];
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async () => {
      handled.push(name);
      return {} as never;
    };
    a.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  const url = new URL(await a.listen(0));
  const post = async (path: string, body: unknown, token = TEAM_TOKEN, extra: Record<string, string> = {}) => {
    const r = await a.server.inject({
      method: 'POST',
      url: path,
      headers: { host: url.host, 'content-type': 'application/json', authorization: `Bearer ${token}`, ...extra },
      payload: JSON.stringify(body),
    });
    return { status: r.statusCode, json: r.json() as Record<string, unknown> & { error?: { rule?: string } } };
  };
  return { post, handled };
}

const BODIES: Record<(typeof TEAM_CHAT_DECISION_NAMES)[number], Record<string, unknown>> = {
  decisionDoor: {},
  accept: { key: 'GH-1' },
  adjust: { key: 'GH-1', mode: 'triage', note: 'Use one array' },
  confirm: { key: 'GH-1', version: 2 },
  cancel: { key: 'GH-1' },
  answer: { key: 'GH-1', answers: [{ n: 1, text: 'CSV' }] },
};

describe('GH-115 part 5: chat decision routes (http)', () => {
  it('chat off (no team routes): no chat decision route is bound, and the team token is not honoured', async () => {
    const { post } = await start({});
    for (const name of TEAM_CHAT_DECISION_NAMES) {
      const path = TEAM_CHAT_DECISION_ACTIONS[name].path;
      expect((await post(path, { chatUser: LINKED, ...BODIES[name] }, SLACK_TOKEN)).status).toBe(404);
      expect((await post(path, { chatUser: LINKED, ...BODIES[name] })).status).toBe(401);
    }
  });

  it('team routes without decision handlers: the decision routes are not bound (refused for the team token)', async () => {
    const { post } = await start({ team: team() });
    const r = await post('/v1/chat/accept', { chatUser: LINKED, key: 'GH-1' });
    expect([r.status, r.json.error?.rule]).toEqual([403, 'door']);
  });

  it('the owner linked on the team token reaches each handler as the resolved person', async () => {
    const calls: { name: string; p: unknown; input: unknown }[] = [];
    const { post } = await start({ team: team({ decisions: decisions(calls) }) });
    for (const name of TEAM_CHAT_DECISION_NAMES) {
      const r = await post(TEAM_CHAT_DECISION_ACTIONS[name].path, { chatUser: LINKED, ...BODIES[name] });
      expect([name, r.status]).toEqual([name, 200]);
    }
    expect(calls.map((c) => c.name)).toEqual([...TEAM_CHAT_DECISION_NAMES]);
    for (const c of calls) expect(c.p).toEqual(OWNER_P);
    expect(calls.find((c) => c.name === 'confirm')?.input).toEqual({ chatUser: LINKED, key: 'GH-1', version: 2 });
  });

  it('the pinned v0.1 Slack token and the CLI token are refused door; no handler runs', async () => {
    const calls: { name: string; p: unknown; input: unknown }[] = [];
    const { post, handled } = await start({ team: team({ decisions: decisions(calls) }) });
    for (const name of TEAM_CHAT_DECISION_NAMES) {
      for (const token of [SLACK_TOKEN, TOKEN]) {
        const r = await post(TEAM_CHAT_DECISION_ACTIONS[name].path, { chatUser: LINKED, ...BODIES[name] }, token);
        expect([name, r.status, r.json.error?.rule]).toEqual([name, 403, 'door']);
      }
    }
    expect(calls).toEqual([]);
    expect(handled).toEqual([]);
  });

  it('an unlinked chat account is refused unlinked before any handler (no row); the log line holds no chat user', async () => {
    const calls: { name: string; p: unknown; input: unknown }[] = [];
    const lines: string[] = [];
    const { post } = await start({ team: team({ decisions: decisions(calls) }), lines });
    for (const name of TEAM_CHAT_DECISION_NAMES) {
      const r = await post(TEAM_CHAT_DECISION_ACTIONS[name].path, { chatUser: UNLINKED, ...BODIES[name] });
      expect([name, r.status, r.json.error?.rule]).toEqual([name, 403, 'unlinked']);
    }
    expect(calls).toEqual([]);
    expect(lines.some((l) => l.includes('unlinked'))).toBe(true);
    expect(lines.some((l) => l.includes('U0STRANGE'))).toBe(false);
  });

  it('a call with a user token, or a bad body, is refused before the handler', async () => {
    const calls: { name: string; p: unknown; input: unknown }[] = [];
    const { post } = await start({ team: team({ decisions: decisions(calls) }) });
    const withUser = await post('/v1/chat/accept', { chatUser: LINKED, key: 'GH-1' }, TEAM_TOKEN, {
      'x-asf-user-token': 'ghu_x',
    });
    expect([withUser.status, withUser.json.error?.rule]).toEqual([400, 'user-token']);
    const bad = await post('/v1/chat/confirm', { chatUser: LINKED, key: 'GH-1', version: 'v2' });
    expect([bad.status, bad.json.error?.rule]).toEqual([400, 'schema']);
    const extra = await post('/v1/chat/cancel', { chatUser: LINKED, key: 'GH-1', userToken: 'ghu_x' });
    expect(extra.status).toBe(400);
    expect(calls).toEqual([]);
  });
});
