// FakeIdp (plan-v0.3 §5, §9): a loopback OAuth 2.1 authorization server standing in for GitHub's,
// so the MCP door's sign-in (§3.6) is tested with no network. Test code only. It serves:
//   GET  /.well-known/oauth-authorization-server   metadata (RFC 8414)
//   GET  /authorize                                 PKCE S256 only; signs `user` in at once (no
//                                                   consent page) and redirects with a code
//   POST /token                                     authorization_code grant, public client
// It is never a resource server and has no registration endpoint: the client ID is pre-registered,
// as with a GitHub App. Every token it issues is handed to `onIssue` (`FakeForge.addUser` through
// `FakeIdp.forForge`), so `Forge.verifyUserSession` accepts it, as GitHub's `GET /user` would.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FakeForge } from './forge.js';

export interface FakeIdpUser {
  login: string;
  id: number;
}

export interface FakeIdpOptions {
  /** The one registered client ID (the App's). Any other is refused (`invalid_client`). */
  clientId: string;
  /** Who signs in at `/authorize` (change with `setUser`). */
  user: FakeIdpUser;
  /** Told of every issued token, its user and its expiry (e.g. `FakeForge.addUser`). */
  onIssue: (token: string, user: FakeIdpUser, expiresAt: Date) => void;
  /** Token lifetime; default 8 hours, as a GitHub user access token. */
  tokenTtlSeconds?: number;
  now?: () => Date;
}

/** RFC 8414 metadata as the fake serves it. */
export interface FakeIdpMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  response_types_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
  token_endpoint_auth_methods_supported: string[];
}

interface PendingCode {
  clientId: string;
  redirectUri: string;
  challenge: string;
  user: FakeIdpUser;
  expiresAt: number;
  resource: string | null;
}

const CODE_TTL_MS = 60_000;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** A loopback `http` redirect URI with no credentials and no fragment (RFC 8252 §7.3). */
function loopbackRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && LOOPBACK.has(u.hostname) && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
}

/** Sends a JSON answer; `undefined`, so a handler can `return json(…)`. */
function json(res: ServerResponse, status: number, body: unknown): undefined {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
  return undefined;
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams | null> {
  const type = req.headers['content-type'] ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded')) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16 * 1024) return null;
    chunks.push(c as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export class FakeIdp {
  /** Tokens issued so far (a count; the tokens themselves go to `onIssue` only). */
  issued = 0;
  private readonly codes = new Map<string, PendingCode>();
  private user: FakeIdpUser;

  private constructor(
    private readonly server: Server,
    readonly issuer: string,
    private readonly o: FakeIdpOptions,
  ) {
    this.user = { ...o.user };
  }

  /** Listens on `127.0.0.1` at a free port. */
  static async start(o: FakeIdpOptions): Promise<FakeIdp> {
    let idp: FakeIdp | null = null;
    const server = createServer((req, res) => {
      if (!idp) return json(res, 503, { error: 'temporarily_unavailable' });
      idp.handle(req, res).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'server_error' });
        else res.destroy();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '127.0.0.1', port: 0 }, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const { port } = server.address() as AddressInfo;
    idp = new FakeIdp(server, `http://127.0.0.1:${port}`, o);
    return idp;
  }

  /** An IdP whose tokens `forge` accepts (until they expire) as `user`, by default the forge's owner. */
  static forForge(
    forge: FakeForge,
    o: { clientId: string; user?: FakeIdpUser; tokenTtlSeconds?: number; now?: () => Date },
  ): Promise<FakeIdp> {
    return FakeIdp.start({
      clientId: o.clientId,
      user: o.user ?? forge.owner,
      tokenTtlSeconds: o.tokenTtlSeconds,
      now: o.now,
      onIssue: (token, user, expiresAt) => forge.addUser(token, user, { expiresAt }),
    });
  }

  get metadataUrl(): string {
    return `${this.issuer}/.well-known/oauth-authorization-server`;
  }

  metadata(): FakeIdpMetadata {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    };
  }

  /** Later sign-ins are this user (e.g. someone who is not the owner). */
  setUser(user: FakeIdpUser): void {
    this.user = { ...user };
  }

  close(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((e) => (e ? reject(e) : resolve()));
      this.server.closeAllConnections();
    });
  }

  private now(): number {
    return (this.o.now?.() ?? new Date()).getTime();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<undefined> {
    const url = new URL(req.url ?? '/', this.issuer);
    if (req.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, 200, this.metadata());
    }
    if (req.method === 'GET' && url.pathname === '/authorize') return this.authorize(url.searchParams, res);
    if (req.method === 'POST' && url.pathname === '/token') return this.token(await readForm(req), res);
    return json(res, 404, { error: 'not_found' });
  }

  private authorize(q: URLSearchParams, res: ServerResponse): undefined {
    const redirectUri = q.get('redirect_uri') ?? '';
    // Errors before the redirect URI is trusted are shown here, never redirected (RFC 6749 §4.1.2.1).
    if (q.get('client_id') !== this.o.clientId) return json(res, 400, { error: 'invalid_client' });
    if (!loopbackRedirect(redirectUri)) return json(res, 400, { error: 'invalid_request' });
    if (q.get('response_type') !== 'code') return json(res, 400, { error: 'unsupported_response_type' });
    const challenge = q.get('code_challenge') ?? '';
    if (q.get('code_challenge_method') !== 'S256' || !CHALLENGE_RE.test(challenge)) {
      return json(res, 400, { error: 'invalid_request' });
    }
    const code = randomBytes(24).toString('base64url');
    this.codes.set(code, {
      clientId: this.o.clientId,
      redirectUri,
      challenge,
      user: { ...this.user },
      expiresAt: this.now() + CODE_TTL_MS,
      resource: q.get('resource'),
    });
    const to = new URL(redirectUri);
    to.searchParams.set('code', code);
    const state = q.get('state');
    if (state !== null) to.searchParams.set('state', state);
    res.writeHead(302, { location: to.toString(), 'cache-control': 'no-store' });
    res.end();
    return undefined;
  }

  private token(form: URLSearchParams | null, res: ServerResponse): undefined {
    if (!form) return json(res, 400, { error: 'invalid_request' });
    if (form.get('grant_type') !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' });
    if (form.get('client_id') !== this.o.clientId) return json(res, 401, { error: 'invalid_client' });
    const code = form.get('code') ?? '';
    const pending = this.codes.get(code);
    // A code is single use: it is gone after the first attempt, right or wrong.
    this.codes.delete(code);
    const verifier = form.get('code_verifier') ?? '';
    if (
      !pending ||
      pending.expiresAt <= this.now() ||
      pending.clientId !== form.get('client_id') ||
      pending.redirectUri !== form.get('redirect_uri') ||
      !VERIFIER_RE.test(verifier) ||
      createHash('sha256').update(verifier, 'ascii').digest('base64url') !== pending.challenge
    ) {
      return json(res, 400, { error: 'invalid_grant' });
    }
    const ttl = this.o.tokenTtlSeconds ?? 8 * 60 * 60;
    const token = `gho_${randomBytes(27).toString('base64url')}`;
    this.issued += 1;
    this.o.onIssue(token, pending.user, new Date(this.now() + ttl * 1000));
    return json(res, 200, { access_token: token, token_type: 'bearer', expires_in: ttl });
  }
}
