// Adapter configuration. `wiring.ts` (WP-10) builds it from the service config; the App key is
// read from its 0600 file there and lives only in this process's memory.
import { GitHubAllowance } from './allowance.js';

export interface GitHubForgeOptions {
  /** The GitHub App's numeric ID. */
  appId: number;
  /** The App's private key (PEM). Signs App JWTs; never written anywhere by this adapter. */
  privateKey: string;
  /**
   * The factory App's own client ID. A user token of this client is always refused: the App's
   * user tokens carry its write permissions, so they must never stand for the owner (review M1).
   */
  clientId?: string;
  /**
   * The identity-only client the CLI's device flow runs against (review M1): a GitHub App with no
   * permissions (`ghu_` tokens, expiring) or an OAuth App asked for no scopes (`gho_` tokens).
   * `verifyUserSession` accepts only a token GitHub names as this client (`x-oauth-client-id`,
   * required) that carries no OAuth scope. Without it, every user session is refused.
   */
  identityClient?: IdentityClient;
  /**
   * Remote MCP door (spec 5.2): the remote door App's client ID, a GitHub App with no permission that
   * a normal Claude chat signs in with. `verifyUserSession(t, { client: 'remote-door' })` accepts only
   * a `ghu_` token GitHub names as this client (`x-oauth-client-id`, required) that carries no OAuth
   * scope. Never the factory App or the identity client. Without it, every remote door session is
   * refused. It changes nothing for the identity client.
   */
  remoteDoorClientId?: string;
  /**
   * Console reviews (RV-4): the review App's client ID, a GitHub App with `pull_requests: write` and
   * nothing else, whose one-use user token sends a person's own review. `verifyReviewSession`
   * accepts only a `ghu_` token GitHub names as this client (`x-oauth-client-id`, required) that
   * carries no OAuth scope, and `submitReview` sends nothing without it. Never the factory App, the
   * identity client or the remote door client. Without it, every review session is refused.
   */
  reviewClientId?: string;
  /** Host folder for bare mirrors, one per repo (`<root>/<owner>/<name>.git`). */
  mirrorRoot: string;
  /** REST base URL. Default `https://api.github.com`. */
  apiBaseUrl?: string;
  /** Git base URL; a repo is `<gitBaseUrl>/<owner>/<name>.git`. Default `https://github.com`. */
  gitBaseUrl?: string;
  /**
   * Token prefixes `verifyUserSession` accepts before any call. Default: the one prefix of the
   * identity client's kind (`ghu_` or `gho_`). A PAT or installation token is refused.
   */
  userTokenPrefixes?: readonly string[];
  /** Retries for 5xx and network failures (Octokit retry plugin). Default 2. */
  retries?: number;
  /** Octokit's request throttling (spaces writes, waits on rate limits). Default true. */
  throttle?: boolean;
  /** Extra environment for git (for example `HTTPS_PROXY`, `GIT_SSL_CAINFO`); host config only. */
  gitEnv?: Record<string, string>;
  /** User-Agent on REST calls. */
  userAgent?: string;
  /** The App's hourly allowance, shared with the tracker door. Default: one of its own, not logged. */
  allowance?: GitHubAllowance;
}

export type IdentityClientKind = 'github-app' | 'oauth-app';

export interface IdentityClient {
  clientId: string;
  kind: IdentityClientKind;
}

/** The one token prefix the remote door client's tokens have: it is a GitHub App. */
export const REMOTE_DOOR_TOKEN_PREFIX = 'ghu_';

/** The one token prefix the review client's tokens have: it is a GitHub App. */
export const REVIEW_TOKEN_PREFIX = 'ghu_';

/** Token prefix GitHub gives a user token of each client kind. */
export const IDENTITY_TOKEN_PREFIX: Readonly<Record<IdentityClientKind, string>> = {
  'github-app': 'ghu_',
  'oauth-app': 'gho_',
};

const CLIENT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface ResolvedOptions {
  appId: number;
  privateKey: string;
  clientId: string | null;
  identityClient: IdentityClient | null;
  remoteDoorClientId: string | null;
  reviewClientId: string | null;
  mirrorRoot: string;
  apiBaseUrl: string;
  gitBaseUrl: string;
  userTokenPrefixes: readonly string[];
  retries: number;
  throttle: boolean;
  gitEnv: Record<string, string>;
  userAgent: string;
  allowance: GitHubAllowance;
}

