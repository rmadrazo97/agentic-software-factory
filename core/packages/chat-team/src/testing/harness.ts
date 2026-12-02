// One team door wired the way the service would wire it, over the Slack HTTP fake: Web API client,
// DM poster, link book, stand-in service, door. Test code only.
import { resolveChat } from '../config.js';
import { CHAT_CREDENTIAL_KINDS, type ForgeSession } from '../contract.js';
import { createSlackPoster, linkedNotifier, startTeamDoor, type TeamDoor } from '../door.js';
import { toTeamInbound } from '../inbound.js';
import { ChatLinks, MemoryLinkStore } from '../link.js';
import { createSlackWeb, type SlackWeb } from '../slack-web.js';
import { commandEnvelope } from './envelopes.js';
import { FakeSlackApi } from './fake-slack-api.js';
import { fakePersonOf } from './person.js';
import { StubTeamService } from './team-service.js';

export const TEAM = 'T0TEAM001';
export const CHANNEL = 'C0TEAMCH1';
export const OTHER_CHANNEL = 'C0OTHERCH';
export const ORIGIN = 'https://factory.example.com';

export const PEOPLE = {
  alice: { id: 'U0ALICE01', name: 'alice', displayName: 'Alice', forge: { id: 101, login: 'alice-gh' } },
  bob: { id: 'U0BOB0001', name: 'bob', displayName: 'Bob', forge: { id: 102, login: 'bob-gh' } },
  stranger: { id: 'U0STRANGE', name: 'sam', displayName: 'Sam', forge: { id: 103, login: 'sam-gh' } },
  guest: { id: 'U0GUEST01', name: 'gina', displayName: 'Gina', forge: { id: 104, login: 'gina-gh' } },
} as const;

export function forgeSession(forge: { id: number; login: string }, n = 1): ForgeSession {
  return {
    id: `session-digest-${forge.id}-${n}`.padEnd(64, '0'),
    user: { ...forge },
    csrf: `csrf-${forge.id}-${n}`.padEnd(43, 'x'),
  };
}

export interface Harness {
  slack: FakeSlackApi;
  web: SlackWeb;
  links: ChatLinks;
  store: MemoryLinkStore;
  service: StubTeamService;
  door: TeamDoor;
  logs: string[];
  /** Delivers one raw Socket Mode envelope. */
  deliver(envelope: unknown): ReturnType<TeamDoor['handle']>;
  stop(): Promise<void>;
}

/** `history`: decision 65's factory setting; absent, off (the default: `/factory` in DMs only). */
export async function startHarness(o: { channels?: string[]; history?: boolean } = {}): Promise<Harness> {
  const slack = new FakeSlackApi({ team: { id: TEAM, name: 'Acme' } });
  await slack.start();
  for (const p of [PEOPLE.alice, PEOPLE.bob, PEOPLE.stranger]) {
    slack.addUser({ id: p.id, teamId: TEAM, name: p.name, displayName: p.displayName });
  }
  slack.addUser({ id: PEOPLE.guest.id, teamId: TEAM, name: 'gina', displayName: 'Gina', isRestricted: true });
  const chat = resolveChat(
    {
      kind: 'slack',
      workspace: TEAM,
      install: { oauthClient: 'slack-client', botToken: 'slack-bot', appToken: 'slack-app' },
      channels: o.channels ?? [CHANNEL],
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
      history: o.history === true,
    },
  );
  if (!chat) throw new Error('unreachable');
  const logs: string[] = [];
  const web = createSlackWeb({ baseUrl: slack.apiBase });
  const botToken = slack.issueBotToken();
  const poster = createSlackPoster({ web, botToken, log: (l) => logs.push(l) });
  const store = new MemoryLinkStore();
  const links = new ChatLinks({
    workspace: TEAM,
    store,
    personOf: fakePersonOf,
    // The scenario's people are all members; a stranger never reaches a forge session here.
    isMember: async () => true,
    notify: linkedNotifier(poster),
    log: (l) => logs.push(l),
  });
  const service = new StubTeamService(links);
  const who = await web.authTest(botToken);
  const door = startTeamDoor({
    chat,
    botUserId: who.userId ?? '',
    workspaceName: 'Acme',
    lookupUser: (id) => web.usersInfo(botToken, id),
    api: service,
    poster,
    log: (l) => logs.push(l),
  });
  return {
    slack,
    web,
    links,
    store,
    service,
    door,
    logs,
    deliver: (e) => door.handle(toTeamInbound(e)),
    stop: () => slack.stop(),
  };
}

/** Links a person the way they would: `link` in chat, the code from their DM, the page's two steps. */
export async function linkPerson(h: Harness, p: (typeof PEOPLE)[keyof typeof PEOPLE]): Promise<void> {
  await h.deliver(commandEnvelope({ team: TEAM, user: p.id, channel: h.slack.dmOf(p.id), text: 'link' }));
  const dm = h.slack.postsTo(p.id).at(-1) ?? '';
  const code = /\*([0-9A-Z]{5}-[0-9A-Z]{5})\*/.exec(dm)?.[1];
  if (!code) throw new Error('no code in the DM');
  const s = forgeSession(p.forge);
  const pre = await h.links.preview(s, { code, csrf: s.csrf });
  if (!pre.ok) throw new Error(`preview refused: ${pre.reason}`);
  const done = await h.links.confirm(s, { nonce: pre.preview.nonce, csrf: s.csrf });
  if (!done.ok) throw new Error(`confirm refused: ${done.reason}`);
}
