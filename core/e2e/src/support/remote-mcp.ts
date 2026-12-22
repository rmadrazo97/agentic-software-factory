// Remote MCP door (spec 1, 7): the pieces a normal Claude chat meets, as fakes on loopback.
// - `RemoteDoorIdp`: GitHub as the remote door App's authorization server. RFC 8414 metadata, PKCE
//   S256, and a token endpoint that requires the App's client secret (GitHub issues no App user
//   token without it). Its tokens are GitHub App user tokens (`ghu_`), and the fake forge accepts
//   them as the remote door client only (`FakeForge.addUser(…, { client: 'remote-door' })`).
// - `tunnelFetch`: the Cloudflare tunnel. A request to the public https origin goes to the public
//   listener on loopback with the real Host (`fetch` cannot set Host, so this uses `node:http`);
//   anything else goes out as it is.
// Test code only: every secret and token here is made up per run.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DoorFetch } from '@asf/mcp';
import type { FakeForge } from '@asf/seams/fakes';

/** The public origin the door is configured with (`mcp.public.url`). */
export const PUBLIC_ORIGIN = 'https://factory.e2e.example.com';
/** The remote door App's client ID (not the factory App, not the sign-in App). */
export const REMOTE_CLIENT_ID = 'Iv23liREMOTEe2e';
/** The sign-in App's client ID, which `oauth.clientId` must be with GitHub as the issuer. */
export const IDENTITY_CLIENT_ID = 'Iv23liIDENTITYe2e';
/** A loopback redirect, standing in for claude.ai's `/api/mcp/auth_callback`. */
export const REMOTE_REDIRECT_URL = 'http://127.0.0.1:53683/api/mcp/auth_callback';

const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

interface Pending {
  redirectUri: string;
  challenge: string;
  expiresAt: number;
}

function json(res: ServerResponse, status: number, body: unknown): undefined {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
  return undefined;
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams | null> {
  if (!(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16 * 1024) return null;
    chunks.push(c as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** GitHub as the remote door App's issuer, on loopback (issuer `http://127.0.0.1:<port>`). */
export class RemoteDoorIdp {
  /** Tokens issued (a count; the tokens go to the forge only). */
  issued = 0;
  /** Token requests refused for a missing or wrong client secret. */
  secretRefused = 0;
  /** The App's client secret, as the owner pastes it into the connector dialog. */
  readonly clientSecret = `e2e-secret-${randomBytes(16).toString('hex')}`;
  private readonly codes = new Map<string, Pending>();

  private constructor(
    private readonly server: Server,
    readonly issuer: string,
    private readonly forge: FakeForge,
    private readonly now: () => Date,
  ) {}

  static async start(forge: FakeForge, now: () => Date = () => new Date()): Promise<RemoteDoorIdp> {
    let idp: RemoteDoorIdp | null = null;
    const server = createServer((req, res) => {
      if (!idp) return void json(res, 503, { error: 'temporarily_unavailable' });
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
    idp = new RemoteDoorIdp(server, `http://127.0.0.1:${port}`, forge, now);
    return idp;
  }

  close(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((e) => (e ? reject(e) : resolve()));
      this.server.closeAllConnections();
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<undefined> {
    const url = new URL(req.url ?? '/', this.issuer);
    if (req.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, 200, {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post'],
      });
    }
    if (req.method === 'GET' && url.pathname === '/authorize') return this.authorize(url.searchParams, res);
    if (req.method === 'POST' && url.pathname === '/token') return this.token(await readForm(req), res);
    return json(res, 404, { error: 'not_found' });
  }

  /** The owner approves at once (no consent page) and is redirected with a code. */
  private authorize(q: URLSearchParams, res: ServerResponse): undefined {
    const redirectUri = q.get('redirect_uri') ?? '';
    if (q.get('client_id') !== REMOTE_CLIENT_ID) return json(res, 400, { error: 'invalid_client' });
    let to: URL;
    try {
      to = new URL(redirectUri);
    } catch {
      return json(res, 400, { error: 'invalid_request' });
    }
    if (to.protocol !== 'http:' || !LOOPBACK.has(to.hostname)) return json(res, 400, { error: 'invalid_request' });
    const challenge = q.get('code_challenge') ?? '';
    if (
      q.get('response_type') !== 'code' ||
      q.get('code_challenge_method') !== 'S256' ||
      !CHALLENGE_RE.test(challenge)
    ) {
      return json(res, 400, { error: 'invalid_request' });
    }
    const code = randomBytes(20).toString('hex');
    this.codes.set(code, { redirectUri, challenge, expiresAt: this.now().getTime() + 60_000 });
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
    if (form.get('client_id') !== REMOTE_CLIENT_ID) return json(res, 401, { error: 'invalid_client' });
    const code = form.get('code') ?? '';
    const pending = this.codes.get(code);
    // GitHub's web flow: no client secret, no token (and the code is spent either way).
    this.codes.delete(code);
    if (!same(form.get('client_secret') ?? '', this.clientSecret)) {
      this.secretRefused += 1;
      return json(res, 401, { error: 'invalid_client' });
    }
    const verifier = form.get('code_verifier') ?? '';
    if (
      !pending ||
      pending.expiresAt <= this.now().getTime() ||
      pending.redirectUri !== form.get('redirect_uri') ||
      !VERIFIER_RE.test(verifier) ||
      createHash('sha256').update(verifier, 'ascii').digest('base64url') !== pending.challenge
    ) {
      return json(res, 400, { error: 'invalid_grant' });
    }
    const ttl = 8 * 60 * 60;
    const token = `ghu_${randomBytes(24).toString('hex')}`;
    this.issued += 1;
    this.forge.addUser(token, this.forge.owner, {
      client: 'remote-door',
      expiresAt: new Date(this.now().getTime() + ttl * 1000),
    });
    return json(res, 200, { access_token: token, token_type: 'bearer', expires_in: ttl });
  }
}

/**
 * The tunnel: requests to `publicOrigin` go to the public listener (`listenerUrl`, its loopback
 * `/mcp` URL) with the public Host; every other request goes out through the global `fetch`.
 */
export function tunnelFetch(publicOrigin: string, listenerUrl: string): DoorFetch {
  const target = new URL(listenerUrl);
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.href);
    if (url.origin !== publicOrigin) return fetch(input, init);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    headers.host = url.host;
    const body = init?.body;
    if (body !== undefined && body !== null && typeof body !== 'string') throw new Error('tunnelFetch sends text only');
    return new Promise<Response>((resolve, reject) => {
      const req = httpRequest(
        {
          host: target.hostname,
          port: target.port,
          path: `${url.pathname}${url.search}`,
          method: init?.method ?? 'GET',
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('error', reject);
          res.on('end', () => {
            const out = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : v);
            }
            const status = res.statusCode ?? 502;
            const empty = status === 204 || status === 304;
            resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers: out }));
          });
        },
      );
      req.on('error', reject);
      init?.signal?.addEventListener('abort', () => req.destroy(new Error('aborted')));
      req.end(body ?? undefined);
    });
  };
}
