// v1.x CHT scenario E-CHT-a (plan-v1.x §4 "CHT"; decisions 64, 65, 71, 72, 73; wave 2 wiring): two
// linked people and one stranger in one channel. The service binds the team routes and mounts the
// link page and the install on the accept page only because `DeployConfig.chat` is set; the team door
// is the real `@asf/slack` team process over the real `@asf/chat-team` door, with a fake Socket Mode
// port and `FakeSlackApi` (Slack's Web API and OAuth, from Slack's public docs) in place of Slack.
// - Install: the owner, signed in on the page, installs the client's own app (decision 71); the bot
//   token goes into its registry file; nobody pastes it.
// - CHT-2: a person links in their own forge session (a link session: correctness review 3), from a
//   single-use code sent to their own DM, after a page that names the chat account and workspace.
// - CHT-1: an unlinked member gets one fixed DM and nothing else; a guest is dropped; the service
//   refuses an unlinked `chatUser` too (`forbidden`, `unlinked`); a forge login with no level cannot link.
// - CHT-3: every reply goes to the person's own DM; nothing is posted to the channel.
// - CHT-5 (decision 65): with `chat.history: true` a mention in a channel is read; the text becomes a
//   `request` body as the linked person (the item's requester), under the same gates as any door.
// - A person sees and is asked about their own items only (another's key reads as not found).
// Off (inv-X-1): no team route, no chat page. X-4: `chat` without `accept` refuses the start.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeIdp, field, TestBrowser } from '@asf/accept-screen/testing';
import { LOCAL_FILES, teamBotScopes } from '@asf/api';
import { createSlackWeb, type TeamInbound, toTeamInbound } from '@asf/chat-team';
import { commandEnvelope, FakeSlackApi, mentionEnvelope } from '@asf/chat-team/testing';
import { runSlackTeamDoor } from '@asf/slack/team';
import { rawLogger } from '@asf/slack/testing';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { freePort, World } from './support/world.js';

const ACCEPT_CLIENT = { clientId: 'Iv1.teamchatpage01', clientSecret: 'team-chat-page-client-secret' };
const TEAM = 'T0TEAM001';
const CHANNEL = 'C0TEAMCH1';
const ALICE = { forge: { login: 'alice-dev', id: 3201 }, slack: 'U0ALICE01' };
const BOB = { forge: { login: 'bob-dev', id: 3202 }, slack: 'U0BOBBY02' };
/** A full member of the workspace who never links. */
const STRANGER_SLACK = 'U0STRANGE';
/** A guest of the workspace. */
const GUEST_SLACK = 'U0GUEST01';
/** A forge login outside the organisation (no level). */
const OUTSIDER = { login: 'x-outsider', id: 3299 };
const TEXT = 'Add a --json flag to the export command';

interface Team {
  idp: FakeIdp;
  slack: FakeSlackApi;
  origin: string;
  botFile: string;
  deployExtra: Record<string, unknown>;
  startOptions: Record<string, unknown>;
}

