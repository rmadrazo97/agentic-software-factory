// The off switch and the start-up check (plan-v1.x §1, inv-X-4). Absent `DeployConfig.accept`
// means no page: `resolveAcceptScreen` returns null and nothing is bound. Present but wrong fails
// closed and names itself (`AcceptScreenConfigError`, field paths only, never a value).
import { ForgeLoginSchema, ForgeUserIdSchema } from '@asf/api';
import { type AcceptBackend, AcceptDeployConfigSchema, DEFAULT_ACCEPT_LISTEN } from './backend.js';

export type IdentityClientKind = 'github-app' | 'oauth-app';

/** What the credential registry holds for the identity-only client, resolved by the service. */
export interface IdentityClientCredential {
  kind: IdentityClientKind;
  clientId: string;
  /** The client secret, read from its 0600 file by the service. Lives in memory only. */
  clientSecret: string;
}

export interface AcceptScreenLimits {
  /** A signed-in session's lifetime, capped by the user token's own expiry. Default 30 min. */
  sessionMs: number;
  /** An accept nonce's lifetime (one brief view, one POST). Default 5 min. */
  nonceMs: number;
  /** A started sign-in (state, PKCE verifier). Default 10 min. */
  loginMs: number;
  maxSessions: number;
  maxPendingLogins: number;
  /**
   * v1.x fix-cht-shd (security w23 finding 2): CHT link sessions and link sign-ins, capped apart
   * from the owner's so a flood of them never evicts the owner's.
   */
  maxLinkSessions: number;
  maxPendingLinkLogins: number;
  /** Outstanding nonces per session; the oldest is dropped. */
  maxNoncesPerSession: number;
  /** Form body bytes. */
  maxBodyBytes: number;
}

export const DEFAULT_LIMITS: AcceptScreenLimits = {
  sessionMs: 30 * 60_000,
  nonceMs: 5 * 60_000,
  loginMs: 10 * 60_000,
  maxSessions: 16,
  maxPendingLogins: 64,
  maxLinkSessions: 64,
  maxPendingLinkLogins: 64,
  maxNoncesPerSession: 8,
  maxBodyBytes: 4096,
};

// ---- v1.x CHT (wave 2): the team chat pages on this page server ----
/** A session as the chat pages see it: its digest, the forge identity and the per-session CSRF token. */
export interface ChatPageSession {
  id: string;
  user: { id: number; login: string };
  csrf: string;
}

/** A page the chat port renders: fixed, escaped HTML with no script and no style. */
export interface ChatPageAnswer {
  status: number;
  html: string;
}

/**
 * The team chat door's pages (plan-v1.x CHT), mounted only when the service passes this port
 * (`DeployConfig.chat` set). The link page runs in a *link* session (any forge identity; it can
 * never show or accept a brief: correctness review 3); the install runs in the owner's session.
 */
export interface ChatPagesPort {
  linkGet(s: ChatPageSession): ChatPageAnswer;
  linkPost(s: ChatPageSession, form: Readonly<Record<string, string | undefined>>): Promise<ChatPageAnswer>;
  installStart(s: ChatPageSession): { location: string; browserCookie: string } | { refused: string };
  installFinish(
    s: ChatPageSession,
    query: { code: string | null; state: string | null; error: string | null },
    browserCookie: string | null,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Told of each identity signed in for the link page (the service remembers the login in memory). */
  signedIn?(u: { id: number; login: string }): void;
}
// ---- end v1.x CHT ----

/** Resolved options of a running page. */
export interface AcceptScreenOptions {
  /** The page's public origin (`DeployConfig.accept.url`), no path. */
  origin: string;
  listen: { host: '127.0.0.1' | '::1'; port: number };
  identity: IdentityClientCredential;
  /** The factory App's client ID: its user tokens are refused (they carry write rights). */
  factoryClientId: string | null;
  /** Who may accept: the configured owner (the one level in v0.x). */
  owner: { id: number; login: string };
  /** GitHub web origin (authorize, token) and REST base. Defaults: github.com, api.github.com. */
  idp: { webBaseUrl: string; apiBaseUrl: string };
  backend: AcceptBackend;
  /** v1.x CHT: the chat pages; absent (the default): no chat route exists (404). */
  chat?: ChatPagesPort;
  limits: AcceptScreenLimits;
  now: () => number;
  fetch: typeof fetch;
  /** Fixed event names and codes only; never a token, cookie, nonce or brief text. */
  log: (event: string, fields?: Record<string, string | number | boolean>) => void;
}

export interface ResolveDeps {
  /** Looks up a registry name; null when there is no such entry. */
  credential: (name: string) => IdentityClientCredential | null;
  factoryClientId: string | null;
  owner: { id: number; login: string };
  backend: AcceptBackend;
  /** v1.x CHT: the chat pages (`DeployConfig.chat` set). */
  chat?: ChatPagesPort;
  idp?: Partial<AcceptScreenOptions['idp']>;
  limits?: Partial<AcceptScreenLimits>;
  now?: () => number;
  fetch?: typeof fetch;
  log?: AcceptScreenOptions['log'];
}

export class AcceptScreenConfigError extends Error {
  override readonly name = 'AcceptScreenConfigError';
  constructor(
    readonly rule: string,
    message: string,
    readonly fields: readonly string[] = [],
  ) {
    super(`accept screen: ${message}`);
  }
}

const CLIENT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK.has(hostname);
}

