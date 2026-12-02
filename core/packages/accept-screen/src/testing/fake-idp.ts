// An HTTP fake of GitHub's OAuth web application flow and `GET /user`, built from the public docs
// (sources in core/.build/notes/ahead-v1x-accept.md):
// - `GET /login/oauth/authorize` (client_id, redirect_uri, state, code_challenge[_method], login,
//   allow_signup): the person approves on GitHub, which redirects to redirect_uri?code&state.
//   Here "who signs in" is set by the test (`signInAs`).
// - `POST /login/oauth/access_token` (client_id, client_secret, code, redirect_uri, code_verifier),
//   `Accept: application/json`: 200 with access_token, token_type "bearer", scope, and for a
//   GitHub App with expiring tokens expires_in, refresh_token, refresh_token_expires_in. Errors
//   are 200 with `error` and `error_description` (e.g. bad_verification_code).
// - `GET /user` (REST, under `/api`): the user; `X-OAuth-Client-Id` names the client the token
//   belongs to, `X-OAuth-Scopes` lists an OAuth App token's scopes (absent for GitHub App user
//   tokens). 401 "Bad credentials" otherwise.
// Codes are single use and expire in 10 minutes; PKCE S256 is checked when a challenge was sent.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeClient {
  clientId: string;
  clientSecret: string;
  kind: 'github-app' | 'oauth-app';
  /** The registered callback; a different redirect_uri is refused. */
  callbackUrl?: string;
}

export interface FakeUser {
  id: number;
  login: string;
}

interface CodeRecord {
  clientId: string;
  login: string;
  redirectUri: string;
  challenge: string | null;
  expiresAt: number;
}

interface TokenRecord {
  login: string;
  clientId: string;
  kind: FakeClient['kind'];
  scopes: string;
}

/** Ways the fake can misbehave, to test that the page refuses. */
export interface FakeIdpQuirks {
  /** Tokens from the next exchange are reported by `/user` as this client's. */
  tokenClientId?: string;
  /** Scopes granted to the next token (the identity client asks for none). */
  scope?: string;
  /** `/user` omits `X-OAuth-Client-Id`. */
  omitClientHeader?: boolean;
  /** The token endpoint answers with this error. */
  tokenError?: string;
}

export class FakeIdp {
  private readonly clients = new Map<string, FakeClient>();
  private readonly users = new Map<string, FakeUser>();
  private readonly codes = new Map<string, CodeRecord>();
  private readonly tokens = new Map<string, TokenRecord>();
  private signedIn: string | null = null;
  quirks: FakeIdpQuirks = {};
  /** Every request: method, path and which token (if any) it carried. */
  readonly log: { method: string; path: string; token: string | null }[] = [];

  private constructor(
    private readonly server: Server,
    readonly baseUrl: string,
  ) {}

  get apiBaseUrl(): string {
    return `${this.baseUrl}/api`;
  }

