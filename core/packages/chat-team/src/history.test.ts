// Decision 65 at the door: channel history is the factory's code (`factory.yaml`
// `spec.chat.history`), off by default. Off: the door works only through `/factory` in a DM, and
// reads nothing in a channel, not even a mention or the command typed there. On: mentions and the
// command in the channels the bot is in, narrowed to `DeployConfig.chat.channels` when it lists any.
import { afterEach, describe, expect, it } from 'vitest';
import { commandEnvelope, mentionEnvelope } from './testing/envelopes.js';
import { CHANNEL, type Harness, linkPerson, OTHER_CHANNEL, PEOPLE, startHarness, TEAM } from './testing/harness.js';

let h: Harness;
afterEach(() => h.stop());

const mention = (text: string, channel = CHANNEL) =>
  mentionEnvelope({ team: TEAM, user: PEOPLE.alice.id, channel, text: `<@U0FACTBOT> ${text}` });
const command = (text: string, channel: string) =>
  commandEnvelope({ team: TEAM, user: PEOPLE.alice.id, channel, text });

describe('history off (the default)', () => {
  it('serves /factory in a DM', async () => {
    h = await startHarness();
    await linkPerson(h, PEOPLE.alice);
    const out = await h.deliver(command('request fix the login page', h.slack.dmOf(PEOPLE.alice.id)));
    expect(out).toEqual({ kind: 'handled', command: 'request' });
    expect(h.service.actionCalls().map((c) => c.action)).toEqual(['request']);
  });

  it('reads no mention and no command in a channel, even a listed one, and calls nothing', async () => {
    h = await startHarness();
    await linkPerson(h, PEOPLE.alice);
    const calls = h.slack.calls.length;
    const posts = h.slack.posts.length;
    for (const e of [
      mention('request rotate the keys'),
      mention('status', OTHER_CHANNEL),
      command('request rotate the keys', CHANNEL),
      command('status', 'G0PRIVATE'),
    ]) {
      expect(await h.deliver(e)).toEqual({ kind: 'dropped', reason: 'history-off' });
    }
    expect(h.slack.calls.length).toBe(calls);
    expect(h.slack.posts.length).toBe(posts);
    expect(h.service.actionCalls()).toEqual([]);
    expect(h.door.counters()).toMatchObject({ 'history-off': 4 });
  });

  it('tells people to use /factory in a DM', async () => {
    h = await startHarness();
    await linkPerson(h, PEOPLE.alice);
    await h.deliver(command('help', h.slack.dmOf(PEOPLE.alice.id)));
    const help = h.slack.postsTo(PEOPLE.alice.id).at(-1) ?? '';
    expect(help).toContain('`/factory <command>` in a DM');
    expect(help).not.toContain('mention');
  });
});

describe('history on', () => {
  it('reads mentions in the listed channels only when the deployment lists any', async () => {
    h = await startHarness({ history: true });
    await linkPerson(h, PEOPLE.alice);
    expect(await h.deliver(mention('status'))).toEqual({ kind: 'handled', command: 'status' });
    expect(await h.deliver(mention('status', OTHER_CHANNEL))).toEqual({
      kind: 'dropped',
      reason: 'channel-not-allowed',
    });
    await h.deliver(mention('help'));
    expect(h.slack.postsTo(PEOPLE.alice.id).at(-1)).toContain('mention me in a channel');
  });

  it('reads any channel the bot is in when none is listed, and still posts only to DMs', async () => {
    h = await startHarness({ history: true, channels: [] });
    await linkPerson(h, PEOPLE.alice);
    expect(await h.deliver(mention('status', OTHER_CHANNEL))).toEqual({ kind: 'handled', command: 'status' });
    expect(await h.deliver(command('status', 'G0PRIVATE'))).toEqual({ kind: 'handled', command: 'status' });
    expect(h.slack.posts.every((p) => p.channel.startsWith('D') && p.dmUser !== null)).toBe(true);
  });
});
