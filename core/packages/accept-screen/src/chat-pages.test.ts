// v1.x CHT (wave 2 wiring; correctness review 3, security review 3): the chat pages on the accept
// page server. Off (no `chat` port): no chat route exists. A link session is its own kind: any forge
// identity may hold one, it serves the link page only, and it never shows or accepts a brief. The
// install runs in the owner's session only; its callback needs that session and the port's checks.
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatPageSession, ChatPagesPort } from './config.js';
import { BRIEF, type Harness, KEY, OWNER, STRANGER, startHarness } from './testing/harness.js';
import { field, TestBrowser } from './testing/index.js';

function port(seen: { link: ChatPageSession[]; install: ChatPageSession[]; signedIn: number[] }): ChatPagesPort {
  return {
    linkGet: (s) => {
      seen.link.push(s);
      return {
        status: 200,
        html: `<form method="post"><input type="hidden" name="csrf" value="${s.csrf}"></form>link for ${s.user.login}`,
      };
    },
    linkPost: async (s, form) => {
      seen.link.push(s);
      return { status: form.csrf === s.csrf ? 200 : 403, html: `posted ${form.step ?? ''}` };
    },
    installStart: (s) => {
      seen.install.push(s);
      return s.user.id === OWNER.id
        ? { location: 'https://slack.example/authorize', browserCookie: 'c'.repeat(43) }
        : { refused: 'not-owner' };
    },
    installFinish: async (_s, q, cookie) =>
      q.state === 'good' && cookie === 'c'.repeat(43) ? { ok: true } : { ok: false, reason: 'unknown-state' },
    signedIn: (u) => seen.signedIn.push(u.id),
  };
}

