// GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the owner's decision commands on the
// team door. The door is wired here with in-process ports (no Slack HTTP fake): `/factory` in a DM,
// a link book, the stand-in service.
// - Chat off: no `adjust`, `confirm` or `cancel` (not in help, unknown commands), `accept` is today's
//   hand-over (the service is not asked), `answer` is today's owner-only pointer.
// - Chat on: the owner's help lists the decisions; `accept` posts the whole brief, escaped as chat
//   text; `adjust … note`, `adjust … answers` + `confirm`, `cancel` and `answer` reach the service.
// - A linked non-owner's `accept` gets the accept-page hand-over; their adjust, cancel and answer
//   are refused `not-owner` by the service. An unlinked account reaches no decision.
import { beforeEach, describe, expect, it } from 'vitest';
import { parseAnswers, parseTeamCommand } from './commands.js';
import { resolveChat } from './config.js';
import { CHAT_CREDENTIAL_KINDS, type ChatUserKey } from './contract.js';
import { startTeamDoor, type TeamDoor } from './door.js';
import { toTeamInbound } from './inbound.js';
import { ChatLinks, MemoryLinkStore } from './link.js';
import type { SlackUser } from './slack-web.js';
import { commandEnvelope } from './testing/envelopes.js';
import { StubTeamService } from './testing/team-service.js';

const TEAM = 'T0TEAM001';
const ORIGIN = 'https://factory.example.com';
const OWNER = { id: 'U0OWNER01', person: '00000000-0000-4000-8000-0000000000a1' };
const MEMBER = { id: 'U0MEMBER1', person: '00000000-0000-4000-8000-0000000000b2' };
const STRANGER = { id: 'U0STRANGE' };

interface World {
  door: TeamDoor;
  service: StubTeamService;
  dms: { user: string; text: string }[];
}

async function world(): Promise<World> {
  const chat = resolveChat(
    { kind: 'slack', workspace: TEAM, install: { oauthClient: 'c', botToken: 'b', appToken: 'a' }, channels: [] },
    {
      accept: { url: ORIGIN },
      credentialKind: (n) =>
        n === 'c'
          ? CHAT_CREDENTIAL_KINDS.oauthClient
          : n === 'a'
            ? CHAT_CREDENTIAL_KINDS.appToken
            : CHAT_CREDENTIAL_KINDS.botToken,
      history: false,
    },
  );
  if (!chat) throw new Error('unreachable');
  const store = new MemoryLinkStore();
  for (const p of [OWNER, MEMBER]) {
    await store.insert({ chatUser: `${TEAM}:${p.id}` as ChatUserKey, person: p.person, linkedAt: new Date(0) });
  }
  const links = new ChatLinks({
    workspace: TEAM,
    store,
    personOf: async () => OWNER.person,
    isMember: async () => true,
    notify: async () => {},
  });
  const service = new StubTeamService(links);
  service.ownerPersons.add(OWNER.person);
  const dms: { user: string; text: string }[] = [];
  const user = (id: string): SlackUser => ({
    id,
    teamId: TEAM,
    name: id.toLowerCase(),
    displayName: id,
    deleted: false,
    isBot: false,
    isAppUser: false,
    isRestricted: false,
    isUltraRestricted: false,
    isStranger: false,
  });
  const door = startTeamDoor({
    chat,
    botUserId: 'U0FACTBOT',
    workspaceName: 'Acme',
    lookupUser: async (id) => user(id),
    api: service,
    poster: {
      async dm(u, text) {
        dms.push({ user: u, text });
        return true;
      },
    },
  });
  return { door, service, dms };
}

let w: World;
beforeEach(async () => {
  w = await world();
});

/** `/factory <text>` in the person's DM; the reply posted to them. */
async function say(user: string, text: string): Promise<{ outcome: unknown; reply: string }> {
  const before = w.dms.length;
  const outcome = await w.door.handle(
    toTeamInbound(commandEnvelope({ team: TEAM, user, channel: `D${user.slice(1)}`, text })),
  );
  const mine = w.dms.slice(before).filter((d) => d.user === user);
  return { outcome, reply: mine.at(-1)?.text ?? '' };
}

const decisionCalls = () =>
  w.service.actionCalls().filter((c) => ['accept', 'adjust', 'confirm', 'cancel', 'answer'].includes(c.action));

