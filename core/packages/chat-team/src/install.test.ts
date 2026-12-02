// The install flow against the Slack HTTP fake: an owner-only, browser- and session-bound,
// single-use OAuth v2 exchange that stores exactly one bot token with exactly the manifest's
// scopes, for the configured workspace, and revokes whatever it refuses.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveChat } from './config.js';
import { CHAT_CREDENTIAL_KINDS, TEAM_BOT_SCOPES, TEAM_HISTORY_SCOPES } from './contract.js';
import { INSTALL_STATE_TTL_MS, SlackInstall } from './install.js';
import { createSlackWeb } from './slack-web.js';
import { FakeSlackApi } from './testing/fake-slack-api.js';
import { forgeSession, ORIGIN, TEAM } from './testing/harness.js';

const OWNER = { id: 7, login: 'owner-gh' };
const owner = forgeSession(OWNER);

let slack: FakeSlackApi;
let stored: Map<string, string>;
let logs: string[];
let clock: number;

function chat(history = false) {
  const c = resolveChat(
    {
      kind: 'slack',
      workspace: TEAM,
      install: { oauthClient: 'slack-client', botToken: 'slack-bot', appToken: 'slack-app' },
    },
    {
      accept: { url: ORIGIN },
      credentialKind: (n) =>
        n === 'slack-client'
          ? CHAT_CREDENTIAL_KINDS.oauthClient
          : n === 'slack-app'
            ? CHAT_CREDENTIAL_KINDS.appToken
            : n === 'slack-bot'
              ? CHAT_CREDENTIAL_KINDS.botToken
              : null,
      history,
    },
  );
  if (!c) throw new Error('unreachable');
  return c;
}

function makeInstall(sinkFails = false, history = false): SlackInstall {
  return new SlackInstall({
    chat: chat(history),
    client: { clientId: slack.clientId, clientSecret: slack.clientSecret },
    web: createSlackWeb({ baseUrl: slack.apiBase }),
    sink: {
      async write(name, value) {
        if (sinkFails) throw new Error('disk full');
        stored.set(name, value);
      },
    },
    ownerForgeId: OWNER.id,
    authorizeUrl: slack.authorizeUrl,
    now: () => clock,
    log: (l) => logs.push(l),
  });
}

/** The admin clicks "Allow" on Slack's page: follow the authorize URL once, read the redirect. */
async function approve(location: string): Promise<{ code: string | null; state: string | null; error: string | null }> {
  const res = await fetch(location, { redirect: 'manual' });
  expect(res.status).toBe(302);
  const back = new URL(res.headers.get('location') ?? '');
  expect(`${back.origin}${back.pathname}`).toBe(`${ORIGIN}/chat/install/callback`);
  return {
    code: back.searchParams.get('code'),
    state: back.searchParams.get('state'),
    error: back.searchParams.get('error'),
  };
}

async function begin(i: SlackInstall, session = owner) {
  const s = i.start(session);
  if ('refused' in s) throw new Error('refused');
  return { cookie: s.browserCookie, query: await approve(s.location), location: new URL(s.location) };
}

beforeEach(async () => {
  slack = new FakeSlackApi({ team: { id: TEAM, name: 'Acme' }, redirectUris: [`${ORIGIN}/chat/install/callback`] });
  await slack.start();
  stored = new Map();
  logs = [];
  clock = 1_800_000_000_000;
});
afterEach(() => slack.stop());

