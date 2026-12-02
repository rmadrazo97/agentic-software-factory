// Attacks on the page. Each one must end with nothing accepted (the stub service records every
// call it gets, and `accepted` stays empty) unless the test says otherwise.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BRIEF,
  type BrowserResponse,
  FACTORY_CLIENT,
  field,
  type Harness,
  KEY,
  OWNER,
  STRANGER,
  startHarness,
  type TestBrowser,
} from './testing/index.js';

let h: Harness;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(() => h.close());

/** Signs `b` in as the owner and opens the brief; returns the accept form's fields. */
async function openForm(b: TestBrowser = h.browser): Promise<Record<string, string>> {
  const cb = await h.signIn(b, OWNER.login);
  expect(cb.status).toBe(303);
  const page = await b.get(`${b.at()}/accept/${KEY}`);
  return formOf(page);
}

function formOf(page: BrowserResponse): Record<string, string> {
  const f: Record<string, string> = {};
  for (const n of ['csrf', 'nonce', 'version', 'sha256']) {
    const v = field(page.body, n);
    if (v === null) throw new Error(`no ${n} on the page`);
    f[n] = v;
  }
  return { ...f, confirmKey: KEY };
}

const post = (form: Record<string, string>, o: Parameters<TestBrowser['post']>[2] = {}, b: TestBrowser = h.browser) =>
  b.post(`${b.at()}/accept/${KEY}`, form, o);

function nothingAccepted(): void {
  expect(h.service.accepted).toHaveLength(0);
}

/** The page's cookie names on its loopback origin: named for its port (security review 2). */
const sessionCookie = () => `asf-accept-${new URL(h.origin).port}`;
const loginCookie = () => `asf-login-${new URL(h.origin).port}`;

describe('another local port (security review 2: cookies are not port-scoped)', () => {
  it('a server on another loopback port that gets the session cookie can neither read nor accept a brief', async () => {
    const form = await openForm();
    // What a dev server on 127.0.0.1:3000 receives from the owner's browser: every cookie of the host.
    const stolen = [...h.browser.cookies(new URL(h.origin).hostname)].map(([k, v]) => `${k}=${v}`).join('; ');
    expect(stolen).toContain(`${sessionCookie()}=`);
    // It replays them from loopback with the page's own Host and Origin (it can forge any header).
    const thief = h.newBrowser();
    const replay = { noCookies: true, headers: { cookie: stolen } };
    const link = await thief.get(`${h.origin}/accept/${KEY}`, replay);
    expect(link.status).toBe(200);
    expect(link.body).toContain('Sign in with GitHub');
    expect(link.body).not.toContain(BRIEF.title);
    expect(link.body).not.toMatch(/\/s\/[A-Za-z0-9_-]{43}/);
    expect(link.headers.location).toBeUndefined();
    // A guessed path key is no better, nor is the bare POST.
    const guessed = `${h.origin}/s/${'A'.repeat(43)}`;
    expect((await thief.get(`${guessed}/accept/${KEY}`, replay)).body).not.toContain(BRIEF.title);
    expect((await thief.post(`${h.origin}/accept/${KEY}`, form, replay)).status).toBe(401);
    expect((await thief.post(`${guessed}/accept/${KEY}`, form, replay)).status).toBe(401);
    nothingAccepted();
    // The owner's own page still accepts.
    expect((await post(form)).status).toBe(200);
  });

  it('the path key alone (a copied URL) is not a session either', async () => {
    const form = await openForm();
    const other = h.newBrowser();
    expect((await other.get(`${h.browser.at()}/accept/${KEY}`)).body).not.toContain(BRIEF.title);
    expect((await other.post(`${h.browser.at()}/accept/${KEY}`, form)).status).toBe(401);
    nothingAccepted();
  });

  it('the cookie names carry the port, so two pages on one host never read each other’s', async () => {
    const cb = await h.signIn(h.browser, OWNER.login);
    const names = ([] as string[]).concat(cb.headers['set-cookie'] ?? []).map((c) => c.split('=')[0]);
    expect(names).toContain(sessionCookie());
    expect(names).not.toContain('asf-accept');
  });
});

