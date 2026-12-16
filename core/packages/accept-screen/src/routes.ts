// The page's routes (plan-v1.x ACC; security 5, decision 24). The link holds the item key only.
//
//   GET  /accept/<key>  signed out: a sign-in button, no brief text. Signed in as the owner: the
//                       whole brief, its criteria and credential names, and the accept form.
//   POST /sign-in       starts the forge web flow (state + PKCE, bound to this browser).
//   GET  /callback      ends it: one code exchange, one `GET /user`, owner check, a session.
//   POST /accept/<key>  completes accept: the service's own `accept` action with the session's token.
//   POST /sign-out
//
// v1.x wave 1 fix (security review 2): on a loopback origin (`localhost`, `127.0.0.1`, `[::1]`,
// `*.localhost`), a cookie reaches every port of that host, so a dev server of agent-written code on
// another port would get the session cookie and could replay it from loopback. There the session
// is two secrets: the cookie (named for this port) and a path key that only this origin's own URLs
// carry (`/s/<path key>/accept/<key>`, `/s/<path key>/sign-out`; the callback redirects there). A
// request needs both; the bare link `/accept/<key>` always shows the sign-in button there, so it
// never reveals a path key. Other origins keep the `__Host-` cookie alone.
//
// Every request: loopback peer, Host equal to the configured origin's host (DNS rebinding), no
// caching, no framing, no script. Every POST: Origin equal to the configured origin (and
// `Sec-Fetch-Site: same-origin` when the browser sends it), a form body under a small cap, every
// field exactly once. A GET changes no item: a chat unfurler that fetches the link sees the
// sign-in button and starts nothing (ACC-3). The OAuth callback is a GET by the protocol; it only
// consumes a sign-in this browser started.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError, acceptCommand, WorkItemKeySchema } from '@asf/api';
import { type AcceptBriefView, AcceptBriefViewSchema } from './backend.js';
import { type AcceptScreenOptions, isLoopbackOriginHost } from './config.js';
import { GitHubWebFlow, IdentityRefused, pkceChallenge } from './idp.js';
import { briefPage, chatPage, chatSignInPage, csp, messagePage, type Rendered, signInPage } from './page.js';
import { type LoginPurpose, newSecret, type Session, SessionStore, sameSecret } from './session.js';

export interface AcceptScreen {
  handle(req: IncomingMessage, res: ServerResponse): void;
  /** Counts of live sign-ins, sessions and nonces (no secrets). */
  sizes(): { logins: number; sessions: number; nonces: number };
}

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_URL = 2048;
const FORM_TYPE = 'application/x-www-form-urlencoded';

class Reply {
  constructor(
    readonly status: number,
    readonly page: Rendered | null,
    readonly headers: Record<string, string | string[]> = {},
  ) {}
}

/** The link a door hands over (ACC-3): the origin and the item key, nothing else. */
export function acceptLink(origin: string, key: string): string {
  if (!WorkItemKeySchema.safeParse(key).success) throw new Error('not a work item key');
  return `${new URL(origin).origin}/accept/${key}`;
}