/**
 * A host whose cookies every local port shares (security review 2): a loopback name or address, or
 * a `*.localhost` name (browsers resolve those to loopback). The page's session needs its path key there.
 */
export function isLoopbackOriginHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return isLoopbackHostname(h) || h === 'localhost.' || h.endsWith('.localhost') || h.endsWith('.localhost.');
}

/**
 * `DeployConfig.accept` → options, or null when absent (the module is off). Throws
 * `AcceptScreenConfigError` when present and wrong.
 */
export function resolveAcceptScreen(raw: unknown, deps: ResolveDeps): AcceptScreenOptions | null {
  if (raw === undefined || raw === null) return null;
  const parsed = AcceptDeployConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AcceptScreenConfigError(
      'invalid',
      'DeployConfig.accept is not valid',
      parsed.error.issues.map((i) => ['accept', ...i.path.map(String)].join('.')),
    );
  }
  const c = parsed.data;
  const origin = checkOrigin(c.url);
  const identity = deps.credential(c.oauthClient);
  if (!identity)
    throw new AcceptScreenConfigError('no-credential', 'oauthClient names no registry entry', ['accept.oauthClient']);
  if (identity.kind !== 'github-app' && identity.kind !== 'oauth-app') {
    throw new AcceptScreenConfigError('identity-kind', 'the identity client kind is unknown', ['accept.oauthClient']);
  }
  if (!CLIENT_ID_RE.test(identity.clientId) || identity.clientSecret.length === 0) {
    throw new AcceptScreenConfigError('identity-client', 'the identity client is incomplete', ['accept.oauthClient']);
  }
  if (deps.factoryClientId !== null && identity.clientId === deps.factoryClientId) {
    throw new AcceptScreenConfigError(
      'factory-client',
      "the identity client must not be the factory App: its user tokens carry the App's rights",
      ['accept.oauthClient'],
    );
  }
  if (!ForgeUserIdSchema.safeParse(deps.owner.id).success || !ForgeLoginSchema.safeParse(deps.owner.login).success) {
    throw new AcceptScreenConfigError('owner', 'the owner is not set', ['owner']);
  }
  const idp = {
    webBaseUrl: checkIdpUrl(deps.idp?.webBaseUrl ?? 'https://github.com', 'idp.webBaseUrl'),
    apiBaseUrl: checkIdpUrl(deps.idp?.apiBaseUrl ?? 'https://api.github.com', 'idp.apiBaseUrl'),
  };
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  for (const [k, v] of Object.entries(limits)) {
    if (!Number.isInteger(v) || v <= 0)
      throw new AcceptScreenConfigError('limits', 'a limit is not a positive integer', [k]);
  }
  return {
    origin,
    listen: c.listen ?? { ...DEFAULT_ACCEPT_LISTEN },
    identity: { ...identity },
    factoryClientId: deps.factoryClientId,
    owner: { ...deps.owner },
    idp,
    backend: deps.backend,
    ...(deps.chat ? { chat: deps.chat } : {}),
    limits,
    now: deps.now ?? Date.now,
    fetch: deps.fetch ?? fetch,
    log: deps.log ?? (() => {}),
  };
}

/** https anywhere (a TLS front), or plain http on loopback only. Origin only: no path, query, user. */
function checkOrigin(raw: string): string {
  const u = new URL(raw);
  const field = ['accept.url'];
  if (u.username || u.password) throw new AcceptScreenConfigError('url', 'the URL must not carry credentials', field);
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    throw new AcceptScreenConfigError('url', 'the URL must be an origin (no path, query or fragment)', field);
  }
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && isLoopbackHostname(u.hostname)) return u.origin;
  throw new AcceptScreenConfigError('url', 'the URL must be https, or http on loopback', field);
}

function checkIdpUrl(raw: string, field: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AcceptScreenConfigError('idp', 'the identity provider URL is not a URL', [field]);
  }
  const ok = u.protocol === 'https:' || (u.protocol === 'http:' && isLoopbackHostname(u.hostname));
  if (!ok || u.username || u.password || u.search || u.hash) {
    throw new AcceptScreenConfigError('idp', 'the identity provider URL must be https', [field]);
  }
  return u.href.replace(/\/+$/, '');
}