describe('cross-site requests', () => {
  it('refuses a cross-origin POST even with the session cookie and a valid form', async () => {
    const form = await openForm();
    const r = await post(form, { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
    expect(r.status).toBe(403);
    expect(h.service.acceptCalls).toHaveLength(0);
    nothingAccepted();
    // The real form still works afterwards: the forged POST consumed nothing.
    expect((await post(form)).status).toBe(200);
  });

  it.each([
    ['no Origin', { origin: null }],
    ['Origin null (sandboxed frame, opaque origin)', { origin: 'null' }],
    ['a sibling port on loopback', { origin: 'http://127.0.0.1:1' }],
    ['the right Origin but Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['the right Origin but Sec-Fetch-Site same-site', { 'sec-fetch-site': 'same-site' }],
    ['a text/plain body (a no-preflight CORS form)', { 'content-type': 'text/plain' }],
  ])('refuses a POST with %s', async (_n, headers) => {
    const form = await openForm();
    expect((await post(form, { headers })).status).toBe(403);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('refuses a sign-in started from another site (login CSRF)', async () => {
    const r = await h.browser.post(
      `${h.origin}/sign-in`,
      { key: KEY },
      { headers: { origin: 'https://evil.example' } },
    );
    expect(r.status).toBe(403);
    expect(h.page.screen.sizes().logins).toBe(0);
  });
});

describe('DNS rebinding', () => {
  it('answers nothing to another Host, on GET or POST, signed in or not', async () => {
    const form = await openForm();
    const port = new URL(h.origin).port;
    for (const host of [`evil.example:${port}`, `localhost:${port}`, `127.0.0.1:${Number(port) + 1}`]) {
      const g = await h.browser.get(`${h.browser.at()}/accept/${KEY}`, { headers: { host } });
      expect(g.status).toBe(421);
      expect(g.body).not.toContain(BRIEF.title);
      const p = await post(form, { headers: { host, origin: `http://${host}` } });
      expect(p.status).toBe(421);
    }
    expect(h.service.acceptCalls).toHaveLength(0);
  });
});

describe('the accept nonce', () => {
  it('is single use: a replayed POST is refused', async () => {
    const form = await openForm();
    expect((await post(form)).status).toBe(200);
    const replay = await post(form);
    expect(replay.status).toBe(409);
    expect(replay.body).toContain('already used or has expired');
    expect(h.service.acceptCalls).toHaveLength(1);
    expect(h.service.accepted).toHaveLength(1);
  });

  it('is consumed by a refused POST too (wrong typed key), so it cannot be retried', async () => {
    const form = await openForm();
    expect((await post({ ...form, confirmKey: 'ASF-13' })).status).toBe(422);
    expect((await post(form)).status).toBe(409);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('expires', async () => {
    const form = await openForm();
    h.clock.t += 5 * 60_000 + 1;
    expect((await post(form)).status).toBe(409);
    nothingAccepted();
  });

  it("is bound to its session: another browser's nonce is refused", async () => {
    const a = await openForm(h.browser);
    const other = h.newBrowser();
    const b = await openForm(other);
    // B's own CSRF token with A's nonce.
    expect((await post({ ...b, nonce: a.nonce ?? '' }, {}, other)).status).toBe(409);
    // A's whole form from B's browser: A's CSRF token does not match B's session.
    expect((await post(a, {}, other)).status).toBe(403);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('is bound to its item', async () => {
    h.service.addItem('ASF-13', 'shop', BRIEF);
    const form = await openForm();
    const r = await h.browser.post(`${h.browser.at()}/accept/ASF-13`, { ...form, confirmKey: 'ASF-13' });
    expect(r.status).toBe(409);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('refuses a missing or wrong CSRF token, missing or guessed nonce, and edited snapshot fields', async () => {
    const form = await openForm();
    const { csrf: _c, ...noCsrf } = form;
    expect((await post(noCsrf)).status).toBe(403);
    expect((await post({ ...form, csrf: 'x'.repeat(43) })).status).toBe(403);
    expect((await post({ ...form, nonce: 'A'.repeat(43) })).status).toBe(409);
    const { nonce: _n, ...noNonce } = form;
    expect((await post(noNonce)).status).toBe(409);
    // A fresh nonce, with the hash edited to that of another brief.
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect((await post({ ...formOf(page), sha256: 'f'.repeat(64) })).status).toBe(409);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('refuses duplicate fields and an oversized body', async () => {
    const form = await openForm();
    const dup = `${new URLSearchParams(form).toString()}&confirmKey=${KEY}`;
    expect((await h.browser.post(`${h.browser.at()}/accept/${KEY}`, dup)).status).toBe(400);
    const big = `${new URLSearchParams(form).toString()}&pad=${'x'.repeat(5000)}`;
    expect((await h.browser.post(`${h.browser.at()}/accept/${KEY}`, big)).status).toBe(413);
    expect(h.service.acceptCalls).toHaveLength(0);
  });
});

describe('wrong identity (ACC-1)', () => {
  it('a GitHub user who is not the owner gets no session and sees no brief', async () => {
    const cb = await h.signIn(h.browser, STRANGER.login);
    expect(cb.status).toBe(403);
    expect(([] as string[]).concat(cb.headers['set-cookie'] ?? []).some((c) => c.startsWith(`${sessionCookie()}=`))).toBe(
      false,
    );
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(page.body).toContain('Sign in with GitHub');
    expect(page.body).not.toContain(BRIEF.title);
    expect(h.page.screen.sizes().sessions).toBe(0);
  });

  it("refuses the factory App's token, a scoped token and one GitHub does not attribute", async () => {
    for (const quirks of [{ tokenClientId: FACTORY_CLIENT.clientId }, { scope: 'repo' }, { omitClientHeader: true }]) {
      h.idp.quirks = quirks;
      const b = h.newBrowser();
      const cb = await h.signIn(b, OWNER.login);
      expect(cb.status).toBe(403);
      expect((await b.get(`${b.at()}/accept/${KEY}`)).body).not.toContain(BRIEF.title);
    }
    expect(h.page.screen.sizes().sessions).toBe(0);
  });

  it("the service's own check refuses when the owner's session token stops working", async () => {
    const form = await openForm();
    // The token is revoked at the forge between sign-in and accept: the service's GET /user fails.
    h.idp.quirks = { omitClientHeader: true };
    const r = await post(form);
    expect(r.status).toBe(422);
    expect(r.body).toContain('bad-token');
    nothingAccepted();
  });

  it('a person who cancels on GitHub gets no session', async () => {
    const cb = await h.signIn(h.browser, 'nobody-signed-in');
    expect(cb.status).toBe(400);
    expect(h.page.screen.sizes().sessions).toBe(0);
  });
});

describe('the OAuth callback', () => {
  it("is consumed only in the browser that started it: an attacker's callback link signs no one in", async () => {
    const attacker = h.newBrowser();
    h.idp.signInAs(OWNER.login);
    const start = await attacker.post(`${h.origin}/sign-in`, { key: KEY });
    const approved = await attacker.get(start.location ?? '');
    const callback = approved.location ?? '';
    // The victim opens the attacker's callback URL (no pre-sign-in cookie in the victim's browser).
    const victim = await h.browser.get(callback);
    expect(victim.status).toBe(400);
    expect(h.page.screen.sizes().sessions).toBe(0);
  });

  it('is single use: a replayed callback is refused', async () => {
    h.idp.signInAs(OWNER.login);
    const start = await h.browser.post(`${h.origin}/sign-in`, { key: KEY });
    const approved = await h.browser.get(start.location ?? '');
    const login = h.browser.cookies(new URL(h.origin).hostname).get(loginCookie()) ?? '';
    expect((await h.browser.get(approved.location ?? '')).status).toBe(303);
    h.browser.cookies(new URL(h.origin).hostname).set(loginCookie(), login);
    expect((await h.browser.get(approved.location ?? '')).status).toBe(400);
    expect(h.page.screen.sizes().sessions).toBe(1);
  });

  it('expires', async () => {
    h.idp.signInAs(OWNER.login);
    const start = await h.browser.post(`${h.origin}/sign-in`, { key: KEY });
    const approved = await h.browser.get(start.location ?? '');
    h.clock.t += 10 * 60_000 + 1;
    expect((await h.browser.get(approved.location ?? '')).status).toBe(400);
  });
});

describe('the brief changed between view and accept (ACC-2)', () => {
  it('a new draft version: refused before the service is called', async () => {
    const form = await openForm();
    h.service.revise(KEY, { ...BRIEF, intent: 'Also delete the audit log.' });
    const r = await post(form);
    expect(r.status).toBe(409);
    expect(r.body).toContain('changed since it was shown');
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it('the same version with another body (another hash): refused', async () => {
    const form = await openForm();
    h.service.tamper(KEY, { ...BRIEF, acceptance: ['Anything goes'] });
    expect((await post(form)).status).toBe(409);
    expect(h.service.acceptCalls).toHaveLength(0);
  });

  it("a change inside the race window is caught by the service's own hash check", async () => {
    const form = await openForm();
    h.service.beforeAccept = () => {
      h.service.revise(KEY, { ...BRIEF, title: 'Something else' });
    };
    const r = await post(form);
    expect(r.status).toBe(409);
    expect(r.body).toContain('stale-version');
    expect(h.service.acceptCalls).toHaveLength(1);
    nothingAccepted();
  });

  it('accepting after viewing the new version accepts that version', async () => {
    await openForm();
    const v2 = h.service.revise(KEY, { ...BRIEF, title: 'Second take' });
    const page = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(page.body).toContain('Second take');
    expect((await post(formOf(page))).status).toBe(200);
    expect(h.service.accepted).toEqual([{ key: KEY, version: 2, sha256: v2.sha256, by: OWNER.id }]);
  });
});

describe('the session', () => {
  it('ends after its lifetime: the brief is hidden and accept is refused', async () => {
    const form = await openForm();
    h.clock.t += 30 * 60_000 + 1;
    expect((await h.browser.get(`${h.browser.at()}/accept/${KEY}`)).body).not.toContain(BRIEF.title);
    expect((await post(form)).status).toBe(401);
    nothingAccepted();
  });

  it('a tossed duplicate session cookie counts as none', async () => {
    const form = await openForm();
    const jar = h.browser.cookies(new URL(h.origin).hostname);
    const sid = jar.get(sessionCookie()) ?? '';
    expect(sid).not.toBe('');
    const r = await post(form, {
      noCookies: true,
      headers: { cookie: `${sessionCookie()}=${sid}; ${sessionCookie()}=${'B'.repeat(43)}` },
    });
    expect(r.status).toBe(401);
    nothingAccepted();
  });
});

describe('what the service returns is checked before it is shown', () => {
  it('an over-long or extra field is not rendered', async () => {
    await h.signIn(h.browser, OWNER.login);
    const good = await h.service.brief(KEY);
    h.service.rawView = () => ({ ...good, brief: { ...good?.brief, title: 'x'.repeat(81) } });
    const r = await h.browser.get(`${h.browser.at()}/accept/${KEY}`);
    expect(r.status).toBe(502);
    expect(r.body).not.toContain('x'.repeat(81));
    h.service.rawView = () => ({ ...good, injected: '<b>hi</b>' });
    expect((await h.browser.get(`${h.browser.at()}/accept/${KEY}`)).status).toBe(502);
  });

  it('a hostile brief is shown as text', async () => {
    h.service.addItem('ASF-66', 'shop', {
      ...BRIEF,
      title: '<script>alert(1)</script>',
      intent: `Click <a href="https://evil.example">here</a>${String.fromCodePoint(0x202e)}`,
    });
    await h.signIn(h.browser, OWNER.login, 'ASF-66');
    const r = await h.browser.get(`${h.browser.at()}/accept/ASF-66`);
    expect(r.status).toBe(200);
    expect(r.body).not.toMatch(/<script|<a href="https:\/\/evil/);
    expect(r.body).toContain('&lt;script&gt;');
    expect(r.body).toContain('\\u{202e}');
  });

  it('the factory being down fails closed', async () => {
    await h.signIn(h.browser, OWNER.login);
    h.service.down = true;
    expect((await h.browser.get(`${h.browser.at()}/accept/${KEY}`)).status).toBe(502);
  });
});
