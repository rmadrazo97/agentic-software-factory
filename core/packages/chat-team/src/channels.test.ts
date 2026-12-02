// CHT-1 and CHT-5 at the gate: the workspace in every team field; only mentions and the slash
// command are read; only DMs and listed channels; and the kinds the door ignores. Decision 65:
// with history off (the default) only the slash command in a DM; with it on and no channel listed,
// any channel the bot is in.
import { describe, expect, it } from 'vitest';
import { addressedText, checkTeamMessage, SeenIds } from './channels.js';
import { parseTeamCommand } from './commands.js';
import { toTeamInbound } from './inbound.js';
import { channelMessageEnvelope, commandEnvelope, mentionEnvelope } from './testing/envelopes.js';

const TEAM = 'T0TEAM001';
const cfg = { workspace: TEAM, history: true, channels: new Set(['C0TEAMCH1']) };
const off = { ...cfg, history: false };
const base = { team: TEAM, user: 'U0ALICE01', channel: 'C0TEAMCH1', text: '<@U0FACTBOT> status' };

function verdict(e: unknown) {
  return checkTeamMessage(toTeamInbound(e), cfg);
}

describe('toTeamInbound', () => {
  it('reads a mention and a command', () => {
    const m = toTeamInbound(mentionEnvelope(base));
    expect(m).toMatchObject({ via: 'mention', workspaceId: TEAM, userId: 'U0ALICE01', channelId: 'C0TEAMCH1' });
    expect(m.otherTeamIds).toEqual([TEAM, TEAM]);
    const c = toTeamInbound(commandEnvelope({ ...base, channel: 'D0ALICEDM', text: 'status' }));
    expect(c).toMatchObject({ via: 'command', command: '/factory', channelId: 'D0ALICEDM', text: 'status' });
    expect(c.dedupeId).toMatch(/trigger$/);
  });

  it('reads anything else as not addressed', () => {
    expect(toTeamInbound(channelMessageEnvelope(base)).via).toBe('other');
    expect(toTeamInbound({}).via).toBe('other');
    expect(toTeamInbound({ type: 'interactive', payload: {} }).via).toBe('other');
  });
});

describe('checkTeamMessage', () => {
  it('accepts a mention in a listed channel and a command in a DM or a listed channel', () => {
    expect(verdict(mentionEnvelope(base))).toEqual({ kind: 'accept', where: 'channel' });
    expect(verdict(commandEnvelope({ ...base, channel: 'D0ALICEDM' }))).toEqual({ kind: 'accept', where: 'dm' });
    expect(verdict(commandEnvelope(base))).toEqual({ kind: 'accept', where: 'channel' });
  });

  it('with history off (the default), reads /factory in a DM only (decision 65)', () => {
    const v = (e: unknown) => checkTeamMessage(toTeamInbound(e), off);
    expect(v(commandEnvelope({ ...base, channel: 'D0ALICEDM' }))).toEqual({ kind: 'accept', where: 'dm' });
    for (const e of [
      mentionEnvelope(base),
      mentionEnvelope({ ...base, channel: 'D0ALICEDM' }),
      mentionEnvelope({ ...base, channel: 'C0OTHERCH' }),
      commandEnvelope(base),
      commandEnvelope({ ...base, channel: 'G0PRIVATE' }),
    ]) {
      expect(v(e)).toEqual({ kind: 'drop', reason: 'history-off' });
    }
    // The workspace and addressing checks still come first.
    expect(v(mentionEnvelope({ ...base, team: 'T0OTHER01' }))).toEqual({ kind: 'drop', reason: 'wrong-workspace' });
    expect(v(channelMessageEnvelope(base))).toEqual({ kind: 'drop', reason: 'not-addressed' });
  });

  it('with history on and no channel listed, reads any channel the bot is in', () => {
    const all = { ...cfg, channels: new Set<string>() };
    const v = (e: unknown) => checkTeamMessage(toTeamInbound(e), all);
    expect(v(mentionEnvelope({ ...base, channel: 'C0OTHERCH' }))).toEqual({ kind: 'accept', where: 'channel' });
    expect(v(commandEnvelope({ ...base, channel: 'G0PRIVATE' }))).toEqual({ kind: 'accept', where: 'channel' });
    expect(v(mentionEnvelope({ ...base, event: { channel: 'X0NOTACHN' } }))).toEqual({
      kind: 'drop',
      reason: 'channel-not-allowed',
    });
  });

  const drops: [string, unknown, string][] = [
    ['another workspace', mentionEnvelope({ ...base, team: 'T0OTHER01' }), 'wrong-workspace'],
    ['a Slack Connect user', mentionEnvelope({ ...base, event: { user_team: 'T0OTHER01' } }), 'wrong-workspace'],
    ['a source team', mentionEnvelope({ ...base, event: { source_team: 'T0OTHER01' } }), 'wrong-workspace'],
    ['a shared channel', mentionEnvelope({ ...base, payload: { is_ext_shared_channel: true } }), 'wrong-workspace'],
    [
      'another context team',
      mentionEnvelope({ ...base, payload: { context_team_id: 'T0OTHER01' } }),
      'wrong-workspace',
    ],
    [
      'an enterprise install',
      mentionEnvelope({ ...base, payload: { is_enterprise_install: true } }),
      'wrong-workspace',
    ],
    ['an enterprise ID', commandEnvelope({ ...base, payload: { enterprise_id: 'E0GRID001' } }), 'wrong-workspace'],
    ['a team field that is not a string', mentionEnvelope({ ...base, event: { team: 42 } }), 'wrong-workspace'],
    ['no user', mentionEnvelope({ ...base, event: { user: undefined } }), 'wrong-workspace'],
    ['a plain channel message', channelMessageEnvelope(base), 'not-addressed'],
    ["another app's command", commandEnvelope({ ...base, payload: { command: '/deploy' } }), 'wrong-command'],
    ['an unlisted channel', mentionEnvelope({ ...base, channel: 'C0OTHERCH' }), 'channel-not-allowed'],
    ['an unlisted private channel', commandEnvelope({ ...base, channel: 'G0PRIVATE' }), 'channel-not-allowed'],
    ['no channel', mentionEnvelope({ ...base, event: { channel: undefined } }), 'channel-not-allowed'],
  ];
  it.each(drops)('drops %s', (_n, e, reason) => {
    expect(verdict(e)).toEqual({ kind: 'drop', reason });
  });

  const ignores: [string, unknown, string][] = [
    ['a bot', mentionEnvelope({ ...base, event: { bot_id: 'B0OTHER01' } }), 'bot'],
    ['an edit', mentionEnvelope({ ...base, event: { subtype: 'message_changed' } }), 'subtype'],
    ['a file', mentionEnvelope({ ...base, event: { files: [{ id: 'F1' }] } }), 'file'],
    ['no event ID', mentionEnvelope({ ...base, payload: { event_id: undefined } }), 'no-id'],
  ];
  it.each(ignores)('ignores %s', (_n, e, reason) => {
    expect(verdict(e)).toEqual({ kind: 'ignore', reason });
  });
});