  static async start(): Promise<FakeIdp> {
    let idp: FakeIdp | null = null;
    const server = createServer((req, res) => {
      idp?.handle(req, res).catch(() => {
        res.statusCode = 500;
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen({ host: '127.0.0.1', port: 0 }, () => r()));
    const { port } = server.address() as AddressInfo;
    idp = new FakeIdp(server, `http://127.0.0.1:${port}`);
    return idp;
  }

  addClient(c: FakeClient): void {
    this.clients.set(c.clientId, c);
  }

  addUser(u: FakeUser): void {
    this.users.set(u.login, u);
  }

  /** Who approves at the next authorize step (null: nobody, the person cancels). */
  signInAs(login: string | null): void {
    this.signedIn = login;
  }

  /** A token issued straight to a client, outside the flow (e.g. the factory App's own). */
  mintToken(login: string, clientId: string, scopes = ''): string {
    const c = this.clients.get(clientId);
    if (!c) throw new Error('unknown client');
    const t = `${c.kind === 'github-app' ? 'ghu_' : 'gho_'}${randomBytes(18).toString('hex')}`;
    this.tokens.set(t, { login, clientId, kind: c.kind, scopes });
    return t;
  }

  /** Requests that carried `token`. */
  usesOf(token: string): { method: string; path: string }[] {
    return this.log.filter((l) => l.token === token).map(({ method, path }) => ({ method, path }));
  }

  close(): Promise<void> {
    return new Promise((r) => {
      this.server.closeAllConnections();
      this.server.close(() => r());
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    const auth = req.headers.authorization;
    const token = typeof auth === 'string' ? (auth.replace(/^(Bearer|token)\s+/i, '') ?? null) : null;
    this.log.push({ method: req.method ?? '', path: url.pathname, token });
    if (req.method === 'GET' && url.pathname === '/login/oauth/authorize') return this.authorize(url, res);
    if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') return this.exchange(req, res);
    if (req.method === 'GET' && url.pathname === '/api/user') return this.user(token, res);
    res.statusCode = 404;
    res.end();
  }

  private authorize(url: URL, res: ServerResponse): void {
    const q = url.searchParams;
    const client = this.clients.get(q.get('client_id') ?? '');
    const redirectUri = q.get('redirect_uri') ?? client?.callbackUrl ?? '';
    if (!client || (client.callbackUrl && redirectUri !== client.callbackUrl)) {
      res.statusCode = 400;
      res.end('The redirect_uri is not associated with this application.');
      return;
    }
    const method = q.get('code_challenge_method');
    const challenge = q.get('code_challenge');
    if (challenge !== null && method !== 'S256') {
      res.statusCode = 400;
      res.end('unsupported code_challenge_method');
      return;
    }
    const back = new URL(redirectUri);
    const state = q.get('state');
    if (state !== null) back.searchParams.set('state', state);
    if (this.signedIn === null || !this.users.has(this.signedIn)) {
      back.searchParams.set('error', 'access_denied');
    } else {
      const code = randomBytes(10).toString('hex');
      this.codes.set(code, {
        clientId: client.clientId,
        login: this.signedIn,
        redirectUri,
        challenge,
        expiresAt: Date.now() + 10 * 60_000,
      });
      back.searchParams.set('code', code);
    }
    res.statusCode = 302;
    res.setHeader('location', back.href);
    res.end();
  }

  private async exchange(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const type = req.headers['content-type'] ?? '';
    const p: Record<string, string> = type.includes('json')
      ? (JSON.parse(raw) as Record<string, string>)
      : Object.fromEntries(new URLSearchParams(raw));
    const fail = (error: string) => this.json(res, 200, { error, error_description: error });
    if (this.quirks.tokenError) return fail(this.quirks.tokenError);
    const client = this.clients.get(p.client_id ?? '');
    if (!client || client.clientSecret !== p.client_secret) return fail('incorrect_client_credentials');
    const rec = p.code ? this.codes.get(p.code) : undefined;
    if (p.code) this.codes.delete(p.code);
    if (!rec || rec.expiresAt <= Date.now() || rec.clientId !== client.clientId) return fail('bad_verification_code');
    if (p.redirect_uri !== undefined && p.redirect_uri !== rec.redirectUri) return fail('redirect_uri_mismatch');
    if (rec.challenge !== null) {
      const v = p.code_verifier ?? '';
      if (createHash('sha256').update(v, 'ascii').digest('base64url') !== rec.challenge) {
        return fail('bad_verification_code');
      }
    }
    const scope = this.quirks.scope ?? '';
    const reportedClient = this.quirks.tokenClientId ?? client.clientId;
    const t = `${client.kind === 'github-app' ? 'ghu_' : 'gho_'}${randomBytes(18).toString('hex')}`;
    this.tokens.set(t, { login: rec.login, clientId: reportedClient, kind: client.kind, scopes: scope });
    const body: Record<string, unknown> = { access_token: t, token_type: 'bearer', scope };
    if (client.kind === 'github-app') {
      body.expires_in = 28_800;
      body.refresh_token = `ghr_${randomBytes(30).toString('hex')}`;
      body.refresh_token_expires_in = 15_897_600;
    }
    this.json(res, 200, body);
  }

  private user(token: string | null, res: ServerResponse): void {
    const rec = token ? this.tokens.get(token) : undefined;
    const user = rec ? this.users.get(rec.login) : undefined;
    if (!rec || !user) {
      this.json(res, 401, { message: 'Bad credentials' });
      return;
    }
    if (!this.quirks.omitClientHeader) res.setHeader('x-oauth-client-id', rec.clientId);
    if (rec.kind === 'oauth-app' || rec.scopes !== '') res.setHeader('x-oauth-scopes', rec.scopes);
    this.json(res, 200, { login: user.login, id: user.id, type: 'User' });
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }
}
