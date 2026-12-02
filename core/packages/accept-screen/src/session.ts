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

export interface PendingLogin {
  /** digest of the pre-sign-in cookie that must come back with the callback. */
  browser: string;
  verifier: string;
  key: string;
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
  user: ForgeIdentity;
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

  constructor(
    private readonly limits: AcceptScreenLimits,
    private readonly now: () => number,
  ) {}

  /** Counts, for tests and health: no secret leaves. */
  sizes(): { logins: number; sessions: number; nonces: number } {
    this.sweep();
    let nonces = 0;
    for (const s of this.sessions.values()) nonces += s.nonces.size;
    return { logins: this.logins.size, sessions: this.sessions.size, nonces };
  }

  /** Starts a sign-in. Returns the OAuth state and the pre-sign-in cookie value. */
  startLogin(key: string, verifier: string): { state: string; browser: string } {
    this.sweep();
    const state = newSecret();
    const browser = newSecret();
    putCapped(
      this.logins,
      digest(state),
      { browser: digest(browser), verifier, key, expiresAt: this.now() + this.limits.loginMs },
      this.limits.maxPendingLogins,
    );
    return { state, browser };
  }

  /** Consumes a sign-in (single use): only with the state and the cookie of the same browser. */
  takeLogin(state: string, browser: string | null): PendingLogin | null {
    if (!isSecretShape(state)) return null;
    const k = digest(state);
    const p = this.logins.get(k);
    if (!p) return null;
    this.logins.delete(k);
    if (p.expiresAt <= this.now()) return null;
    if (browser === null || !isSecretShape(browser) || !sameSecret(p.browser, digest(browser))) return null;
    return p;
  }

  /** Opens a session; returns the cookie value. */
  open(user: ForgeIdentity, token: string, tokenExpiresAt: number | null): string {
    this.sweep();
    const id = newSecret();
    const cap = this.now() + this.limits.sessionMs;
    putCapped(
      this.sessions,
      digest(id),
      {
        user,
        token,
        csrf: newSecret(),
        expiresAt: tokenExpiresAt === null ? cap : Math.min(cap, tokenExpiresAt),
        nonces: new Map(),
      },
      this.limits.maxSessions,
    );
    return id;
  }

  get(cookie: string | null): Session | null {
    if (cookie === null || !isSecretShape(cookie)) return null;
    const k = digest(cookie);
    const s = this.sessions.get(k);
    if (!s) return null;
    if (s.expiresAt <= this.now()) {
      this.sessions.delete(k);
      return null;
    }
    return s;
  }

  close(cookie: string | null): void {
    if (cookie !== null && isSecretShape(cookie)) this.sessions.delete(digest(cookie));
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
    for (const [k, v] of this.logins) if (v.expiresAt <= t) this.logins.delete(k);
    for (const [k, v] of this.sessions) {
      if (v.expiresAt <= t) {
        this.sessions.delete(k);
        continue;
      }
      for (const [nk, nv] of v.nonces) if (nv.expiresAt <= t) v.nonces.delete(nk);
    }
  }
}