describe('GH-115 part 5: chat off (the default)', () => {
  it('help lists no decision; adjust, confirm and cancel are unknown commands', async () => {
    const help = await say(OWNER.id, 'help');
    expect(help.reply).not.toContain('adjust');
    expect(help.reply).not.toContain('cancel');
    expect(help.reply).not.toContain('confirm');
    for (const text of ['adjust GH-1 note use one array', 'confirm GH-1 v2', 'cancel GH-1']) {
      const r = await say(OWNER.id, text);
      expect(r.reply).toContain('I did not recognise that command.');
    }
    expect(decisionCalls()).toEqual([]);
  });

  it('accept stays today’s hand-over to the accept page, and the service decides nothing', async () => {
    const r = await say(OWNER.id, 'accept GH-1');
    expect(r.reply).toContain(`${ORIGIN}/accept/GH-1`);
    expect(r.reply).toContain('A click in chat cannot accept.');
    expect(decisionCalls()).toEqual([]);
  });

  it('answer keeps the team door’s owner-only pointer', async () => {
    const r = await say(OWNER.id, 'answer GH-1 1: CSV');
    expect(r.reply).toContain('`answer` is not a team command');
    expect(decisionCalls()).toEqual([]);
  });

  it('the parser offers no decision without the door on', () => {
    expect(parseTeamCommand('adjust GH-1 note x')).toEqual({ kind: 'help', problem: 'unknown' });
    expect(parseTeamCommand('cancel GH-1')).toEqual({ kind: 'help', problem: 'unknown' });
    expect(parseTeamCommand('confirm GH-1 v2')).toEqual({ kind: 'help', problem: 'unknown' });
    expect(parseTeamCommand('answer GH-1 1: x')).toEqual({ kind: 'owner-only', name: 'answer' });
  });
});

