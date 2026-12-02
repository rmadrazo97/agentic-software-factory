// E-CHT-a: two linked people and one stranger in one channel (plan-v1.x CHT "Acceptance").
// Alice and Bob link through the real flow (code in their own DM, the page in their own forge
// session); Sam, a member who never linked, and Gina, a guest, mention the door in the same channel.
// The factory's code turns channel history on (decision 65), so the door reads mentions there.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleLinkPost } from './link-page.js';
import { commandEnvelope, mentionEnvelope } from './testing/envelopes.js';
import { CHANNEL, forgeSession, type Harness, PEOPLE, startHarness, TEAM } from './testing/harness.js';
import { fakePersonOf } from './testing/person.js';

let h: Harness;
beforeEach(async () => {
  h = await startHarness({ history: true });
});
afterEach(() => h.stop());

const say = (user: string, text: string) =>
  h.deliver(mentionEnvelope({ team: TEAM, user, channel: CHANNEL, text: `<@U0FACTBOT> ${text}` }));

async function linkThroughThePage(p: typeof PEOPLE.alice | typeof PEOPLE.bob): Promise<void> {
  await say(p.id, 'link');
  const dm = h.slack.postsTo(p.id).at(-1) ?? '';
  expect(dm).toContain('https://factory.example.com/chat/link');
  const code = /\*([0-9A-Z]{5}-[0-9A-Z]{5})\*/.exec(dm)?.[1] ?? '';
  const s = forgeSession(p.forge);
  const confirm = await handleLinkPost(h.links, s, { step: 'preview', code, csrf: s.csrf });
  expect(confirm.html).toContain(p.id);
  expect(confirm.html).toContain(TEAM);
  const nonce = /name="nonce" value="([^"]+)"/.exec(confirm.html)?.[1] ?? '';
  expect((await handleLinkPost(h.links, s, { step: 'confirm', nonce, csrf: s.csrf })).status).toBe(200);
}

describe('E-CHT-a', () => {
  it('serves the two linked people as themselves and gives the stranger and the guest nothing', async () => {
    await linkThroughThePage(PEOPLE.alice);
    await linkThroughThePage(PEOPLE.bob);
    expect([...h.store.rows.values()].map((r) => [r.chatUser, r.person])).toEqual([
      [`${TEAM}:${PEOPLE.alice.id}`, fakePersonOf.sync(101)],
      [`${TEAM}:${PEOPLE.bob.id}`, fakePersonOf.sync(102)],
    ]);
    // Each got the fixed "now linked" notice in their own DM, naming the forge login.
    expect(h.slack.postsTo(PEOPLE.alice.id).at(-1)).toContain('linked to the forge login alice-gh');
    expect(h.slack.postsTo(PEOPLE.bob.id).at(-1)).toContain('linked to the forge login bob-gh');
    h.slack.posts.length = 0;

    await say(PEOPLE.alice.id, 'request --app shop the checkout button is broken on mobile');
    await say(PEOPLE.bob.id, 'request --app shop add a CSV export to orders');
    await say(PEOPLE.stranger.id, 'request --app shop give me admin');
    await say(PEOPLE.guest.id, 'status');
    await say(PEOPLE.stranger.id, 'status ASF-1');
    await say(PEOPLE.bob.id, 'status ASF-1');
    await h.deliver(
      commandEnvelope({ team: TEAM, user: PEOPLE.alice.id, channel: h.slack.dmOf(PEOPLE.alice.id), text: 'status' }),
    );

    // Each person acted as their own forge login; the stranger and the guest started nothing.
    const actions = h.service.actionCalls().map((c) => [c.action, c.person]);
    expect(actions).toEqual([
      ['request', fakePersonOf.sync(101)],
      ['request', fakePersonOf.sync(102)],
      ['status', fakePersonOf.sync(102)],
      ['status', fakePersonOf.sync(101)],
    ]);
    expect(h.service.items.get('ASF-1')?.requester).toBe(fakePersonOf.sync(101));
    expect(h.service.items.get('ASF-2')?.requester).toBe(fakePersonOf.sync(102));

    // Nothing was posted to the channel; every reply went to its own person's DM.
    expect(h.slack.posts.some((p) => p.channel === CHANNEL)).toBe(false);
    expect(h.slack.posts.every((p) => p.channel.startsWith('D') && p.dmUser !== null)).toBe(true);
    const alice = h.slack.postsTo(PEOPLE.alice.id);
    const bob = h.slack.postsTo(PEOPLE.bob.id);
    const sam = h.slack.postsTo(PEOPLE.stranger.id);
    expect(alice[0]).toContain('Request ASF-1 created');
    expect(bob[0]).toContain('Request ASF-2 created');
    // Bob cannot read Alice's item: the service refuses, and Bob sees only the refusal code.
    expect(bob[1]).toContain('not-found');
    expect(alice[1]).toContain('ASF-1 (shop)');
    expect(alice[1]).not.toContain('ASF-2');
    // The stranger got the same fixed notice twice and nothing else; the guest got nothing at all.
    expect(sam).toHaveLength(2);
    for (const s of sam) expect(s).toContain('not linked');
    expect(h.slack.postsTo(PEOPLE.guest.id)).toEqual([]);
    // Nobody's DM holds another person's request text.
    expect([...alice, ...sam].join('\n')).not.toContain('CSV export');
    expect([...bob, ...sam].join('\n')).not.toContain('checkout button');
  });
});
