// Adapter configuration. `wiring.ts` (WP-10) builds it from the service config; the App key is
// read from its 0600 file there and lives only in this process's memory.

export interface GitHubForgeOptions {
  /** The GitHub App's numeric ID. */
  appId: number;
  /** The App's private key (PEM). Signs App JWTs; never written anywhere by this adapter. */
  privateKey: string;
  /**
   * The App's client ID (device flow). When set, a user token whose response names another
   * client (`x-oauth-client-id`) is refused. *(verify: whether GitHub sends it for `ghu_` tokens.)*
   */
  clientId?: string;
  /** Host folder for bare mirrors, one per repo (`<root>/<owner>/<name>.git`). */
  mirrorRoot: string;
  /** REST base URL. Default `https://api.github.com`. */
  apiBaseUrl?: string;
  /** Git base URL; a repo is `<gitBaseUrl>/<owner>/<name>.git`. Default `https://github.com`. */
  gitBaseUrl?: string;
  /**
   * Token prefixes `verifyUserSession` accepts before any call. Default `['ghu_']`: a GitHub App
   * user token, which is what the CLI's device flow yields. A PAT or OAuth-app token is refused.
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
}

export interface ResolvedOptions {
  appId: number;
  privateKey: string;
  clientId: string | null;
  mirrorRoot: string;
  apiBaseUrl: string;
  gitBaseUrl: string;
  userTokenPrefixes: readonly string[];
  retries: number;
  throttle: boolean;
  gitEnv: Record<string, string>;
  userAgent: string;
}

export const DEFAULT_API_BASE_URL = 'https://api.github.com';
export const DEFAULT_GIT_BASE_URL = 'https://github.com';
export const DEFAULT_USER_TOKEN_PREFIXES = ['ghu_'] as const;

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
  const prefixes = o.userTokenPrefixes ?? DEFAULT_USER_TOKEN_PREFIXES;
  if (prefixes.length === 0 || prefixes.some((p) => p.length < 4)) throw new TypeError('userTokenPrefixes too loose');
  return {
    appId: o.appId,
    privateKey: o.privateKey,
    clientId: o.clientId ?? null,
    mirrorRoot: o.mirrorRoot,
    apiBaseUrl: checkBaseUrl(o.apiBaseUrl ?? DEFAULT_API_BASE_URL, 'apiBaseUrl'),
    gitBaseUrl: checkBaseUrl(o.gitBaseUrl ?? DEFAULT_GIT_BASE_URL, 'gitBaseUrl'),
    userTokenPrefixes: prefixes,
    retries: o.retries ?? 2,
    throttle: o.throttle ?? true,
    gitEnv: { ...(o.gitEnv ?? {}) },
    userAgent: o.userAgent ?? 'asf-forge-github/0.1',
  };
}
