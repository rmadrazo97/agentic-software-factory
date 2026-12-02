// The forge's OAuth web flow on the identity-only client (plan-v1.x ACC-S1; plan §10 review M1).
// GitHub's documented web application flow: the browser goes to `/login/oauth/authorize` with
// `client_id`, `redirect_uri`, `state` and a PKCE S256 challenge; the page exchanges the code at
// `/login/oauth/access_token` (JSON answer; errors come as 200 with `error`); then one
// `GET /user` names the person. The client can do nothing but prove who signed in: a token of any
// other client (the factory App's above all) or one with an OAuth scope is refused. The refresh
// token is dropped. No token is ever logged, rendered or put into an error.
import { createHash } from 'node:crypto';
import { ForgeLoginSchema } from '@asf/api';
import type { IdentityClientCredential } from './config.js';

/** Why the identity step failed. Fixed codes; the message is fixed text. */
export type IdentityRefusal =
  | 'idp-error' // the IdP answered with an error or not at all
  | 'bad-token' // the token is not one of the identity client's (wrong client, scopes, shape)
  | 'not-owner'; // a real identity, but not the person who may accept

export class IdentityRefused extends Error {
  override readonly name = 'IdentityRefused';
  constructor(readonly code: IdentityRefusal) {
    super(`the sign-in was not accepted (${code})`);
  }
}

export interface ForgeIdentity {
  id: number;
  login: string;
}

export interface UserToken {
  token: string;
  /** Epoch ms the token stops working; null when the IdP gave no expiry. */
  expiresAt: number | null;
}

const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const PREFIX: Readonly<Record<IdentityClientCredential['kind'], string>> = {
  'github-app': 'ghu_',
  'oauth-app': 'gho_',
};
const TIMEOUT_MS = 10_000;

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export function isAuthorizationCode(code: string): boolean {
  return CODE_RE.test(code);
}

export interface WebFlowOptions {
  webBaseUrl: string;
  apiBaseUrl: string;
  identity: IdentityClientCredential;
  factoryClientId: string | null;
  fetch: typeof fetch;
  now: () => number;
}

export class GitHubWebFlow {
  constructor(private readonly o: WebFlowOptions) {}

  /** Where the browser goes to sign in. `login` pre-fills the expected account (a hint only). */
  authorizeUrl(p: { redirectUri: string; state: string; codeChallenge: string; login?: string }): string {
    const u = new URL(`${this.o.webBaseUrl}/login/oauth/authorize`);
    u.searchParams.set('client_id', this.o.identity.clientId);
    u.searchParams.set('redirect_uri', p.redirectUri);
    u.searchParams.set('state', p.state);
    u.searchParams.set('code_challenge', p.codeChallenge);
    u.searchParams.set('code_challenge_method', 'S256');
    u.searchParams.set('allow_signup', 'false');
    if (p.login) u.searchParams.set('login', p.login);
    return u.href;
  }

  /** The code for a user token. Only the access token survives; the refresh token is dropped. */
  async exchange(p: { code: string; redirectUri: string; codeVerifier: string }): Promise<UserToken> {
    if (!isAuthorizationCode(p.code)) throw new IdentityRefused('idp-error');
    const body = new URLSearchParams({
      client_id: this.o.identity.clientId,
      client_secret: this.o.identity.clientSecret,
      code: p.code,
      redirect_uri: p.redirectUri,
      code_verifier: p.codeVerifier,
    });
    let json: unknown;
    try {
      const res = await this.o.fetch(`${this.o.webBaseUrl}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new IdentityRefused('idp-error');
      json = await res.json();
    } catch {
      throw new IdentityRefused('idp-error');
    }
    if (json === null || typeof json !== 'object') throw new IdentityRefused('idp-error');
    const j = json as Record<string, unknown>;
    if (j.error !== undefined) throw new IdentityRefused('idp-error');
    const token = j.access_token;
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new IdentityRefused('bad-token');
    if (!token.startsWith(PREFIX[this.o.identity.kind])) throw new IdentityRefused('bad-token');
    if (typeof j.token_type !== 'string' || j.token_type.toLowerCase() !== 'bearer') {
      throw new IdentityRefused('bad-token');
    }
    // The identity client is asked for no scope; a token that carries one is not its token.
    if (j.scope !== undefined && (typeof j.scope !== 'string' || j.scope.trim() !== '')) {
      throw new IdentityRefused('bad-token');
    }
    const expiresIn = j.expires_in;
    const expiresAt =
      typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
        ? this.o.now() + Math.floor(expiresIn) * 1000
        : null;
    return { token, expiresAt };
  }

  /**
   * One `GET /user`. Refused unless GitHub names the identity client (`x-oauth-client-id`, which
   * must be present: fail closed), that client is not the factory App, and no scope is reported.
   */
  async identify(token: string): Promise<ForgeIdentity> {
    if (!TOKEN_RE.test(token) || !token.startsWith(PREFIX[this.o.identity.kind]))
      throw new IdentityRefused('bad-token');
    let res: Response;
    let data: unknown;
    try {
      res = await this.o.fetch(`${this.o.apiBaseUrl}/user`, {
        method: 'GET',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      data = await res.json();
    } catch {
      throw new IdentityRefused('idp-error');
    }
    if (res.status === 401 || res.status === 403) throw new IdentityRefused('bad-token');
    if (!res.ok) throw new IdentityRefused('idp-error');
    const clientId = res.headers.get('x-oauth-client-id');
    if (clientId === null || clientId !== this.o.identity.clientId) throw new IdentityRefused('bad-token');
    if (this.o.factoryClientId !== null && clientId === this.o.factoryClientId) throw new IdentityRefused('bad-token');
    const scopes = res.headers.get('x-oauth-scopes');
    if (scopes !== null && scopes.trim() !== '') throw new IdentityRefused('bad-token');
    if (this.o.identity.kind === 'oauth-app' && scopes === null) throw new IdentityRefused('bad-token');
    if (data === null || typeof data !== 'object') throw new IdentityRefused('idp-error');
    const { id, login } = data as { id?: unknown; login?: unknown };
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) throw new IdentityRefused('idp-error');
    if (typeof login !== 'string' || !ForgeLoginSchema.safeParse(login).success) throw new IdentityRefused('idp-error');
    return { id, login };
  }
}