describe('addressedText', () => {
  const at = (text: string) => addressedText(toTeamInbound(mentionEnvelope({ ...base, text })), 'U0FACTBOT');
  it('strips the leading mention', () => {
    expect(at('<@U0FACTBOT> status ASF-1')).toBe('status ASF-1');
    expect(at('  <@U0FACTBOT|factory>: ask why')).toBe('ask why');
  });
  it('does not read a mention that does not lead, or one of somebody else', () => {
    expect(at('thanks <@U0FACTBOT>')).toBeNull();
    expect(at('<@U0ALICE01> request delete prod')).toBeNull();
  });
  it('passes a command text as typed', () => {
    expect(addressedText(toTeamInbound(commandEnvelope({ ...base, text: 'help' })), 'U0FACTBOT')).toBe('help');
  });
});

describe('SeenIds', () => {
  it('says first time once', () => {
    const s = new SeenIds(2);
    expect(s.firstTime('a')).toBe(true);
    expect(s.firstTime('a')).toBe(false);
    s.firstTime('b');
    s.firstTime('c');
    expect(s.firstTime('a')).toBe(true);
  });
});

describe('parseTeamCommand', () => {
  it('reads the team commands', () => {
    expect(parseTeamCommand('request --app shop fix <https://evil.example/x|this>')).toEqual({
      kind: 'request',
      app: 'shop',
      text: 'fix <https://evil.example/x|this>',
    });
    expect(parseTeamCommand('request --app=shop x')).toEqual({ kind: 'request', app: 'shop', text: 'x' });
    expect(parseTeamCommand('Status asf-3')).toEqual({ kind: 'status', key: 'ASF-3' });
    expect(parseTeamCommand('status')).toEqual({ kind: 'status', key: null });
    expect(parseTeamCommand('ask why is checkout slow?\nstatus ASF-1')).toEqual({
      kind: 'ask',
      question: 'why is checkout slow?\nstatus ASF-1',
    });
    expect(parseTeamCommand('accept ASF-9')).toEqual({ kind: 'accept', key: 'ASF-9' });
    expect(parseTeamCommand('needs-you')).toEqual({ kind: 'needs-you' });
    expect(parseTeamCommand('link')).toEqual({ kind: 'link' });
    expect(parseTeamCommand('unlink')).toEqual({ kind: 'unlink' });
    expect(parseTeamCommand('')).toEqual({ kind: 'help', problem: null });
  });

  it('keeps owner actions off the team door', () => {
    for (const c of ['pause', 'resume', 'kill --all', 'onboard x', 'close ASF-1 done', 'answer ASF-1 1 x']) {
      expect(parseTeamCommand(c).kind).toBe('owner-only');
    }
  });

  it('reads bad input as help', () => {
    expect(parseTeamCommand('request')).toEqual({ kind: 'help', problem: 'empty' });
    expect(parseTeamCommand('request --app ../x y')).toEqual({ kind: 'help', problem: 'bad-app' });
    expect(parseTeamCommand('status nope')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseTeamCommand(`ask ${'x'.repeat(1001)}`)).toEqual({ kind: 'help', problem: 'too-long' });
    expect(parseTeamCommand('link someone-else')).toEqual({ kind: 'help', problem: 'bad-arguments' });
    expect(parseTeamCommand('rm -rf')).toEqual({ kind: 'help', problem: 'unknown' });
  });
});
