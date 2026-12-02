// CHT-2: a link is made only in a forge session, from a single-use code sent to the person's own
// DM that expires in 10 minutes; the page names the chat account and workspace and asks to
// confirm, so a link passed to someone else cannot bind their forge login to another chat account.
import { describe, expect, it } from 'vitest';
import { ChatLinks, LINK_CODE_TTL_MS, LINK_MAX_FAILURES, MemoryLinkStore } from './link.js';
import { handleLinkGet, handleLinkPost } from './link-page.js';
import { digest } from './secrets.js';
import { forgeSession } from './testing/harness.js';
import { fakePersonOf } from './testing/person.js';

const TEAM = 'T0TEAM001';
const ALICE_CHAT = { workspace: TEAM, user: 'U0ALICE01' };
const MALLORY_CHAT = { workspace: TEAM, user: 'U0MALLORY' };
const alice = forgeSession({ id: 101, login: 'alice-gh' });
const mallory = forgeSession({ id: 666, login: 'mallory-gh' });

function setup(o: { isMember?: (id: number) => Promise<boolean> } = {}) {
  let clock = 1_800_000_000_000;
  const store = new MemoryLinkStore();
  const notices: { user: string; login: string }[] = [];
  const logs: string[] = [];
  const links = new ChatLinks({
    workspace: TEAM,
    store,
    now: () => clock,
    personOf: fakePersonOf,
    notify: async (c, login) => {
      notices.push({ user: c.user, login });
    },
    log: (l) => logs.push(l),
    isMember: async () => true,
    ...o,
  });
  return { links, store, notices, logs, tick: (ms: number) => (clock += ms) };
}

const labels = { user: 'Alice (@alice)', workspace: 'Acme' };