export function createAcceptScreen(o: AcceptScreenOptions): AcceptScreen {
  const store = new SessionStore(o.limits, o.now);
  const flow = new GitHubWebFlow({
    webBaseUrl: o.idp.webBaseUrl,
    apiBaseUrl: o.idp.apiBaseUrl,
    identity: o.identity,
    factoryClientId: o.factoryClientId,
    fetch: o.fetch,
    now: o.now,
  });
  const originUrl = new URL(o.origin);
  const expectedHost = originUrl.host.toLowerCase();
  const secure = originUrl.protocol === 'https:';
  const idpOrigin = new URL(o.idp.webBaseUrl).origin;
  const redirectUri = `${o.origin}/callback`;
  // Security review 2: on a loopback host every port shares cookies; the session needs a path key.
  const pathKeyed = isLoopbackOriginHost(originUrl.hostname);
  const port = originUrl.port || (secure ? '443' : '80');
  const COOKIE = pathKeyed
    ? { session: `asf-accept-${port}`, login: `asf-login-${port}` }
    : secure
      ? { session: '__Host-asf-accept', login: '__Host-asf-login' }
      : { session: 'asf-accept', login: 'asf-login' };
  const attrs = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const setCookie = (name: string, value: string, maxAgeS: number) => `${name}=${value}; ${attrs}; Max-Age=${maxAgeS}`;
  const clearCookie = (name: string) => `${name}=; ${attrs}; Max-Age=0`;

  const refuse = (status: number, rule: string, title: string, message: string, key: string | null = null): Reply => {
    o.log('accept.page.refused', { rule, status });
    return new Reply(
      status,
      messagePage(title, message, key ? { href: `/accept/${key}`, text: 'View the brief again' } : null),
    );
  };

  // ---- request plumbing ----

  function cookies(req: IncomingMessage): Map<string, string | null> {
    const out = new Map<string, string | null>();
    const raw = req.headers.cookie;
    if (typeof raw !== 'string') return out;
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i <= 0) continue;
      const name = part.slice(0, i).trim();
      const value = part.slice(i + 1).trim();
      // A name sent twice (cookie tossing) counts as absent: fail closed.
      out.set(name, out.has(name) ? null : value);
    }
    return out;
  }

  function postProblem(req: IncomingMessage): string | null {
    if (req.headers.origin !== o.origin) return 'origin';
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin') return 'fetch-site';
    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== FORM_TYPE) return 'content-type';
    return null;
  }

  async function readForm(req: IncomingMessage, allowed: readonly string[]): Promise<Map<string, string> | Reply> {
    const max = o.limits.maxBodyBytes;
    const declared = Number(req.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > max)
      return refuse(413, 'body-too-large', 'Refused', 'The form is too large.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      const b = c as Buffer;
      size += b.length;
      // Past the cap the body is drained, not kept; far past it the connection goes.
      if (size > 16 * max) return refuse(413, 'body-too-large', 'Refused', 'The form is too large.');
      if (size <= max) chunks.push(b);
    }
    if (size > max) return refuse(413, 'body-too-large', 'Refused', 'The form is too large.');
    const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const out = new Map<string, string>();
    for (const [k, v] of params) {
      if (!allowed.includes(k) || out.has(k)) return refuse(400, 'bad-form', 'Refused', 'The form is not valid.');
      out.set(k, v);
    }
    return out;
  }

  /** The session of this request: its cookie, and on a loopback origin the URL's path key too. */
  function sessionOf(req: IncomingMessage, pathKey: string | null): Session | null {
    if (pathKeyed && pathKey === null) return null;
    const s = store.get(cookies(req).get(COOKIE.session) ?? null, pathKeyed ? pathKey : null);
    // Security review 3: only the owner's sessions show or accept a brief. v1.x CHT (correctness
    // review 3): a link session (any forge identity, opened for the link page) never does.
    return s && s.kind === 'owner' && isOwner(s.user) ? s : null;
  }

  /** The URL prefix of a session's own pages: `/s/<path key>` on a loopback origin, else none. */
  const baseOf = (pathKey: string | null): string => (pathKeyed && pathKey !== null ? `/s/${pathKey}` : '');

  function isOwner(u: { id: number; login: string }): boolean {
    return u.id === o.owner.id && u.login.toLowerCase() === o.owner.login.toLowerCase();
  }

  async function readView(key: string): Promise<AcceptBriefView | null | 'unavailable'> {
    let raw: unknown;
    try {
      raw = await o.backend.brief(key);
    } catch {
      return 'unavailable';
    }
    if (raw === null) return null;
    // Fixed fields, capped lengths: anything else is not shown (fail closed).
    const parsed = AcceptBriefViewSchema.safeParse(raw);
    if (!parsed.success || parsed.data.key !== key) return 'unavailable';
    return parsed.data;
  }

  /** Why a brief cannot be accepted now; null when it can. */
  function notAcceptable(v: AcceptBriefView): string | null {
    const b = v.brief;
    if (!b) return 'This item has no brief yet.';
    if (b.status !== 'draft') return `This brief is ${b.status}; there is nothing to accept.`;
    if (!b.acceptable) return 'This route cannot be accepted yet.';
    if (Date.parse(b.expiresAt) <= o.now()) return 'This draft brief has expired.';
    // The service refuses these here: say so before the person types the key. Keep this the same as the
    // `page` column of `SHOWS` (service/src/intake/accept.ts); the service is the one that decides.
    if (b.undo || b.assumptions || b.onboardApp) {
      return `This brief has a part that this page does not show. Accept it on the CLI: ${acceptCommand(v.key)}`;
    }
    return null;
  }

  // ---- routes ----

  async function getBrief(req: IncomingMessage, key: string, pathKey: string | null): Promise<Reply> {
    const s = sessionOf(req, pathKey);
    if (!s) return new Reply(200, signInPage(key, idpOrigin));
    const view = await readView(key);
    if (view === 'unavailable')
      return refuse(502, 'backend', 'Not available', 'The factory could not show this brief.');
    if (view === null) return refuse(404, 'not-found', 'Not found', 'There is no such item.');
    const why = notAcceptable(view);
    const b = view.brief;
    const nonce = why === null && b ? store.issueNonce(s, { key, version: b.version, sha256: b.sha256 }) : null;
    return new Reply(200, briefPage({ view, login: s.user.login, csrf: s.csrf, nonce, why, base: baseOf(pathKey) }));
  }

  async function postSignIn(req: IncomingMessage): Promise<Reply> {
    const form = await readForm(req, o.chat ? ['key', 'for'] : ['key']);
    if (form instanceof Reply) return form;
    const key = form.get('key') ?? null;
    if (key !== null && !WorkItemKeySchema.safeParse(key).success) {
      return refuse(400, 'bad-form', 'Refused', 'The form is not valid.');
    }
    // v1.x CHT: a sign-in for the link page or the install (never with an item key).
    const purposeRaw = form.get('for') ?? null;
    if (purposeRaw !== null && ((purposeRaw !== 'link' && purposeRaw !== 'install') || key !== null)) {
      return refuse(400, 'bad-form', 'Refused', 'The form is not valid.');
    }
    const purpose: LoginPurpose = purposeRaw ?? 'accept';
    const verifier = newSecret();
    const { state, browser } = store.startLogin(key ?? '', verifier, purpose);
    const location = flow.authorizeUrl({
      redirectUri,
      state,
      codeChallenge: pkceChallenge(verifier),
      // The owner's login as a hint, except on the link page (anyone links their own account there).
      ...(purpose === 'link' ? {} : { login: o.owner.login }),
    });
    o.log('accept.page.sign-in.started');
    return new Reply(303, null, {
      location,
      'set-cookie': setCookie(COOKIE.login, browser, Math.floor(o.limits.loginMs / 1000)),
    });
  }

  async function getCallback(req: IncomingMessage, url: URL): Promise<Reply> {
    const clear = { 'set-cookie': clearCookie(COOKIE.login) };
    const one = (n: string) => (url.searchParams.getAll(n).length === 1 ? url.searchParams.get(n) : null);
    const state = one('state');
    const code = one('code');
    const pending = state === null ? null : store.takeLogin(state, cookies(req).get(COOKIE.login) ?? null);
    if (!pending) {
      const r = refuse(
        400,
        'bad-state',
        'Sign-in not valid',
        'This sign-in was not started in this browser, or it expired. Start again from the link.',
      );
      return new Reply(r.status, r.page, clear);
    }
    const back = pending.key || null;
    if (code === null) {
      const r = refuse(400, 'no-code', 'Sign-in cancelled', 'GitHub did not complete the sign-in.', back);
      return new Reply(r.status, r.page, clear);
    }
    let user: { id: number; login: string };
    let token: string;
    let expiresAt: number | null;
    try {
      ({ token, expiresAt } = await flow.exchange({ code, redirectUri, codeVerifier: pending.verifier }));
      user = await flow.identify(token);
    } catch (e) {
      const why = e instanceof IdentityRefused ? e.code : 'idp-error';
      const r = refuse(
        403,
        `sign-in-${why}`,
        'Sign-in refused',
        'GitHub did not confirm an identity this page accepts.',
        back,
      );
      return new Reply(r.status, r.page, clear);
    }
    if (pending.purpose === 'link' && o.chat) {
      // v1.x CHT: a link session, for any forge identity: it serves the link page only (membership
      // is read at confirm, CHT-2); it never shows or accepts a brief (correctness review 3).
      const linked = store.open(user, token, expiresAt, pathKeyed, 'link');
      o.chat.signedIn?.({ id: user.id, login: user.login });
      o.log('accept.page.sign-in.link');
      return new Reply(303, null, {
        location: `${baseOf(linked.pathKey)}/chat/link`,
        'set-cookie': [
          clearCookie(COOKIE.login),
          setCookie(COOKIE.session, linked.cookie, Math.floor(o.limits.sessionMs / 1000)),
        ],
      });
    }
    if (!isOwner(user)) {
      // A real identity, but not one who may accept (ACC-1): no session, nothing shown.
      const r = refuse(403, 'not-owner', 'Not allowed', 'Only the factory owner can see and accept briefs here.');
      return new Reply(r.status, r.page, clear);
    }
    const opened = store.open(user, token, expiresAt, pathKeyed);
    o.log('accept.page.sign-in.ok', { userId: user.id });
    const base = baseOf(opened.pathKey);
    const next = pending.purpose === 'install' && o.chat ? `${base}/chat/install` : null;
    return new Reply(303, null, {
      location: next ?? (back ? `${base}/accept/${back}` : `${base}/`),
      'set-cookie': [
        clearCookie(COOKIE.login),
        setCookie(COOKIE.session, opened.cookie, Math.floor(o.limits.sessionMs / 1000)),
      ],
    });
  }

  async function postAccept(req: IncomingMessage, key: string, pathKey: string | null): Promise<Reply> {
    const form = await readForm(req, ['csrf', 'nonce', 'version', 'sha256', 'confirmKey']);
    if (form instanceof Reply) return form;
    const s = sessionOf(req, pathKey);
    if (!s) {
      o.log('accept.page.refused', { rule: 'no-session', status: 401 });
      return new Reply(401, signInPage(key, idpOrigin, 'Your session ended. Sign in again, then accept.'));
    }
    const csrf = form.get('csrf');
    if (csrf === undefined || !sameSecret(csrf, s.csrf)) {
      return refuse(403, 'csrf', 'Refused', 'This form did not come from this page.', key);
    }
    // Single use: the nonce is consumed here, before any other check.
    const snap = store.takeNonce(s, form.get('nonce') ?? '', key);
    if (typeof snap === 'string') {
      return refuse(
        409,
        `nonce-${snap}`,
        'Form used or expired',
        'This accept form was already used or has expired.',
        key,
      );
    }
    if (form.get('version') !== String(snap.version) || form.get('sha256') !== snap.sha256) {
      return refuse(409, 'snapshot-mismatch', 'Refused', 'The form does not match the brief that was shown.', key);
    }
    const confirmKey = (form.get('confirmKey') ?? '').trim();
    if (confirmKey !== key) {
      return refuse(422, 'key-mismatch', 'Not accepted', 'The typed key is not the key of this item.', key);
    }
    // ACC-2: the brief must still be the snapshot shown; the service checks again on its side.
    const view = await readView(key);
    if (view === 'unavailable')
      return refuse(502, 'backend', 'Not available', 'The factory could not be reached.', key);
    const b = view?.brief ?? null;
    if (!view || !b || b.version !== snap.version || b.sha256 !== snap.sha256 || notAcceptable(view) !== null) {
      return refuse(409, 'brief-changed', 'Brief changed', 'The brief changed since it was shown. Read it again.', key);
    }
    try {
      const out = await o.backend.accept({
        key,
        confirmKey,
        version: snap.version,
        sha256: snap.sha256,
        userToken: s.token,
      });
      o.log('accept.page.accepted', { userId: s.user.id });
      return new Reply(200, messagePage('Accepted', `${out.key} is accepted. Run ${out.runId} is ${out.state}.`));
    } catch (e) {
      if (e instanceof ApiError) {
        return refuse(
          e.status >= 400 && e.status < 600 ? e.status : 502,
          e.rule ?? e.code,
          'Not accepted',
          `The factory refused (${e.rule ?? e.code}): ${e.message}`,
          key,
        );
      }
      return refuse(502, 'backend', 'Not available', 'The factory could not be reached.', key);
    }
  }

  async function postSignOut(req: IncomingMessage, pathKey: string | null): Promise<Reply> {
    const form = await readForm(req, ['csrf']);
    if (form instanceof Reply) return form;
    const c = cookies(req).get(COOKIE.session) ?? null;
    const s = store.get(c, pathKeyed ? pathKey : null);
    if (pathKeyed && !s) return new Reply(303, null, { location: '/' });
    const csrf = form.get('csrf');
    if (s && (csrf === undefined || !sameSecret(csrf, s.csrf))) {
      return refuse(403, 'csrf', 'Refused', 'This form did not come from this page.');
    }
    store.close(c);
    return new Reply(303, null, { location: '/', 'set-cookie': clearCookie(COOKIE.session) });
  }

  // ---- v1.x CHT (wave 2): the link page and the Slack install, only while `o.chat` is set ----
  const INSTALL_COOKIE = pathKeyed ? `asf-slack-install-${port}` : 'asf-slack-install';
  const installAttrs = `Path=/chat/install/callback; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

  /** The link session of this request (any forge identity); an owner session does not serve here. */
  function linkSessionOf(req: IncomingMessage, pathKey: string | null): Session | null {
    if (pathKeyed && pathKey === null) return null;
    const s = store.get(cookies(req).get(COOKIE.session) ?? null, pathKeyed ? pathKey : null);
    return s && s.kind === 'link' ? s : null;
  }

  const chatSession = (s: Session) => ({ id: s.id, user: { id: s.user.id, login: s.user.login }, csrf: s.csrf });
  const chatReply = (a: { status: number; html: string }) =>
    new Reply(a.status >= 200 && a.status < 600 ? a.status : 500, chatPage(a.html));

  function getLink(req: IncomingMessage, pathKey: string | null): Reply {
    const chat = o.chat;
    if (!chat) return refuse(404, 'not-found', 'Not found', 'There is nothing here.');
    const s = linkSessionOf(req, pathKey);
    if (!s) return new Reply(200, chatSignInPage('link', idpOrigin));
    return chatReply(chat.linkGet(chatSession(s)));
  }

  async function postLink(req: IncomingMessage, pathKey: string | null): Promise<Reply> {
    const chat = o.chat;
    if (!chat) return refuse(404, 'not-found', 'Not found', 'There is nothing here.');
    const form = await readForm(req, ['csrf', 'step', 'code', 'nonce']);
    if (form instanceof Reply) return form;
    const s = linkSessionOf(req, pathKey);
    if (!s) return new Reply(401, chatSignInPage('link', idpOrigin));
    return chatReply(await chat.linkPost(chatSession(s), Object.fromEntries(form)));
  }

  function getInstall(req: IncomingMessage, pathKey: string | null): Reply {
    const chat = o.chat;
    if (!chat) return refuse(404, 'not-found', 'Not found', 'There is nothing here.');
    const s = sessionOf(req, pathKey);
    if (!s) return new Reply(200, chatSignInPage('install', idpOrigin));
    const started = chat.installStart(chatSession(s));
    if ('refused' in started) {
      return refuse(403, 'install-not-owner', 'Not allowed', 'Only the factory owner can install.');
    }
    o.log('accept.page.install.started');
    return new Reply(302, null, {
      location: started.location,
      'set-cookie': `${INSTALL_COOKIE}=${started.browserCookie}; ${installAttrs}; Max-Age=600`,
    });
  }

  async function getInstallCallback(req: IncomingMessage, url: URL): Promise<Reply> {
    const chat = o.chat;
    if (!chat) return refuse(404, 'not-found', 'Not found', 'There is nothing here.');
    const clear = { 'set-cookie': `${INSTALL_COOKIE}=; ${installAttrs}; Max-Age=0` };
    // Slack's redirect carries no path key (see `getIgnoringPathKey`); an owner session alone serves.
    const s = store.getIgnoringPathKey(cookies(req).get(COOKIE.session) ?? null);
    if (s?.kind !== 'owner' || !isOwner(s.user)) {
      const r = refuse(401, 'install-no-session', 'Sign in first', 'Open the install page again and sign in.');
      return new Reply(r.status, r.page, clear);
    }
    const one = (n: string) => (url.searchParams.getAll(n).length === 1 ? url.searchParams.get(n) : null);
    const r = await chat.installFinish(
      chatSession(s),
      { code: one('code'), state: one('state'), error: one('error') },
      cookies(req).get(INSTALL_COOKIE) ?? null,
    );
    if (!r.ok) {
      const rule = /^[a-z-]{1,40}$/.test(r.reason) ? r.reason : 'refused';
      const x = refuse(
        400,
        `install-${rule}`,
        'Install refused',
        `The install was refused (${rule}); nothing was stored.`,
      );
      return new Reply(x.status, x.page, clear);
    }
    o.log('accept.page.install.done');
    return new Reply(
      200,
      messagePage('Installed', 'The chat app is installed. Restart the chat door to use it.'),
      clear,
    );
  }
  // ---- end v1.x CHT ----

  async function route(req: IncomingMessage): Promise<Reply> {
    const peer = req.socket.remoteAddress ?? '';
    if (!LOOPBACK_PEERS.has(peer)) return refuse(403, 'peer', 'Refused', 'Not a loopback connection.');
    // DNS rebinding: a page on another name that resolves here has another Host.
    const host = req.headers.host;
    if (typeof host !== 'string' || host.toLowerCase() !== expectedHost) {
      return refuse(421, 'host', 'Wrong host', 'This page answers only on its configured address.');
    }
    const rawUrl = req.url ?? '/';
    if (rawUrl.length > MAX_URL || !rawUrl.startsWith('/'))
      return refuse(414, 'url', 'Refused', 'The address is not valid.');
    const url = new URL(rawUrl, o.origin);
    // A session's own pages on a loopback origin: `/s/<path key>/…` (security review 2).
    const scoped = pathKeyed ? /^\/s\/([A-Za-z0-9_-]{43})(\/.*)$/.exec(url.pathname) : null;
    const pathKey = scoped?.[1] ?? null;
    const path = scoped?.[2] ?? url.pathname;
    const method = req.method ?? 'GET';
    const m = /^\/accept\/([^/]+)$/.exec(path);
    const key = m?.[1] && WorkItemKeySchema.safeParse(m[1]).success ? m[1] : null;
    // v1.x CHT: the chat pages exist only while the chat door is on.
    const chatPath = o.chat !== undefined && (path === '/chat/link' || path === '/chat/install');
    const chatCallback = o.chat !== undefined && !scoped && path === '/chat/install/callback';
    const known = scoped
      ? path === '/' || path === '/sign-out' || key !== null || chatPath
      : path === '/' ||
        path === '/callback' ||
        path === '/sign-in' ||
        path === '/sign-out' ||
        key !== null ||
        chatPath ||
        chatCallback;
    if (!known) return refuse(404, 'not-found', 'Not found', 'There is nothing here.');

    if (method === 'GET') {
      if (path === '/')
        return new Reply(200, messagePage('Accept a brief', 'Open the link from your hand-over message.'));
      if (path === '/callback') return getCallback(req, url);
      if (key !== null) return getBrief(req, key, pathKey);
      if (path === '/chat/link' && chatPath) return getLink(req, pathKey);
      if (path === '/chat/install' && chatPath) return getInstall(req, pathKey);
      if (chatCallback) return getInstallCallback(req, url);
    } else if (method === 'POST') {
      if (url.search !== '') return refuse(400, 'query', 'Refused', 'The address is not valid.');
      const problem = postProblem(req);
      if (problem) return refuse(403, problem, 'Refused', 'This form did not come from this page.');
      if (path === '/sign-in') return postSignIn(req);
      if (path === '/sign-out') return postSignOut(req, pathKey);
      if (key !== null) return postAccept(req, key, pathKey);
      if (path === '/chat/link' && chatPath) return postLink(req, pathKey);
    }
    return new Reply(405, messagePage('Not allowed', 'That method is not allowed here.'));
  }

  function send(res: ServerResponse, r: Reply): void {
    res.statusCode = r.status;
    res.setHeader('cache-control', 'no-store, max-age=0');
    res.setHeader('pragma', 'no-cache');
    res.setHeader('expires', '0');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    res.setHeader('content-security-policy', r.page?.csp ?? csp(null));
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    if (r.status === 405) res.setHeader('allow', 'GET, POST');
    if (r.page) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(r.page.html);
    } else {
      res.end();
    }
  }

  return {
    handle(req, res) {
      route(req)
        .catch(() => refuse(500, 'internal', 'Error', 'Something went wrong. Nothing was accepted.'))
        .then((r) => send(res, r))
        .catch(() => res.destroy());
    },
    sizes: () => store.sizes(),
  };
}