describe('GH-115 part 5: chat on', () => {
  beforeEach(() => {
    w.service.decisionOn = true;
  });

  it('the owner’s help lists the decisions; a member’s does not', async () => {
    const owner = await say(OWNER.id, 'help');
    expect(owner.reply).toContain('`adjust <key> note <text>`');
    expect(owner.reply).toContain('`confirm <key> v<version>`');
    expect(owner.reply).toContain('`cancel <key>');
    const member = await say(MEMBER.id, 'help');
    expect(member.reply).not.toContain('confirm');
  });

  it('accept posts the whole brief, escaped as chat text, and names the confirm', async () => {
    w.service.brief = { ...w.service.brief, title: 'Ship <@U0EVIL|x> & <https://evil.example|click>' };
    const r = await say(OWNER.id, 'accept gh-7');
    expect(r.reply).toContain('Brief GH-7 v2 (route direct)');
    expect(r.reply).toContain('*Intent:* The export prints JSON.');
    expect(r.reply).toContain("1. 'export --json' prints JSON");
    expect(r.reply).toContain('1. Lines or one array?');
    expect(r.reply).toContain('`/factory confirm GH-7 v2`');
    // No mention or link opens: `<` and `>` never reach Slack, `&` is escaped.
    expect(r.reply).not.toMatch(/<[@h]/);
    expect(r.reply).toContain('&amp;');
    expect(decisionCalls().map((c) => [c.action, c.input])).toEqual([['accept', { key: 'GH-7' }]]);
  });

  it('says that accepting takes the suggested answers, only where it does', async () => {
    const line = 'Accepting takes the suggested answers (in [brackets])';
    const r = await say(OWNER.id, 'accept GH-7');
    expect(r.reply).toContain(line);
    expect(r.reply).toContain('`/factory adjust GH-7 answers 1: ... 2: ...`');
    expect((await say(OWNER.id, 'adjust GH-7 answers 1: One array')).reply).not.toContain(line);
    const before = w.service.brief;
    for (const over of [{ route: 'spec' as const }, { questions: [] }]) {
      w.service.brief = { ...before, ...over };
      expect((await say(OWNER.id, 'accept GH-7')).reply).not.toContain(line);
    }
  });

  it('confirm repeats the key and the version; it accepts', async () => {
    const r = await say(OWNER.id, 'confirm GH-7 v2');
    expect(r.reply).toBe('Accepted GH-7: its run is queued.');
    expect(decisionCalls().at(-1)).toMatchObject({ action: 'confirm', input: { key: 'GH-7', version: 2 } });
    const stale = await say(OWNER.id, 'confirm GH-7 v1');
    expect(stale.reply).toContain('stale-version');
  });

  it('adjust … note and adjust … answers then confirm', async () => {
    const note = await say(OWNER.id, 'adjust GH-7 note Use one array, not lines');
    expect(note.reply).toContain('goes back to triage');
    expect(decisionCalls().at(-1)).toMatchObject({
      action: 'adjust',
      input: { key: 'GH-7', mode: 'triage', note: 'Use one array, not lines' },
    });
    const answers = await say(OWNER.id, 'adjust GH-7 answers 1: One array at 10:30 2: Keep it');
    expect(decisionCalls().at(-1)).toMatchObject({
      action: 'adjust',
      input: {
        key: 'GH-7',
        mode: 'answers',
        answers: [
          { n: 1, text: 'One array at 10:30' },
          { n: 2, text: 'Keep it' },
        ],
      },
    });
    expect(answers.reply).toContain('*Your answers:*');
    expect(answers.reply).toContain('accept it with these answers');
    expect(answers.reply).toContain('`/factory confirm GH-7 v2`');
    expect((await say(OWNER.id, 'confirm GH-7 v2')).reply).toContain('Accepted GH-7');
  });

  it('cancel with and without a reason; answer', async () => {
    expect((await say(OWNER.id, 'cancel GH-7')).reply).toBe('Cancelled GH-7.');
    expect(decisionCalls().at(-1)).toMatchObject({ action: 'cancel', input: { key: 'GH-7', reason: null } });
    await say(OWNER.id, 'cancel GH-7 duplicate');
    expect(decisionCalls().at(-1)).toMatchObject({ action: 'cancel', input: { key: 'GH-7', reason: 'duplicate' } });
    expect((await say(OWNER.id, 'answer GH-7 1: CSV 2: yes')).reply).toContain('Answered GH-7');
    expect(decisionCalls().at(-1)).toMatchObject({
      action: 'answer',
      input: {
        key: 'GH-7',
        answers: [
          { n: 1, text: 'CSV' },
          { n: 2, text: 'yes' },
        ],
      },
    });
  });

  it('an item that is not a person’s request gets the hand-over to the CLI or console', async () => {
    w.service.notPersonRequests.add('GH-9');
    for (const [text, cmd] of [
      ['accept GH-9', 'factory accept GH-9'],
      ['adjust GH-9 note x', 'factory adjust GH-9'],
      ['cancel GH-9', 'factory cancel GH-9'],
    ] as const) {
      const r = await say(OWNER.id, text);
      expect(r.reply).toContain(`\`${cmd}\``);
      expect(r.reply).toContain('Nothing was changed.');
    }
  });

  it('a malformed decision gets the form, and the service is not asked', async () => {
    for (const text of ['confirm GH-7', 'confirm GH-7 2', 'cancel GH-7 because', 'adjust GH-7', 'answer GH-7 CSV']) {
      expect((await say(OWNER.id, text)).reply).toContain('does not follow the command’s form');
    }
    expect((await say(OWNER.id, 'confirm nope v2')).reply).toContain('That needs an item key');
    expect(decisionCalls()).toEqual([]);
  });

  it('a linked non-owner: accept is the accept-page hand-over; adjust, cancel and answer are refused not-owner', async () => {
    const accept = await say(MEMBER.id, 'accept GH-7');
    expect(accept.reply).toContain(`${ORIGIN}/accept/GH-7`);
    expect(accept.reply).toContain('the owner accepts it');
    for (const text of ['adjust GH-7 note x', 'cancel GH-7', 'answer GH-7 1: x', 'confirm GH-7 v2']) {
      expect((await say(MEMBER.id, text)).reply).toBe('The factory refused that (refused: not-owner).');
    }
    expect(decisionCalls().every((c) => c.person === MEMBER.person)).toBe(true);
  });

  it('an unlinked account reaches no decision: one fixed DM', async () => {
    const r = await say(STRANGER.id, 'accept GH-7');
    expect(r.outcome).toEqual({ kind: 'unlinked', command: 'accept' });
    expect(r.reply).toContain('not linked');
    expect(decisionCalls()).toEqual([]);
  });

  it('a service that cannot say whether chat is on leaves the door off', async () => {
    w.service.decisionDoor = async () => {
      throw new Error('down');
    };
    const r = await say(OWNER.id, 'cancel GH-7');
    expect(r.reply).toContain('I did not recognise that command.');
    expect(decisionCalls()).toEqual([]);
  });
});

describe('GH-115 part 5: answers syntax', () => {
  it('splits at `<n>: ` only', () => {
    expect(parseAnswers('1: a b 2: c')).toEqual([
      { n: 1, text: 'a b' },
      { n: 2, text: 'c' },
    ]);
    expect(parseAnswers('1: meet at 10:30')).toEqual([{ n: 1, text: 'meet at 10:30' }]);
    expect(parseAnswers('a 1: b')).toBeNull();
    expect(parseAnswers('1: ')).toBeNull();
    expect(parseAnswers('9: x')).toBeNull();
    expect(parseAnswers('')).toBeNull();
  });
});
