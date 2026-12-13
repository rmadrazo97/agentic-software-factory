// The whole path on loopback: link → sign-in on the (fake) forge → whole brief → typed key →
// the service's accept. Proves ACC-1 (forge session of the owner), ACC-2 (the snapshot shown is
// the one accepted) and ACC-3 (GET changes nothing; headers) on the happy path.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BRIEF, type BrowserResponse, field, type Harness, KEY, OWNER, startHarness } from './testing/index.js';

let h: Harness;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(() => h.close());

function expectHardened(r: BrowserResponse): void {
  expect(r.headers['cache-control']).toBe('no-store, max-age=0');
  expect(r.headers.pragma).toBe('no-cache');
  expect(r.headers['x-frame-options']).toBe('DENY');
  expect(r.headers['x-content-type-options']).toBe('nosniff');
  expect(r.headers['referrer-policy']).toBe('same-origin');
  expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  expect(r.body).not.toMatch(/<script/i);
}

describe('accept on the page (E-ACC-a, page half)', () => {
  it('an unauthenticated GET of the link shows a sign-in button and starts nothing', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
      expect(r.status).toBe(200);
      expectHardened(r);
      expect(r.headers['set-cookie']).toBeUndefined();
      expect(r.body).toContain('Sign in with GitHub');
      expect(r.body).not.toContain(BRIEF.title);
      expect(r.body).not.toContain(BRIEF.intent);
    }
    // An unknown key looks the same: a stranger learns nothing.
    const unknown = await h.browser.get(`${h.browser.at()}/accept/ASF-999`);
    expect(unknown.status).toBe(200);
    expect(unknown.body).toContain('Sign in with GitHub');
    expect(h.page.screen.sizes()).toEqual({ logins: 0, sessions: 0, nonces: 0 });
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('signs in, shows the whole brief, and accepts with the typed key', async () => {
    const cb = await h.signIn(h.browser, OWNER.login);
    expect(cb.status).toBe(303);
    // A loopback origin: the session's pages carry its path key (security review 2).
    expect(cb.location).toMatch(new RegExp(`^${h.origin}/s/[A-Za-z0-9_-]{43}/accept/${KEY}$`));
    expectHardened(cb);
    const setCookie = ([] as string[]).concat(cb.headers['set-cookie'] ?? []);
    const session = setCookie.find((c) => c.startsWith(`asf-accept-${new URL(h.origin).port}=`));
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/SameSite=Lax/);
    expect(session).toMatch(/Path=\//);

    const page = await h.browser.get(cb.location ?? '');
    expect(page.status).toBe(200);
    expectHardened(page);
    for (const s of [BRIEF.title, BRIEF.intent, ...BRIEF.acceptance, 'stripe-test', 'shop', OWNER.login])
      expect(page.body).toContain(s);
    const shown = (await h.service.brief(KEY))?.brief;
    expect(field(page.body, 'sha256')).toBe(shown?.sha256);
    expect(field(page.body, 'version')).toBe('1');

    const r = await h.browser.post(`${h.browser.at()}/accept/${KEY}`, {
      csrf: field(page.body, 'csrf') ?? '',
      nonce: field(page.body, 'nonce') ?? '',
      version: field(page.body, 'version') ?? '',
      sha256: field(page.body, 'sha256') ?? '',
      confirmKey: KEY,
    });
    expect(r.status).toBe(200);
    expectHardened(r);
    expect(r.body).toContain('is accepted');
    expect(h.service.accepted).toEqual([{ key: KEY, version: 1, sha256: shown?.sha256, by: OWNER.id }]);

    // The token went to the service's accept and, from there, only to `GET /user`.
    const token = h.service.acceptCalls[0]?.userToken ?? '';
    expect(token.startsWith('ghu_')).toBe(true);
    expect(h.idp.usesOf(token).every((u) => u.method === 'GET' && u.path === '/api/user')).toBe(true);
    // It never reached the browser.
    for (const res of [cb, page, r]) {
      expect(res.body).not.toContain(token);
      expect(JSON.stringify(res.headers)).not.toContain(token);
    }
    expect(JSON.stringify(h.events)).not.toContain(token);
  });

  it('a GET with a session reads only: no accept until the POST', async () => {
    await h.signIn(h.browser, OWNER.login);
    for (let i = 0; i < 3; i++) expect((await h.browser.get(`${h.browser.at()}/accept/${KEY}`)).status).toBe(200);
    expect(h.service.acceptCalls).toHaveLength(0);
    expect(h.service.accepted).toHaveLength(0);
  });

  it('a brief that is no longer a draft shows without a form', async () => {
    await h.signIn(h.browser, OWNER.login);
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    await h.browser.post(`${h.browser.at()}/accept/${KEY}`, {
      csrf: field(page.body, 'csrf') ?? '',
      nonce: field(page.body, 'nonce') ?? '',
      version: field(page.body, 'version') ?? '',
      sha256: field(page.body, 'sha256') ?? '',
      confirmKey: KEY,
    });
    const again = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(again.body).toContain('accepted; there is nothing to accept');
    expect(field(again.body, 'nonce')).toBeNull();
  });

  it('a brief that assumes something shows no form, and names the command that shows it all', async () => {
    h.service.revise(KEY, { ...BRIEF, assumptions: ['The old flag stays.'] });
    await h.signIn(h.browser, OWNER.login);
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(page.body).toContain(`Accept it on the CLI: factory accept ${KEY}`);
    expect(field(page.body, 'nonce')).toBeNull();
  });

  it('signs out', async () => {
    await h.signIn(h.browser, OWNER.login);
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    const out = await h.browser.post(`${h.browser.at()}/sign-out`, { csrf: field(page.body, 'csrf') ?? '' });
    expect(out.status).toBe(303);
    const after = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(after.body).toContain('Sign in with GitHub');
    expect(h.page.screen.sizes().sessions).toBe(0);
  });

  it('refuses other methods and unknown paths', async () => {
    expect((await h.browser.send('PUT', `${h.browser.at()}/accept/${KEY}`, '')).status).toBe(405);
    expect((await h.browser.get(`${h.browser.at()}/accept/not-a-key`)).status).toBe(404);
    expect((await h.browser.get(`${h.origin}/admin`)).status).toBe(404);
  });
});