/** The accept page, the chat block, their registry entries (0600 files) and the two fakes. */
async function teamSetup(o: { history: boolean }): Promise<Team> {
  const idp = await FakeIdp.start();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  idp.addClient({ ...ACCEPT_CLIENT, kind: 'github-app', callbackUrl: `${origin}/callback` });
  for (const u of [OWNER, ALICE.forge, BOB.forge, OUTSIDER]) idp.addUser({ ...u });
  const slack = new FakeSlackApi({ redirectUris: [`${origin}/chat/install/callback`] });
  await slack.start();
  slack.grant.scopes = teamBotScopes(o.history);
  slack.addUser({ id: ALICE.slack, teamId: TEAM, name: 'alice', displayName: 'Alice' });
  slack.addUser({ id: BOB.slack, teamId: TEAM, name: 'bob' });
  slack.addUser({ id: STRANGER_SLACK, teamId: TEAM, name: 'stranger' });
  slack.addUser({ id: GUEST_SLACK, teamId: TEAM, name: 'guest', isRestricted: true });
  const dir = await mkdtemp(join(tmpdir(), 'asf-e2e-chat-'));
  const file = async (name: string, value: string) => {
    const p = join(dir, name);
    await writeFile(p, `${value}\n`, { mode: 0o600 });
    return p;
  };
  const entry = (name: string, kind: string, f: string, clientId?: string) => ({
    name,
    kind,
    ...(clientId ? { clientId } : {}),
    file: f,
    owner: 'platform',
    rotatesOn: 'on-departure',
    production: false,
  });
  // The bot token's entry holds a placeholder until the install writes the token.
  const botFile = await file('slack-bot', 'pending-install');
  return {
    idp,
    slack,
    origin,
    botFile,
    deployExtra: {
      credentials: [
        entry(
          'accept-identity',
          'github-app',
          await file('accept-secret', ACCEPT_CLIENT.clientSecret),
          ACCEPT_CLIENT.clientId,
        ),
        entry('slack-client', 'slack-oauth-client', await file('slack-secret', slack.clientSecret), slack.clientId),
        entry('slack-bot', 'slack-bot-token', botFile),
        entry('slack-app', 'slack-app-token', await file('slack-app', 'xapp-1-A0FACTAPP-1-e2eappTOKEN0123')),
      ],
      accept: { url: origin, oauthClient: 'accept-identity', listen: { host: '127.0.0.1', port } },
      chat: {
        kind: 'slack',
        workspace: TEAM,
        install: { oauthClient: 'slack-client', botToken: 'slack-bot', appToken: 'slack-app' },
      },
    },
    startOptions: {
      accept: { idp: { webBaseUrl: idp.baseUrl, apiBaseUrl: idp.apiBaseUrl } },
      chat: { web: createSlackWeb({ baseUrl: slack.apiBase }), authorizeUrl: slack.authorizeUrl },
    },
  };
}

/** Levels: the owner ships; Alice and Bob are organisation members (Propose `*`, Build `devs`). */
function teamWorld(t: Team, o: { history: boolean; local?: boolean }) {
  const org = OWNER.login;
  return {
    tracker: true,
    chatHistory: o.history,
    ...(o.local ? { local: true, route: 'seat' as const } : {}),
    levels: { ship: [`@${org}/leads`], build: [`@${org}/devs`], propose: ['*'] },
    prepare: (forge: World['forge']) =>
      forge.setRoster({
        org,
        members: [OWNER.id, ALICE.forge.id, BOB.forge.id],
        teams: [
          { slug: 'leads', memberIds: [OWNER.id] },
          { slug: 'devs', memberIds: [ALICE.forge.id, BOB.forge.id] },
        ],
      }),
    deployExtra: t.deployExtra,
    startOptions: t.startOptions,
  };
}

/** The owner installs the client's own app on the page (decision 71): the bot token lands in its file. */
async function install(t: Team, history: boolean): Promise<void> {
  const b = new TestBrowser(t.origin);
  const first = await b.get(`${t.origin}/chat/install`);
  expect(first.body).toContain('Install the chat app');
  t.idp.signInAs(OWNER.login);
  const start = await b.post(`${t.origin}/sign-in`, { for: 'install' });
  const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
  expect(cb.status).toBe(303);
  const toSlack = await b.get(cb.location ?? '');
  expect(toSlack.status).toBe(302);
  const authorize = new URL(toSlack.location ?? '');
  // Decision 65: the install asks for exactly the scopes of the factory's `chat.history`.
  expect(authorize.searchParams.get('scope')?.split(',').sort()).toEqual(teamBotScopes(history));
  const back = await b.get(toSlack.location ?? '');
  const done = await b.get(back.location ?? '');
  expect(done.status).toBe(200);
  expect(done.body).toContain('installed');
  expect((await readFile(t.botFile, 'utf8')).trim()).toMatch(/^xoxb-/);
}