describe('install flow', () => {
  it('sends the owner to Slack pinned to the workspace, with exactly the minimal bot scopes and no user scope', async () => {
    const s = makeInstall().start(owner);
    if ('refused' in s) throw new Error('refused');
    const u = new URL(s.location);
    expect(u.searchParams.get('team')).toBe(TEAM);
    expect(u.searchParams.get('scope')).toBe(TEAM_BOT_SCOPES.join(','));
    expect(u.searchParams.get('user_scope')).toBe('');
    expect(u.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/chat/install/callback`);
    expect(u.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get('state')).not.toBe(s.browserCookie);
  });

  it('asks for and accepts the history scopes only when the factory turns history on (decision 65)', async () => {
    const s = makeInstall(false, true).start(owner);
    if ('refused' in s) throw new Error('refused');
    expect(new URL(s.location).searchParams.get('scope')).toBe(
      'app_mentions:read,channels:history,chat:write,commands,groups:history,im:write,users:read',
    );
    expect(new URL(s.location).searchParams.get('user_scope')).toBe('');

    // On: the history-on grant is stored; the minimal grant is refused (a scope is missing).
    slack.grant.scopes = [...TEAM_BOT_SCOPES, ...TEAM_HISTORY_SCOPES];
    const i = makeInstall(false, true);
    const a = await begin(i);
    expect(await i.finish(owner, a.query, a.cookie)).toMatchObject({ ok: true });
    stored.clear();
    slack.grant.scopes = [...TEAM_BOT_SCOPES];
    const b = await begin(i);
    expect(await i.finish(owner, b.query, b.cookie)).toEqual({ ok: false, reason: 'scopes', revoked: true });

    // Off: the history-on grant is refused (more than the minimal scopes) and revoked.
    slack.grant.scopes = [...TEAM_BOT_SCOPES, ...TEAM_HISTORY_SCOPES];
    const j = makeInstall();
    const c = await begin(j);
    expect(await j.finish(owner, c.query, c.cookie)).toEqual({ ok: false, reason: 'scopes', revoked: true });
    expect(stored.size).toBe(0);
  });

  it('stores the bot token in the registry entry, and nothing else', async () => {
    const i = makeInstall();
    const { cookie, query } = await begin(i);
    const r = await i.finish(owner, query, cookie);
    expect(r).toEqual({ ok: true, workspace: TEAM, botUserId: slack.botUserId });
    expect([...stored.keys()]).toEqual(['slack-bot']);
    expect(stored.get('slack-bot')).toMatch(/^xoxb-/);
    expect(slack.isLive(stored.get('slack-bot') ?? '')).toBe(true);
    expect(slack.calls.map((c) => c.method)).toEqual(['oauth.v2.access', 'auth.test']);
  });

  it('refuses anyone but the owner, at start and at the callback', async () => {
    const i = makeInstall();
    expect(i.start(forgeSession({ id: 8, login: 'someone' }))).toEqual({ refused: 'not-owner' });
    const { cookie, query } = await begin(i);
    const r = await i.finish(forgeSession({ id: 8, login: 'someone' }), query, cookie);
    expect(r).toMatchObject({ ok: false, reason: 'not-owner' });
    expect(stored.size).toBe(0);
  });

  it('binds the state to the browser and the session that started it, once', async () => {
    const i = makeInstall();
    const a = await begin(i);
    expect(await i.finish(owner, a.query, 'x'.repeat(43))).toMatchObject({ ok: false, reason: 'other-browser' });
    // spent: even the right browser cannot use it now
    expect(await i.finish(owner, a.query, a.cookie)).toMatchObject({ ok: false, reason: 'unknown-state' });

    const b = await begin(i);
    expect(await i.finish(forgeSession(OWNER, 2), b.query, b.cookie)).toMatchObject({
      ok: false,
      reason: 'other-session',
    });

    const c = await begin(i);
    expect(await i.finish(owner, { ...c.query, state: 'forged' }, c.cookie)).toMatchObject({ reason: 'unknown-state' });
    expect(stored.size).toBe(0);
    expect(slack.calls.filter((x) => x.method === 'oauth.v2.access')).toHaveLength(0);
  });

  it('expires a state after ten minutes', async () => {
    const i = makeInstall();
    const { cookie, query } = await begin(i);
    clock += INSTALL_STATE_TTL_MS;
    expect(await i.finish(owner, query, cookie)).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('stops when the admin denies', async () => {
    slack.grant.deny = true;
    const i = makeInstall();
    const { cookie, query } = await begin(i);
    expect(query.error).toBe('access_denied');
    expect(await i.finish(owner, query, cookie)).toMatchObject({ ok: false, reason: 'denied' });
  });

  it('refuses a code Slack will not exchange (replayed code)', async () => {
    const i = makeInstall();
    const first = await begin(i);
    await i.finish(owner, first.query, first.cookie);
    const second = i.start(owner);
    if ('refused' in second) throw new Error('refused');
    const state = new URL(second.location).searchParams.get('state');
    const r = await i.finish(owner, { code: first.query.code, state }, second.browserCookie);
    expect(r).toMatchObject({ ok: false, reason: 'exchange-failed' });
  });

  const refusals: [string, (s: FakeSlackApi) => void, string][] = [
    ['another workspace', (s) => (s.grant.teamId = 'T0OTHER01'), 'wrong-workspace'],
    ['an Enterprise Grid org install', (s) => (s.grant.enterprise = true), 'enterprise-install'],
    ['an extra scope', (s) => (s.grant.scopes = [...TEAM_BOT_SCOPES, 'channels:history']), 'scopes'],
    ['a missing scope', (s) => (s.grant.scopes = ['chat:write', 'commands']), 'scopes'],
    ['a user token as well', (s) => (s.grant.userToken = true), 'user-token'],
    ['a user token instead of a bot token', (s) => (s.grant.tokenType = 'user'), 'not-bot'],
  ];
  it.each(refusals)('refuses %s, stores nothing and revokes what Slack issued', async (_n, setup, reason) => {
    setup(slack);
    const i = makeInstall();
    const { cookie, query } = await begin(i);
    const r = await i.finish(owner, query, cookie);
    expect(r).toEqual({ ok: false, reason, revoked: true });
    expect(stored.size).toBe(0);
    for (const t of slack.allTokens()) expect(slack.isLive(t)).toBe(false);
  });

  it('revokes the token when the registry write fails', async () => {
    const i = makeInstall(true);
    const { cookie, query } = await begin(i);
    expect(await i.finish(owner, query, cookie)).toEqual({ ok: false, reason: 'store-failed', revoked: true });
    for (const t of slack.allTokens()) expect(slack.isLive(t)).toBe(false);
  });

  it('refuses when auth.test does not confirm the token', async () => {
    slack.failNext.set('auth.test', 'invalid_auth');
    const i = makeInstall();
    const { cookie, query } = await begin(i);
    expect(await i.finish(owner, query, cookie)).toMatchObject({ ok: false, reason: 'auth-test-failed' });
    expect(stored.size).toBe(0);
  });

  it('never writes a token, code, state or secret to its log', async () => {
    slack.grant.scopes = ['chat:write'];
    const i = makeInstall();
    const a = await begin(i);
    await i.finish(owner, a.query, a.cookie);
    slack.grant.scopes = [...TEAM_BOT_SCOPES];
    const b = await begin(i);
    await i.finish(owner, b.query, b.cookie);
    const text = logs.join('\n');
    for (const secret of [...slack.allTokens(), slack.clientSecret, a.query.code, a.query.state, a.cookie, b.cookie]) {
      expect(text).not.toContain(secret);
    }
    expect(logs).toEqual(['install refused (scopes)', 'install done']);
  });
});