describe('ChatLinks', () => {
  it("links the code holder's chat account to the confirming forge login, once", async () => {
    const { links, store, notices } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const pre = await links.preview(alice, { code: code.toLowerCase().replace('-', ' '), csrf: alice.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    expect(pre.preview).toMatchObject({ chat: ALICE_CHAT, labels, forgeLogin: 'alice-gh' });
    const done = await links.confirm(alice, { nonce: pre.preview.nonce, csrf: alice.csrf });
    expect(done).toEqual({ ok: true, chat: ALICE_CHAT });
    expect([...store.rows.values()]).toEqual([
      { chatUser: 'T0TEAM001:U0ALICE01', person: fakePersonOf.sync(101), linkedAt: expect.any(Date) },
    ]);
    expect(notices).toEqual([{ user: 'U0ALICE01', login: 'alice-gh' }]);
    expect(await links.resolve('T0TEAM001:U0ALICE01')).toBe(fakePersonOf.sync(101));
    // single use: the code and the nonce are spent
    expect(await links.confirm(alice, { nonce: pre.preview.nonce, csrf: alice.csrf })).toMatchObject({
      reason: 'bad-nonce',
    });
    expect(await links.preview(alice, { code, csrf: alice.csrf })).toMatchObject({ reason: 'bad-code' });
  });

  it('stores only digests: the code is in no live record', async () => {
    const { links } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    const state = JSON.stringify([...(links as unknown as { codes: Map<string, unknown> }).codes.entries()]);
    expect(state).not.toContain(code);
    expect(state).toContain(digest(code));
  });

  it('expires a code after ten minutes', async () => {
    const { links, tick } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    tick(LINK_CODE_TTL_MS);
    expect(await links.preview(alice, { code, csrf: alice.csrf })).toEqual({ ok: false, reason: 'bad-code' });
  });

  it('expires a code between preview and confirm', async () => {
    const { links, tick, store } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    const pre = await links.preview(alice, { code, csrf: alice.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    tick(LINK_CODE_TTL_MS);
    expect(await links.confirm(alice, { nonce: pre.preview.nonce, csrf: alice.csrf })).toMatchObject({ ok: false });
    expect(store.rows.size).toBe(0);
  });

  it('replaces an older code for the same account', async () => {
    const { links } = setup();
    const first = links.issueCode(ALICE_CHAT, labels).code;
    const second = links.issueCode(ALICE_CHAT, labels).code;
    expect(await links.preview(alice, { code: first, csrf: alice.csrf })).toMatchObject({ reason: 'bad-code' });
    expect(await links.preview(alice, { code: second, csrf: alice.csrf })).toMatchObject({ ok: true });
  });

  it('shows the victim whose chat account a passed-on code belongs to, and binds nothing on "not mine"', async () => {
    // Mallory asks for a code for Mallory's chat account and gets Alice to use it.
    const { links, store } = setup();
    const { code } = links.issueCode(MALLORY_CHAT, { user: 'IT Support (@mallory)', workspace: 'Acme' });
    const pre = await links.preview(alice, { code, csrf: alice.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    expect(pre.preview.chat.user).toBe('U0MALLORY');
    expect(pre.preview.labels.user).toBe('IT Support (@mallory)');
    expect(links.cancel(alice, { nonce: pre.preview.nonce, csrf: alice.csrf })).toBe(true);
    expect(store.rows.size).toBe(0);
    expect(await links.preview(alice, { code, csrf: alice.csrf })).toMatchObject({ reason: 'bad-code' });
  });

  it('lets only the first session that presents a code use it', async () => {
    const { links } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    expect(await links.preview(alice, { code, csrf: alice.csrf })).toMatchObject({ ok: true });
    expect(await links.preview(mallory, { code, csrf: mallory.csrf })).toEqual({ ok: false, reason: 'bad-code' });
    const aliceAgain = forgeSession({ id: 101, login: 'alice-gh' }, 2);
    expect(await links.preview(aliceAgain, { code, csrf: aliceAgain.csrf })).toEqual({ ok: false, reason: 'bad-code' });
  });

  it("binds a confirm nonce to its session and needs that session's CSRF token", async () => {
    const { links, store } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    const pre = await links.preview(alice, { code, csrf: alice.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    expect(await links.confirm(alice, { nonce: pre.preview.nonce, csrf: mallory.csrf })).toEqual({
      ok: false,
      reason: 'csrf',
    });
    expect(await links.confirm(mallory, { nonce: pre.preview.nonce, csrf: mallory.csrf })).toEqual({
      ok: false,
      reason: 'bad-nonce',
    });
    expect(store.rows.size).toBe(0);
    expect(await links.preview(alice, { code, csrf: 'wrong' })).toEqual({ ok: false, reason: 'csrf' });
  });

  it('locks a session out after five wrong codes', async () => {
    const { links } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    for (let i = 0; i < LINK_MAX_FAILURES; i += 1) {
      expect(await links.preview(mallory, { code: 'AAAAA-AAAAA', csrf: mallory.csrf })).toMatchObject({
        reason: 'bad-code',
      });
    }
    expect(await links.preview(mallory, { code, csrf: mallory.csrf })).toEqual({ ok: false, reason: 'locked' });
  });

  it('keeps one chat account per forge login and one forge login per chat account', async () => {
    const { links } = setup();
    const link = async (chat: typeof ALICE_CHAT, s: typeof alice) => {
      const { code } = links.issueCode(chat, labels);
      const pre = await links.preview(s, { code, csrf: s.csrf });
      if (!pre.ok) return pre.reason;
      const done = await links.confirm(s, { nonce: pre.preview.nonce, csrf: s.csrf });
      return done.ok ? 'ok' : done.reason;
    };
    expect(await link(ALICE_CHAT, alice)).toBe('ok');
    expect(await link(ALICE_CHAT, mallory)).toBe('already-linked');
    expect(await link({ workspace: TEAM, user: 'U0ALICE02' }, alice)).toBe('forge-taken');
    expect(await links.unlink('T0TEAM001:U0ALICE01')).toBe(true);
    expect(await links.resolve('T0TEAM001:U0ALICE01')).toBeNull();
  });

  it('links no forge login that is not a member', async () => {
    const { links, store } = setup({ isMember: async (id) => id === 101 });
    const { code } = links.issueCode(ALICE_CHAT, labels);
    const pre = await links.preview(mallory, { code, csrf: mallory.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    expect(await links.confirm(mallory, { nonce: pre.preview.nonce, csrf: mallory.csrf })).toEqual({
      ok: false,
      reason: 'not-member',
    });
    expect(store.rows.size).toBe(0);
  });

  it('refuses other workspaces and malformed accounts', async () => {
    const { links } = setup();
    expect(() => links.issueCode({ workspace: 'T0OTHER01', user: 'U0ALICE01' }, labels)).toThrow();
    expect(() => links.issueCode({ workspace: TEAM, user: 'not-a-user' }, labels)).toThrow();
    expect(await links.resolve('T0OTHER01:U0ALICE01')).toBeNull();
    expect(await links.resolve('garbage')).toBeNull();
  });

  it('logs no code, nonce, ID or login', async () => {
    const { links, logs } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    await links.preview(alice, { code: 'AAAAA-AAAAA', csrf: alice.csrf });
    const pre = await links.preview(alice, { code, csrf: alice.csrf });
    if (!pre.ok) throw new Error(pre.reason);
    await links.confirm(alice, { nonce: pre.preview.nonce, csrf: alice.csrf });
    const text = logs.join('\n');
    for (const s of [code, pre.preview.nonce, 'U0ALICE01', TEAM, 'alice-gh', '101']) expect(text).not.toContain(s);
  });
});

describe('link page', () => {
  it('asks for the code in a form, never in the URL', () => {
    const page = handleLinkGet(alice);
    expect(page.status).toBe(200);
    expect(page.html).toContain('<form method="post">');
    expect(page.html).toContain('name="code"');
    expect(page.html).toContain(`value="${alice.csrf}"`);
    expect(page.html).not.toMatch(/action="[^"]*\?/);
  });

  it('names the chat account and the workspace, labels and IDs, escaped, before anything binds', async () => {
    const { links, store } = setup();
    const { code } = links.issueCode(MALLORY_CHAT, {
      user: '<script>alert(1)</script> Alice "verified"',
      workspace: 'Acme <b>Corp</b>',
    });
    const page = await handleLinkPost(links, alice, { step: 'preview', code, csrf: alice.csrf });
    expect(page.status).toBe(200);
    expect(page.html).toContain('U0MALLORY');
    expect(page.html).toContain(TEAM);
    expect(page.html).toContain('alice-gh');
    expect(page.html).toContain('&#60;script&#62;');
    expect(page.html).not.toContain('<script>');
    expect(page.html).not.toContain('<b>Corp');
    expect(page.html).toContain('No, this is not my account');
    expect(store.rows.size).toBe(0);
  });

  it('runs the three steps end to end, and refuses a forged form', async () => {
    const { links, store } = setup();
    const { code } = links.issueCode(ALICE_CHAT, labels);
    const pre = await handleLinkPost(links, alice, { step: 'preview', code, csrf: alice.csrf });
    const nonce = /name="nonce" value="([^"]+)"/.exec(pre.html)?.[1] ?? '';
    expect((await handleLinkPost(links, alice, { step: 'confirm', nonce, csrf: 'forged' })).status).toBe(403);
    const done = await handleLinkPost(links, alice, { step: 'confirm', nonce, csrf: alice.csrf });
    expect(done.status).toBe(200);
    expect(done.html).toContain('Linked');
    expect(store.rows.size).toBe(1);
    expect((await handleLinkPost(links, alice, { step: 'what' })).status).toBe(400);
  });
});