/** The team door process over a fake Socket Mode port; `deliver` hands it one envelope. */
async function teamDoor(w: World, t: Team, o: { history: boolean }) {
  const botFile = t.botFile;
  const appFile = (t.deployExtra.credentials as { name: string; file: string }[]).find(
    (c) => c.name === 'slack-app',
  )?.file;
  await w.writePrivate(
    LOCAL_FILES.slackTeam,
    `workspaceId: ${TEAM}\norigin: ${t.origin}\nhistory: ${o.history}\nbotTokenFile: ${botFile}\nappTokenFile: ${appFile}\n`,
  );
  let handler: ((m: TeamInbound) => Promise<void>) | null = null;
  const log = rawLogger();
  const running = await runSlackTeamDoor({
    homeDir: w.home,
    env: { ASF_API_URL: w.svc.apiUrl },
    logger: log,
    makeWeb: () => createSlackWeb({ baseUrl: t.slack.apiBase }),
    makePort: () => ({
      async start(on) {
        handler = on;
        return { botUserId: t.slack.botUserId, workspaceName: t.slack.team.name };
      },
      async stop() {
        handler = null;
      },
    }),
  });
  w.onClose(() => running.stop());
  return {
    running,
    log,
    async deliver(envelope: unknown) {
      if (!handler) throw new Error('the team door is not started');
      await handler(toTeamInbound(envelope));
    },
    command: (user: string, text: string, channel?: string) =>
      commandEnvelope({ team: TEAM, user, channel: channel ?? t.slack.dmOf(user), text }),
    mention: (user: string, text: string) =>
      mentionEnvelope({ team: TEAM, user, channel: CHANNEL, text: `<@${t.slack.botUserId}> ${text}` }),
  };
}

/** A person links: `/factory link` in their DM, then the code on the page in their own forge session. */
async function link(
  t: Team,
  d: Awaited<ReturnType<typeof teamDoor>>,
  who: { forge: { login: string; id: number }; slack: string },
): Promise<string> {
  await d.deliver(d.command(who.slack, 'link'));
  const dm = t.slack.postsTo(who.slack).at(-1) ?? '';
  const code = /\*([0-9A-Z]{5}-[0-9A-Z]{5})\*/.exec(dm)?.[1];
  expect(code, "the code is in the person's own DM").toBeDefined();
  expect(dm).toContain(`${t.origin}/chat/link`);
  const b = new TestBrowser(t.origin);
  expect((await b.get(`${t.origin}/chat/link`)).body).toContain('Link your chat account');
  t.idp.signInAs(who.forge.login);
  const start = await b.post(`${t.origin}/sign-in`, { for: 'link' });
  const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
  expect(cb.status).toBe(303);
  const page = cb.location ?? '';
  expect(page).toMatch(/\/chat\/link$/);
  const form = await b.get(page);
  const preview = await b.post(page, { csrf: field(form.body, 'csrf') ?? '', step: 'preview', code: code ?? '' });
  expect(preview.status).toBe(200);
  // CHT-2: the page names the chat account and the workspace before anything binds.
  expect(preview.body).toContain(who.slack);
  expect(preview.body).toContain(TEAM);
  const confirm = await b.post(page, {
    csrf: field(preview.body, 'csrf') ?? '',
    step: 'confirm',
    nonce: field(preview.body, 'nonce') ?? '',
  });
  expect(confirm.status).toBe(200);
  expect(confirm.body).toContain('Linked');
  return page;
}

