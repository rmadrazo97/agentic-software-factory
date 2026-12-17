// Inbox `whoami` through the loopback API: the console's token alone, each person's user token at
// each level, the owner on each door, and the decision doors. The console's token reaches the
// three Inbox reads (`whoami`, `needsYou`, `history`).
import {
  type ActionOutput,
  CONSOLE_PROOF_MAX_AGE_MS,
  createApiClient,
  createConsoleApiClient,
  type DecisionDoor,
  HTTP_ACTION_NAMES,
  type HttpActionName,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { whoami } from './whoami.js';

// Fake tokens, test only.
const TOKEN = 'T'.repeat(48);
const SLACK_TOKEN = 'S'.repeat(48);
const CONSOLE_TOKEN = 'C'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const ANA = { login: 'ana', id: 7 };
const BEA = { login: 'bea', id: 8 };
const SAM = { login: 'sam', id: 9 };
const USERS: Record<string, { login: string; id: number }> = {
  ghu_owner: OWNER,
  ghu_ana: ANA,
  ghu_bea: BEA,
  ghu_sam: SAM,
  ghu_eve: { login: 'eve', id: 66 },
};
const LEVELS: Record<number, 'propose' | 'build' | 'ship'> = {
  [OWNER.id]: 'ship',
  [ANA.id]: 'propose',
  [BEA.id]: 'build',
  [SAM.id]: 'ship',
};
const NOW = new Date('2026-12-17T10:00:00.000Z');
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let api: HttpApi;
let url: string;
let doors: DecisionDoor[] | undefined;
let levelsWired: boolean;
let reached: { name: HttpActionName; door: string }[];

const HISTORY: ActionOutput<'history'> = { items: [], next: null };
const NEEDS_YOU: ActionOutput<'needsYou'> = { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };

function start(): HttpApi {
  const a = createHttpApi({
    apiToken: TOKEN,
    slackApiToken: SLACK_TOKEN,
    consoleApiToken: CONSOLE_TOKEN,
    owner: OWNER,
    log: quiet,
    verifyUser: async (t) => {
      const u = USERS[t];
      if (!u) throw Object.assign(new Error('bad'), { code: 'bad-token' });
      return u;
    },
    ...(levelsWired
      ? {
          authorizeCall: async (who) => {
            const held = LEVELS[who.forgeId];
            if (!held) return { ok: false as const, rule: 'not-a-member' as const };
            return {
              ok: true as const,
              person: { opaqueId: `00000000-0000-4000-8000-${String(who.forgeId).padStart(12, '0')}`, level: held },
            };
          },
        }
      : {}),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async (input, caller) => {
      reached.push({ name, door: caller.door });
      if (name === 'whoami') {
        return whoami(doors ? { policy: { decisionDoors: doors } } : null, input as never, caller, NOW) as never;
      }
      if (name === 'history') return HISTORY as never;
      if (name === 'needsYou') return NEEDS_YOU as never;
      throw new Error(`not stubbed: ${name}`);
    };
    a.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  return a;
}

beforeEach(async () => {
  doors = undefined;
  levelsWired = true;
  reached = [];
  api = start();
  url = await api.listen(0);
});
afterEach(async () => {
  await api.close();
});

const cli = (userToken?: string) =>
  createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' }, ...(userToken ? { userToken } : {}) });
const slack = () =>
  createApiClient({
    baseUrl: url,
    apiToken: SLACK_TOKEN,
    door: { kind: 'slack', pin: { workspaceId: 'T1', userId: 'U1' } },
  });
const consoleClient = () => createConsoleApiClient({ baseUrl: url, apiToken: CONSOLE_TOKEN });

describe('whoami on the CLI', () => {
  it('the API token alone is the owner: Ship, decides and acts', async () => {
    expect(await cli().whoami({})).toEqual({
      login: 'octo',
      level: 'ship',
      owner: true,
      canDecide: true,
      canAct: true,
      decisionDoors: ['cli', 'console'],
    });
  });

  it('a person’s user token: their login and level; Propose acts on nothing, Build acts, neither decides', async () => {
    expect(await cli('ghu_ana').whoami({})).toMatchObject({
      login: 'ana',
      level: 'propose',
      owner: false,
      canDecide: false,
      canAct: false,
    });
    expect(await cli('ghu_bea').whoami({})).toMatchObject({ login: 'bea', level: 'build', owner: false, canAct: true });
    // Ship is not the owner: the owner's decisions stay the owner's.
    expect(await cli('ghu_sam').whoami({})).toMatchObject({
      level: 'ship',
      owner: false,
      canDecide: false,
      canAct: true,
    });
  });

  it('the owner’s own user token through the CLI: the owner, who decides there (decision.ts checks the person)', async () => {
    expect(await cli('ghu_owner').whoami({})).toMatchObject({
      login: 'octo',
      owner: true,
      canDecide: true,
      canAct: true,
    });
  });

  it('a non-member is refused; the console’s own field is refused on the CLI', async () => {
    await expect(cli('ghu_eve').whoami({})).rejects.toMatchObject({ code: 'refused', rule: 'not-a-member' });
    const r = await fetch(`${url}/v1/whoami`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ signedInAt: NOW.toISOString() }),
    });
    expect(((await r.json()) as { error: { rule: string } }).error.rule).toBe('schema');
  });

  it('no levels read (no applied config): level null, the owner acts as before', async () => {
    await api.close();
    levelsWired = false;
    api = start();
    url = await api.listen(0);
    expect(await cli().whoami({})).toMatchObject({ login: 'octo', level: null, owner: true, canAct: true });
    expect(await cli('ghu_bea').whoami({})).toMatchObject({ login: 'bea', level: null, owner: false, canAct: false });
  });
});