export const DEFAULT_API_BASE_URL = 'https://api.github.com';
export const DEFAULT_GIT_BASE_URL = 'https://github.com';

/** The only variables `gitEnv` may set: proxy and CA settings. Nothing that changes git config. */
export const GIT_ENV_ALLOWED = [
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
  'ALL_PROXY',
  'all_proxy',
  'GIT_SSL_CAINFO',
  'GIT_SSL_CAPATH',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
] as const;

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

/** https only, except plain http to loopback (local test servers). No credentials in the URL. */
function checkBaseUrl(raw: string, what: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new TypeError(`${what} is not a URL`);
  }
  if (u.username || u.password) throw new TypeError(`${what} must not hold credentials`);
  if (u.search || u.hash) throw new TypeError(`${what} must not have a query or fragment`);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
    throw new TypeError(`${what} must be https (http only on loopback)`);
  }
  return raw.replace(/\/+$/, '');
}

export function resolveOptions(o: GitHubForgeOptions): ResolvedOptions {
  if (!Number.isInteger(o.appId) || o.appId <= 0) throw new TypeError('appId must be a positive integer');
  if (!o.privateKey.includes('PRIVATE KEY')) throw new TypeError('privateKey must be a PEM private key');
  if (!o.mirrorRoot) throw new TypeError('mirrorRoot is required');
  for (const k of Object.keys(o.gitEnv ?? {})) {
    if (!(GIT_ENV_ALLOWED as readonly string[]).includes(k)) throw new TypeError(`gitEnv may not set ${k}`);
  }
  const identity = o.identityClient ?? null;
  if (identity) {
    if (!CLIENT_ID_RE.test(identity.clientId)) throw new TypeError('identityClient.clientId is malformed');
    if (!(identity.kind in IDENTITY_TOKEN_PREFIX)) throw new TypeError('identityClient.kind is unknown');
    if (o.clientId !== undefined && identity.clientId === o.clientId) {
      throw new TypeError('the identity client must not be the factory App (its user tokens can write)');
    }
  }
  const remoteDoor = o.remoteDoorClientId ?? null;
  if (remoteDoor !== null) {
    if (!CLIENT_ID_RE.test(remoteDoor)) throw new TypeError('remoteDoorClientId is malformed');
    if (o.clientId !== undefined && remoteDoor === o.clientId) {
      throw new TypeError('the remote door client must not be the factory App (its user tokens can write)');
    }
    if (identity && remoteDoor === identity.clientId) {
      throw new TypeError('the remote door client must not be the identity client');
    }
  }
  const review = o.reviewClientId ?? null;
  if (review !== null) {
    if (!CLIENT_ID_RE.test(review)) throw new TypeError('reviewClientId is malformed');
    // One client, one token class: a review token must never pass as another client's, nor theirs as it.
    if (o.clientId !== undefined && review === o.clientId) {
      throw new TypeError('the review client must not be the factory App (its user tokens can write)');
    }
    if (identity && review === identity.clientId)
      throw new TypeError('the review client must not be the identity client');
    if (remoteDoor !== null && review === remoteDoor) {
      throw new TypeError('the review client must not be the remote door client');
    }
  }
  const prefixes = o.userTokenPrefixes ?? (identity ? [IDENTITY_TOKEN_PREFIX[identity.kind]] : ['ghu_']);
  if (prefixes.length === 0 || prefixes.some((p) => p.length < 4)) throw new TypeError('userTokenPrefixes too loose');
  return {
    appId: o.appId,
    privateKey: o.privateKey,
    clientId: o.clientId ?? null,
    identityClient: identity ? { ...identity } : null,
    remoteDoorClientId: remoteDoor,
    reviewClientId: review,
    mirrorRoot: o.mirrorRoot,
    apiBaseUrl: checkBaseUrl(o.apiBaseUrl ?? DEFAULT_API_BASE_URL, 'apiBaseUrl'),
    gitBaseUrl: checkBaseUrl(o.gitBaseUrl ?? DEFAULT_GIT_BASE_URL, 'gitBaseUrl'),
    userTokenPrefixes: prefixes,
    retries: o.retries ?? 2,
    throttle: o.throttle ?? true,
    gitEnv: { ...(o.gitEnv ?? {}) },
    userAgent: o.userAgent ?? 'asf-forge-github/0.1',
    allowance: o.allowance ?? new GitHubAllowance(),
  };
}