describe.skipIf(!hasDatabase)('(cy) E-CHT-a: two linked people and one stranger in one channel', () => {
  let w: World;
  let t: Team | null = null;
  afterEach(async () => {
    await w?.close();
    await t?.idp.close();
    await t?.slack.stop();
    t = null;
  });
  afterAll(dropTemplates);

  it('install, two links, a channel request as its person, own items only, the stranger and the guest get nothing', async () => {
    t = await teamSetup({ history: true });
    w = await World.create('cy', teamWorld(t, { history: true }));
    await install(t, true);
    const d = await teamDoor(w, t, { history: true });

    await link(t, d, ALICE);
    await link(t, d, BOB);
    expect(await w.store.getWorkItemByKey('GH-1')).toBeNull();

    // Alice mentions the bot in the channel (history on): one request, as Alice.
    await d.deliver(d.mention(ALICE.slack, `request ${TEXT}`));
    expect(t.slack.postsTo(ALICE.slack).at(-1)).toContain('Request GH-1 created');
    const item = await w.store.getWorkItemByKey('GH-1');
    expect(item?.requester).toBe((await w.store.personId(ALICE.forge.id)).id);

    // Alice reads her item; Bob reads only his own (none), and Alice's key is not found for him.
    await d.deliver(d.command(ALICE.slack, 'status GH-1'));
    expect(t.slack.postsTo(ALICE.slack).at(-1)).toContain('GH-1');
    await d.deliver(d.command(BOB.slack, 'status'));
    expect(t.slack.postsTo(BOB.slack).at(-1)).toContain('You have no open items.');
    await d.deliver(d.command(BOB.slack, 'status GH-1'));
    expect(t.slack.postsTo(BOB.slack).at(-1)).toContain('not-found');

    // The stranger (a full member, never linked): one fixed DM, nothing created or read.
    await d.deliver(d.mention(STRANGER_SLACK, `request ${TEXT} again`));
    expect(t.slack.postsTo(STRANGER_SLACK)).toEqual([
      'This chat account is not linked to a forge login, so the factory does nothing for it. Type `/factory link` to link it.',
    ]);
    // A guest: dropped before anything is read; not even a reply.
    await d.deliver(d.mention(GUEST_SLACK, 'status'));
    expect(t.slack.postsTo(GUEST_SLACK)).toEqual([]);
    expect(await w.store.getWorkItemByKey('GH-2')).toBeNull();

    // CHT-1 at the service too: an unlinked chat account reaches no handler.
    const call = async (path: string, token: string, body: unknown) => {
      const r = await fetch(`${w.svc.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      return { status: r.status, rule: ((await r.json()) as { error?: { rule?: string } }).error?.rule };
    };
    expect(await call('/v1/chat/status', await teamToken(w), { chatUser: `${TEAM}:${STRANGER_SLACK}` })).toEqual({
      status: 403,
      rule: 'unlinked',
    });
    // …and the CLI's token holds no team route.
    expect((await call('/v1/chat/status', await cliToken(w), { chatUser: `${TEAM}:${ALICE.slack}` })).status).toBe(403);
    // fix-cht-shd (security review w23 #3): the team door's token is not the owner's. It reaches no
    // owner action (refused before any handler), and the owner's pinned DM door token reaches no team
    // route or link action, so the service tells the two doors apart.
    const before = (await w.store.getWorkItemByKey('GH-1'))?.state;
    for (const path of ['/v1/kill', '/v1/close', '/v1/pause', '/v1/request', '/v1/status', '/v1/config']) {
      expect(await call(path, await teamToken(w), { key: 'GH-1', app: 'my-app', text: 'x' })).toEqual({
        status: 403,
        rule: 'door',
      });
    }
    expect((await w.store.getWorkItemByKey('GH-1'))?.state).toBe(before);
    for (const path of ['/v1/chat/status', '/v1/chat/whoami', '/v1/chat/link-code']) {
      expect(await call(path, await slackToken(w), { chatUser: `${TEAM}:${ALICE.slack}` })).toMatchObject({
        status: 403,
        rule: 'door',
      });
    }

    // CHT-3: every post went to a person's own DM; the channel got nothing.
    expect(t.slack.posts.length).toBeGreaterThan(0);
    expect(t.slack.posts.every((p) => p.dmUser !== null && p.channel.startsWith('D'))).toBe(true);
    expect(t.slack.posts.some((p) => p.channel === CHANNEL)).toBe(false);
    // Links are rows of person IDs, never forge IDs or logins.
    expect((await w.store.listWorkItems({ limit: 10 })).map((i) => i.key)).toEqual(['GH-1']);
  }, 120_000);

  it('a forge login with no level cannot link (CHT-2); a link session never shows a brief (correctness review 3)', async () => {
    t = await teamSetup({ history: false });
    w = await World.create('cyb', teamWorld(t, { history: false }));
    await install(t, false);
    const d = await teamDoor(w, t, { history: false });
    await link(t, d, ALICE);
    await d.deliver(d.command(ALICE.slack, `request ${TEXT}`));
    expect(t.slack.postsTo(ALICE.slack).at(-1)).toContain('Request GH-1 created');
    // History off (decision 65): a mention in the channel is dropped before anything is read.
    const before = t.slack.posts.length;
    await d.deliver(d.mention(ALICE.slack, 'status'));
    expect(t.slack.posts.length).toBe(before);

    // The outsider's code, then their own forge session: refused at confirm, nothing linked.
    await d.deliver(d.command(STRANGER_SLACK, 'link'));
    const code = /\*([0-9A-Z]{5}-[0-9A-Z]{5})\*/.exec(t.slack.postsTo(STRANGER_SLACK).at(-1) ?? '')?.[1] ?? '';
    const b = new TestBrowser(t.origin);
    t.idp.signInAs(OUTSIDER.login);
    const start = await b.post(`${t.origin}/sign-in`, { for: 'link' });
    const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
    const page = cb.location ?? '';
    const form = await b.get(page);
    const preview = await b.post(page, { csrf: field(form.body, 'csrf') ?? '', step: 'preview', code });
    const confirm = await b.post(page, {
      csrf: field(preview.body, 'csrf') ?? '',
      step: 'confirm',
      nonce: field(preview.body, 'nonce') ?? '',
    });
    expect(confirm.status).toBe(400);
    expect(confirm.body).toContain('not a member');
    await d.deliver(d.command(STRANGER_SLACK, 'status'));
    expect(t.slack.postsTo(STRANGER_SLACK).at(-1)).toContain('not linked');

    // Alice's link session cannot read or accept her own brief: the accept page shows sign-in.
    await w.tick();
    const brief = await b.get(`${page.replace(/\/chat\/link$/, '')}/accept/GH-1`);
    expect(brief.body).toContain('Sign in with GitHub');
    expect(brief.body).not.toContain(TEXT);
  }, 120_000);

  it('local mode (decision 80): link and a DM request on the seat route in the Lima VM', async () => {
    t = await teamSetup({ history: false });
    w = await World.create('cylocal', teamWorld(t, { history: false, local: true }));
    await install(t, false);
    const d = await teamDoor(w, t, { history: false });
    await link(t, d, BOB);
    await d.deliver(d.command(BOB.slack, `request ${TEXT}`));
    expect(t.slack.postsTo(BOB.slack).at(-1)).toContain('Request GH-1 created');
    expect((await w.store.getWorkItemByKey('GH-1'))?.requester).toBe((await w.store.personId(BOB.forge.id)).id);
  }, 120_000);

  it('off (inv-X-1): without DeployConfig.chat no team route and no chat page exist', async () => {
    t = await teamSetup({ history: false });
    const { chat: _chat, ...withoutChat } = t.deployExtra;
    w = await World.create('cyoff', { ...teamWorld(t, { history: false }), deployExtra: withoutChat });
    const r = await fetch(`${w.svc.apiUrl}/v1/chat/whoami`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await slackToken(w)}` },
      body: JSON.stringify({ chatUser: `${TEAM}:${ALICE.slack}` }),
    });
    expect(r.status).toBe(404);
    expect((await new TestBrowser(t.origin).get(`${t.origin}/chat/link`)).status).toBe(404);
  }, 60_000);

  it('X-4: chat without accept refuses the start, naming the chat door', async () => {
    t = await teamSetup({ history: false });
    const { accept: _accept, ...withoutAccept } = t.deployExtra;
    await expect(
      World.create('cybad', { ...teamWorld(t, { history: false }), deployExtra: withoutAccept }),
    ).rejects.toThrow(/chat door/);
  }, 60_000);

  it('fix-cht-shd X-4: no bot-token registry entry, or a wrong-kind one, refuses the start naming the chat door', async () => {
    t = await teamSetup({ history: false });
    const creds = t.deployExtra.credentials as { name: string; kind: string }[];
    const noBot = { ...t.deployExtra, credentials: creds.filter((c) => c.name !== 'slack-bot') };
    await expect(World.create('cybot', { ...teamWorld(t, { history: false }), deployExtra: noBot })).rejects.toThrow(
      /chat door: install\.botToken names no registry entry/,
    );
    const wrongKind = {
      ...t.deployExtra,
      credentials: creds.map((c) => (c.name === 'slack-bot' ? { ...c, kind: 'slack-app-token' } : c)),
    };
    await expect(
      World.create('cybotk', { ...teamWorld(t, { history: false }), deployExtra: wrongKind }),
    ).rejects.toThrow(/chat door: install\.botToken must be a slack-bot-token/);
  }, 60_000);

  it('fix-cht-shd X-4: no team door API token refuses the start, naming the chat door', async () => {
    t = await teamSetup({ history: false });
    await expect(World.create('cytok', { ...teamWorld(t, { history: false }), noTeamToken: true })).rejects.toThrow(
      /chat door: the team door's API token/,
    );
  }, 60_000);
});

async function slackToken(w: World): Promise<string> {
  return (await readFile(join(w.home, LOCAL_FILES.slackApiToken), 'utf8')).trim();
}
async function teamToken(w: World): Promise<string> {
  return (await readFile(join(w.home, LOCAL_FILES.slackTeamApiToken), 'utf8')).trim();
}
async function cliToken(w: World): Promise<string> {
  return (await readFile(join(w.home, LOCAL_FILES.apiToken), 'utf8')).trim();
}
