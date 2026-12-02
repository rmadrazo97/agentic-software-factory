// Server-side state of the page, in memory only (a restart signs everyone out, which is safe).
// Three kinds, each short-lived and capped:
// - a started sign-in: the OAuth `state` and PKCE verifier, bound to a pre-sign-in cookie, so a
//   callback is consumed only in the browser that started it (login CSRF);
// - a session: the forge identity and its user token, behind a random cookie;
// - an accept nonce: one per brief view, bound to the session, the key and the snapshot shown
//   (version and hash), consumed by the first POST that presents it, whatever the outcome.
// Every secret handed to a browser is 32 random bytes. Cookies, states and nonces are keyed by
// their SHA-256 and never stored raw; the CSRF token, which each form carries, is compared in
// constant time.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AcceptScreenLimits } from './config.js';
import type { ForgeIdentity } from './idp.js';

export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function digest(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** Constant-time string equality (lengths are not secret here). */
export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
export function isSecretShape(s: string): boolean {
  return SECRET_RE.test(s);
}

/**
 * v1.x CHT (wave 2; correctness review 3): what a sign-in is for. `accept` and `install` open the
 * owner's session (owner only); `link` opens a link session for any forge identity, which the CHT
 * link page alone honours (it never shows or accepts a brief).
 */
export type LoginPurpose = 'accept' | 'link' | 'install';
/** The kind of a session: the owner's (`accept`, `install`), or a link session (the link page only). */
export type SessionKind = 'owner' | 'link';

export interface PendingLogin {
  /** digest of the pre-sign-in cookie that must come back with the callback. */
  browser: string;
  verifier: string;
  key: string;
  purpose: LoginPurpose;
  expiresAt: number;
}

export interface Snapshot {
  key: string;
  version: number;
  sha256: string;
}

interface NonceRecord extends Snapshot {
  expiresAt: number;
}

export interface Session {
  /** v1.x CHT: `owner` (opened only for the owner) or `link` (the link page only). */
  kind: SessionKind;
  /** The session cookie's digest: stable for the session, never the cookie itself (CHT's `ForgeSession.id`). */
  id: string;
  user: ForgeIdentity;
  /**
   * v1.x wave 1 fix (security review 2): digest of the session's path key, or null. On a loopback
   * origin a cookie reaches every port of the host (cookies have no port), so a local server on
   * another port gets it; the session then also needs this key, which only ever travels in this
   * origin's own URLs (`/s/<key>/…`), never in a cookie.
   */
  pathKey: string | null;
  /** The forge user token: handed only to the service's `accept`. */
  token: string;
  /** The per-session CSRF token (sent in each form, compared in constant time). */
  csrf: string;
  expiresAt: number;
  nonces: Map<string, NonceRecord>;
}

export type NonceProblem = 'unknown' | 'expired' | 'other-item';

/** Insertion-ordered map with a cap: the oldest entry goes first. */
function putCapped<V>(m: Map<string, V>, k: string, v: V, cap: number): void {
  m.delete(k);
  while (m.size >= cap) {
    const oldest = m.keys().next();
    if (oldest.done) break;
    m.delete(oldest.value);
  }
  m.set(k, v);
}

export class SessionStore {
  private readonly logins = new Map<string, PendingLogin>();
  private readonly sessions = new Map<string, Session>();
  // v1.x fix-cht-shd (security review w23 finding 2): link sign-ins and link sessions live in their
  // own capped maps. Any forge identity can open one, so a flood of them must never evict the
  // owner's session, the owner's pending sign-in or an install in flight; at most one live link
  // session per forge identity (a new one replaces the old).
  private readonly linkLogins = new Map<string, PendingLogin>();
  private readonly linkSessions = new Map<string, Session>();

  constructor(
    private readonly limits: AcceptScreenLimits,
    private readonly now: () => number,
  ) {}

  /** Counts, for tests and health: no secret leaves. */
  sizes(): { logins: number; sessions: number; nonces: number } {
    this.sweep();
    let nonces = 0;
    for (const s of this.sessions.values()) nonces += s.nonces.size;
    for (const s of this.linkSessions.values()) nonces += s.nonces.size;
    return {
      logins: this.logins.size + this.linkLogins.size,
      sessions: this.sessions.size + this.linkSessions.size,
      nonces,
    };
  }

  /** Starts a sign-in. Returns the OAuth state and the pre-sign-in cookie value. */
  startLogin(key: string, verifier: string, purpose: LoginPurpose = 'accept'): { state: string; browser: string } {
    this.sweep();
    const state = newSecret();
    const browser = newSecret();
    const link = purpose === 'link';
    putCapped(
      link ? this.linkLogins : this.logins,
      digest(state),
      { browser: digest(browser), verifier, key, purpose, expiresAt: this.now() + this.limits.loginMs },
      link ? this.limits.maxPendingLinkLogins : this.limits.maxPendingLogins,
    );
    return { state, browser };
  }

  /** Consumes a sign-in (single use): only with the state and the cookie of the same browser. */
  takeLogin(state: string, browser: string | null): PendingLogin | null {
    if (!isSecretShape(state)) return null;
    const k = digest(state);
    const from = this.logins.has(k) ? this.logins : this.linkLogins;
    const p = from.get(k);
    if (!p) return null;
    from.delete(k);
    if (p.expiresAt <= this.now()) return null;
    if (browser === null || !isSecretShape(browser) || !sameSecret(p.browser, digest(browser))) return null;
    return p;
  }

  /**
   * Opens a session; returns the cookie value and, with `withPathKey`, the path key the session's
   * URLs carry (both are needed then: `get(cookie, pathKey)`).
   */
  open(
    user: ForgeIdentity,
    token: string,
    tokenExpiresAt: number | null,
    withPathKey = false,
    kind: SessionKind = 'owner',
  ): { cookie: string; pathKey: string | null } {
    this.sweep();
    const id = newSecret();
    const pathKey = withPathKey ? newSecret() : null;
    const cap = this.now() + this.limits.sessionMs;
    if (kind === 'link') {
      for (const [k, v] of this.linkSessions) if (v.user.id === user.id) this.linkSessions.delete(k);
    }
    putCapped(
      kind === 'link' ? this.linkSessions : this.sessions,
      digest(id),
      {
        kind,
        id: digest(id),
        user,
        pathKey: pathKey === null ? null : digest(pathKey),
        token,
        csrf: newSecret(),
        expiresAt: tokenExpiresAt === null ? cap : Math.min(cap, tokenExpiresAt),
        nonces: new Map(),
      },
      kind === 'link' ? this.limits.maxLinkSessions : this.limits.maxSessions,
    );
    return { cookie: id, pathKey };
  }

  /**
   * The session of `cookie`. A session opened with a path key is returned only with that key; one
   * opened without is returned only without one.
   */
  get(cookie: string | null, pathKey: string | null = null): Session | null {
    const s = this.live(cookie);
    if (!s) return null;
    if (s.pathKey === null) return pathKey === null ? s : null;
    if (pathKey === null || !isSecretShape(pathKey) || !sameSecret(s.pathKey, digest(pathKey))) return null;
    return s;
  }

  /**
   * v1.x CHT: the session of `cookie` for the Slack install callback, which Slack's redirect reaches
   * without the path key (the manifest's one redirect URL). Safe there because the callback is also
   * bound to a single-use `state` that only Slack's redirect carries and to the install's own cookie
   * (`SlackInstall.finish`), and only an owner session is honoured.
   */
  getIgnoringPathKey(cookie: string | null): Session | null {
    return this.live(cookie);
  }

  close(cookie: string | null): void {
    if (cookie === null || !isSecretShape(cookie)) return;
    this.sessions.delete(digest(cookie));
    this.linkSessions.delete(digest(cookie));
  }

  /** The unexpired session of `cookie` in either map (an expired one is dropped). */
  private live(cookie: string | null): Session | null {
    if (cookie === null || !isSecretShape(cookie)) return null;
    const k = digest(cookie);
    const m = this.sessions.has(k) ? this.sessions : this.linkSessions;
    const s = m.get(k);
    if (!s) return null;
    if (s.expiresAt <= this.now()) {
      m.delete(k);
      return null;
    }
    return s;
  }

  /** One nonce per brief view, bound to this session and the snapshot shown. */
  issueNonce(s: Session, snap: Snapshot): string {
    const nonce = newSecret();
    const ttl = Math.min(this.now() + this.limits.nonceMs, s.expiresAt);
    putCapped(s.nonces, digest(nonce), { ...snap, expiresAt: ttl }, this.limits.maxNoncesPerSession);
    return nonce;
  }

  /** Single use: the nonce is gone after this call, whatever it returns. */
  takeNonce(s: Session, nonce: string, key: string): Snapshot | NonceProblem {
    if (!isSecretShape(nonce)) return 'unknown';
    const k = digest(nonce);
    const r = s.nonces.get(k);
    if (!r) return 'unknown';
    s.nonces.delete(k);
    if (r.expiresAt <= this.now()) return 'expired';
    if (r.key !== key) return 'other-item';
    return { key: r.key, version: r.version, sha256: r.sha256 };
  }

  private sweep(): void {
    const t = this.now();
    for (const logins of [this.logins, this.linkLogins]) {
      for (const [k, v] of logins) if (v.expiresAt <= t) logins.delete(k);
    }
    for (const sessions of [this.sessions, this.linkSessions]) {
      for (const [k, v] of sessions) {
        if (v.expiresAt <= t) {
          sessions.delete(k);
          continue;
        }
        for (const [nk, nv] of v.nonces) if (nv.expiresAt <= t) v.nonces.delete(nk);
      }
    }
  }
}