describe('whoami on the console', () => {
  it('the console token alone: nobody signed in, reads at the owner’s level, nothing to click', async () => {
    expect(await consoleClient().whoami({})).toEqual({
      login: null,
      level: 'ship',
      owner: false,
      canDecide: false,
      canAct: false,
      decisionDoors: ['cli', 'console'],
    });
  });

  it('each signed-in person at their level; only the owner decides', async () => {
    const c = consoleClient();
    expect(await c.whoami({}, 'ghu_ana')).toMatchObject({
      login: 'ana',
      level: 'propose',
      canDecide: false,
      canAct: false,
    });
    expect(await c.whoami({}, 'ghu_bea')).toMatchObject({
      login: 'bea',
      level: 'build',
      canDecide: false,
      canAct: true,
    });
    expect(await c.whoami({}, 'ghu_sam')).toMatchObject({
      login: 'sam',
      level: 'ship',
      canDecide: false,
      canAct: true,
    });
    expect(await c.whoami({}, 'ghu_owner')).toMatchObject({
      login: 'octo',
      owner: true,
      canDecide: true,
      canAct: true,
    });
    await expect(c.whoami({}, 'ghu_eve')).rejects.toMatchObject({ rule: 'not-a-member' });
  });

  it('with the sign-in time it says when the 8-hour proof ends; a time ahead of now says nothing', async () => {
    const c = consoleClient();
    const at = new Date(NOW.getTime() - 60 * 60 * 1000);
    expect(await c.whoami({ signedInAt: at.toISOString() }, 'ghu_owner')).toMatchObject({
      signInFreshUntil: new Date(at.getTime() + CONSOLE_PROOF_MAX_AGE_MS).toISOString(),
    });
    const ahead = await c.whoami({ signedInAt: new Date(NOW.getTime() + 60_000).toISOString() }, 'ghu_owner');
    expect(ahead).not.toHaveProperty('signInFreshUntil');
  });

  it('decisions turned off on the console (decisionDoors: [cli]): the owner does not decide there', async () => {
    doors = ['cli'];
    expect(await consoleClient().whoami({}, 'ghu_owner')).toMatchObject({
      owner: true,
      canDecide: false,
      canAct: true,
      decisionDoors: ['cli'],
    });
    // The CLI is always on.
    expect(await cli().whoami({})).toMatchObject({ canDecide: true, decisionDoors: ['cli'] });
  });

  it('the console token alone reaches the three Inbox reads', async () => {
    const c = consoleClient();
    await c.whoami({});
    expect(await c.needsYou({})).toEqual(NEEDS_YOU);
    expect(await c.history({ limit: 5 })).toEqual(HISTORY);
    expect(reached).toEqual([
      { name: 'whoami', door: 'console' },
      { name: 'needsYou', door: 'console' },
      { name: 'history', door: 'console' },
    ]);
  });
});

describe('whoami on Slack and MCP', () => {
  it('the owner’s door, where no decision action is taken: owner, acts, never decides', async () => {
    expect(await slack().whoami({})).toMatchObject({ login: 'octo', owner: true, canDecide: false, canAct: true });
    expect(await api.invoker.call('whoami', {}, { door: 'mcp' })).toMatchObject({
      login: 'octo',
      owner: true,
      canDecide: false,
      canAct: true,
    });
    // `mcp` and `chat` on in `decisionDoors`: still false. Neither door takes `accept`, `adjust` or
    // `cancel`, and `answer` there keeps the requester rule; chat decisions are their own route.
    doors = ['cli', 'console', 'mcp', 'chat'];
    expect(await slack().whoami({})).toMatchObject({ owner: true, canDecide: false });
    expect(await api.invoker.call('whoami', {}, { door: 'mcp' })).toMatchObject({ owner: true, canDecide: false });
    // An MCP session of another person: that person.
    expect(await api.invoker.call('whoami', {}, { door: 'mcp', user: BEA })).toMatchObject({
      login: 'bea',
      level: 'build',
      owner: false,
    });
  });
});