describe('chat pages on the accept page', () => {
  let h: Harness | null = null;
  afterEach(async () => {
    await h?.close();
    h = null;
  });

  it('off: without the chat port no chat route exists, and sign-in takes no `for`', async () => {
    h = await startHarness();
    const b = h.newBrowser();
    expect((await b.get(`${h.origin}/chat/link`)).status).toBe(404);
    expect((await b.get(`${h.origin}/chat/install`)).status).toBe(404);
    expect((await b.get(`${h.origin}/chat/install/callback?state=good`)).status).toBe(404);
    expect((await b.post(`${h.origin}/sign-in`, { for: 'link' })).status).toBe(400);
  });

  it('a stranger gets a link session: the link page serves them, no brief ever does', async () => {
    const seen = { link: [] as ChatPageSession[], install: [] as ChatPageSession[], signedIn: [] as number[] };
    h = await startHarness({ chat: port(seen) });
    const b = h.newBrowser();
    expect((await b.get(`${h.origin}/chat/link`)).body).toContain('Link your chat account');
    h.idp.signInAs(STRANGER.login);
    const start = await b.post(`${h.origin}/sign-in`, { for: 'link' });
    // No owner login hint on a link sign-in: anyone links their own account.
    expect(new URL(start.location ?? '').searchParams.get('login')).toBeNull();
    const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
    expect(cb.status).toBe(303);
    expect(cb.location).toMatch(/\/s\/[A-Za-z0-9_-]{43}\/chat\/link$/);
    expect(seen.signedIn).toEqual([STRANGER.id]);
    const page = await b.get(cb.location ?? '');
    expect(page.body).toContain(`link for ${STRANGER.login}`);
    const posted = await b.post(cb.location ?? '', {
      csrf: field(page.body, 'csrf') ?? '',
      step: 'preview',
      code: 'X',
    });
    expect(posted.body).toContain('posted preview');
    // The link session reads no brief and accepts nothing, at its own prefix or bare.
    const base = (cb.location ?? '').replace(/\/chat\/link$/, '');
    for (const u of [`${base}/accept/${KEY}`, `${h.origin}/accept/${KEY}`]) {
      const r = await b.get(u);
      expect(r.body).toContain('Sign in with GitHub');
      expect(r.body).not.toContain(BRIEF.intent);
    }
    const accept = await b.post(`${base}/accept/${KEY}`, {
      csrf: 'x',
      nonce: 'x',
      version: '1',
      sha256: 'x',
      confirmKey: KEY,
    });
    expect(accept.status).toBe(401);
    expect(h.service.accepted).toEqual([]);
    // …and it cannot start an install.
    expect((await b.get(`${base}/chat/install`)).body).toContain('Install the chat app');
    expect(seen.install).toEqual([]);
  });

  it('the owner installs in an owner session; the callback needs that session; a form field cannot pick another purpose', async () => {
    const seen = { link: [] as ChatPageSession[], install: [] as ChatPageSession[], signedIn: [] as number[] };
    h = await startHarness({ chat: port(seen) });
    expect((await h.newBrowser().post(`${h.origin}/sign-in`, { for: 'admin' })).status).toBe(400);
    expect((await h.newBrowser().post(`${h.origin}/sign-in`, { for: 'link', key: KEY })).status).toBe(400);
    // No session: the callback is refused before the port is asked.
    expect((await new TestBrowser(h.origin).get(`${h.origin}/chat/install/callback?state=good&code=x`)).status).toBe(
      401,
    );
    const b = h.newBrowser();
    h.idp.signInAs(OWNER.login);
    const start = await b.post(`${h.origin}/sign-in`, { for: 'install' });
    const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
    expect(cb.location).toMatch(/\/chat\/install$/);
    const go = await b.get(cb.location ?? '');
    expect(go.status).toBe(302);
    expect(go.location).toBe('https://slack.example/authorize');
    expect(seen.install.map((s) => s.user.id)).toEqual([OWNER.id]);
    expect((await b.get(`${h.origin}/chat/install/callback?state=bad&code=x`)).status).toBe(400);
    // The install cookie was cleared by the refusal: a second try needs a new start.
    await b.get(cb.location ?? '');
    const done = await b.get(`${h.origin}/chat/install/callback?state=good&code=x`);
    expect(done.status).toBe(200);
    expect(done.body).toContain('installed');
  });

  it('fix-cht-shd (security w23 #2): a flood of link sign-ins never evicts the owner (session, pending sign-in)', async () => {
    const seen = { link: [] as ChatPageSession[], install: [] as ChatPageSession[], signedIn: [] as number[] };
    h = await startHarness({
      chat: port(seen),
      limits: { maxSessions: 2, maxPendingLogins: 2, maxLinkSessions: 2, maxPendingLinkLogins: 2 },
    });
    const harness = h;
    // The owner is signed in and reviewing; a second owner browser has a sign-in in flight.
    const owner = harness.newBrowser();
    const cb = await harness.signIn(owner, OWNER.login);
    expect(cb.status).toBe(303);
    const pendingOwner = harness.newBrowser();
    harness.idp.signInAs(OWNER.login);
    const ownerStart = await pendingOwner.post(`${harness.origin}/sign-in`, { key: KEY });
    const ownerApproved = await pendingOwner.get(ownerStart.location ?? '');
    // A stranger loops link sign-ins, far past every cap, each in a fresh browser.
    for (let i = 0; i < 6; i += 1) {
      const b = harness.newBrowser();
      harness.idp.signInAs(STRANGER.login);
      const start = await b.post(`${harness.origin}/sign-in`, { for: 'link' });
      const done = await b.get((await b.get(start.location ?? '')).location ?? '');
      expect(done.status).toBe(303);
    }
    // The owner's session still shows the brief, and the owner's started sign-in still completes.
    const page = await owner.get(cb.location ?? '');
    expect(page.body).toContain(BRIEF.intent);
    harness.idp.signInAs(OWNER.login);
    const finished = await pendingOwner.get(ownerApproved.location ?? '');
    expect(finished.status).toBe(303);
    expect(finished.location).toMatch(new RegExp(`/accept/${KEY}$`));
    // One live link session per forge identity: the stranger holds one, not six (or two).
    expect(harness.page.screen.sizes().sessions).toBe(3);
  });
});
