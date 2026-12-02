// An HTTP fake of the slice of Slack the team door uses, written from Slack's public docs only:
// - "Installing with OAuth" (api.slack.com/authentication/oauth-v2): `GET /oauth/v2/authorize`
//   with `client_id`, `scope`, `user_scope`, `redirect_uri`, `state`, `team`; the redirect back
//   with `code` and `state` (or `error=access_denied`); codes are single-use and expire in 10 min.
// - api.slack.com/methods: `oauth.v2.access`, `auth.test`, `auth.revoke`, `users.info`,
//   `conversations.open`, `chat.postMessage`. POST, form-encoded, token in `Authorization: Bearer`
//   (or a `token` form field); HTTP 200 with `{ok: true, …}` or `{ok: false, error}`.
// It listens on loopback only and records every call (method, whether a token came, the params
// with token-like values replaced) and every post. Test code only.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TEAM_BOT_SCOPES } from '../contract.js';

export interface FakeUser {
  id: string;
  teamId: string;
  name: string;
  displayName?: string;
  deleted?: boolean;
  isBot?: boolean;
  isRestricted?: boolean;
  isUltraRestricted?: boolean;
  isStranger?: boolean;
}

export interface FakeCall {
  method: string;
  authed: boolean;
  params: Record<string, string>;
}

export interface FakePost {
  channel: string;
  /** The DM's user when `channel` is a DM the fake opened; null for any other channel. */
  dmUser: string | null;
  text: string;
  unfurlLinks: string | null;
  unfurlMedia: string | null;
}

export interface FakeSlackOptions {
  team?: { id: string; name: string };
  clientId?: string;
  clientSecret?: string;
  botUserId?: string;
  redirectUris?: string[];
}

let tokenSeq = 0;

/** Writes one JSON answer; `true` so a route can `return json(…)`. */
function json(res: ServerResponse, status: number, body: unknown): true {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
  return true;
}

function redact(params: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    out[k] = /^(token|client_secret|code)$/.test(k) || /^xox[a-z]-/.test(v) ? '[redacted]' : v;
  }
  return out;
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export class FakeSlackApi {
  readonly team: { id: string; name: string };
  readonly clientId: string;
  readonly clientSecret: string;
  readonly botUserId: string;
  readonly redirectUris: string[];
  readonly users = new Map<string, FakeUser>();
  readonly calls: FakeCall[] = [];
  readonly posts: FakePost[] = [];
  /** Every request path the fake saw, including unknown ones. */
  readonly paths: string[] = [];

  /** What the next authorize/access grants (tests change these to model a misconfigured app). */
  grant: {
    scopes: string[];
    teamId: string | null;
    enterprise: boolean;
    userToken: boolean;
    tokenType: 'bot' | 'user';
    deny: boolean;
  };
  /** When set, `conversations.open` answers this channel ID instead of the user's DM. */
  openAnswers: string | null = null;
  /** Methods that answer `{ok:false, error}` next time they are called. */
  readonly failNext = new Map<string, string>();

  private readonly codes = new Map<
    string,
    { redirectUri: string; scopes: string[]; expiresAt: number; used: boolean }
  >();
  private readonly tokens = new Map<string, { teamId: string; kind: 'bot' | 'user'; revoked: boolean }>();
  private readonly dms = new Map<string, string>();
  private server: Server | null = null;
  baseUrl = '';
  now: () => number = Date.now;

  constructor(o: FakeSlackOptions = {}) {
    this.team = o.team ?? { id: 'T0TEAM001', name: 'Acme' };
    this.clientId = o.clientId ?? '1111111111.2222222222';
    this.clientSecret = o.clientSecret ?? 'fake-client-secret-0123456789abcdef';
    this.botUserId = o.botUserId ?? 'U0FACTBOT';
    this.redirectUris = o.redirectUris ?? [];
    this.grant = {
      scopes: [...TEAM_BOT_SCOPES],
      teamId: null,
      enterprise: false,
      userToken: false,
      tokenType: 'bot',
      deny: false,
    };
  }

  /** The Web API base (`…/api`) and the authorize URL. */
  get apiBase(): string {
    return `${this.baseUrl}/api`;
  }
  get authorizeUrl(): string {
    return `${this.baseUrl}/oauth/v2/authorize`;
  }

  addUser(u: FakeUser): void {
    this.users.set(u.id, u);
  }

  /** A live bot token for this team, as if installed before (for door tests that skip install). */
  issueBotToken(): string {
    tokenSeq += 1;
    const t = `xoxb-${this.team.id}-${String(tokenSeq).padStart(6, '0')}-fake`;
    this.tokens.set(t, { teamId: this.team.id, kind: 'bot', revoked: false });
    return t;
  }

  isLive(token: string): boolean {
    const t = this.tokens.get(token);
    return t !== undefined && !t.revoked;
  }

  dmOf(user: string): string {
    let d = this.dms.get(user);
    if (d === undefined) {
      d = `D0${user.slice(1)}`;
      this.dms.set(user, d);
    }
    return d;
  }

  /** Posts to `user`'s DM since the start. */
  postsTo(user: string): string[] {
    return this.posts.filter((p) => p.dmUser === user).map((p) => p.text);
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      this.route(req, res).catch(() => json(res, 500, { ok: false, error: 'fatal_error' }));
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    this.paths.push(url.pathname);
    if (req.method === 'GET' && url.pathname === '/oauth/v2/authorize') return this.authorize(url, res);
    const m = /^\/api\/([a-z0-9.]+)$/i.exec(url.pathname);
    if (!m) return json(res, 404, { ok: false, error: 'unknown_method' });
    const method = m[1] as string;
    if (req.method !== 'POST') return json(res, 200, { ok: false, error: 'invalid_request' });
    const params = Object.fromEntries(new URLSearchParams(await body(req)));
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : params.token;
    this.calls.push({ method, authed: token !== undefined, params: redact(params) });
    const forced = this.failNext.get(method);
    if (forced !== undefined) {
      this.failNext.delete(method);
      return json(res, 200, { ok: false, error: forced });
    }
    if (method === 'oauth.v2.access') return this.access(params, res);
    if (token === undefined) return json(res, 200, { ok: false, error: 'not_authed' });
    const t = this.tokens.get(token);
    if (!t || t.revoked) return json(res, 200, { ok: false, error: 'invalid_auth' });
    switch (method) {
      case 'auth.test':
        return json(res, 200, {
          ok: true,
          url: `https://${this.team.name.toLowerCase()}.slack.com/`,
          team: this.team.name,
          user: 'factory',
          team_id: t.teamId,
          user_id: this.botUserId,
          bot_id: 'B0FACTBOT',
          is_enterprise_install: false,
        });
      case 'auth.revoke':
        t.revoked = true;
        return json(res, 200, { ok: true, revoked: true });
      case 'users.info': {
        const u = this.users.get(params.user ?? '');
        if (!u) return json(res, 200, { ok: false, error: 'user_not_found' });
        return json(res, 200, {
          ok: true,
          user: {
            id: u.id,
            team_id: u.teamId,
            name: u.name,
            deleted: u.deleted === true,
            real_name: u.displayName ?? u.name,
            is_bot: u.isBot === true,
            is_app_user: false,
            is_restricted: u.isRestricted === true,
            is_ultra_restricted: u.isUltraRestricted === true,
            ...(u.isStranger ? { is_stranger: true } : {}),
            profile: { display_name: u.displayName ?? '', real_name: u.displayName ?? u.name },
          },
        });
      }
      case 'conversations.open': {
        const users = (params.users ?? '').split(',').filter((s) => s !== '');
        if (users.length !== 1 || !this.users.has(users[0] as string)) {
          return json(res, 200, { ok: false, error: 'user_not_found' });
        }
        const id = this.openAnswers ?? this.dmOf(users[0] as string);
        return json(res, 200, { ok: true, channel: { id } });
      }
      case 'chat.postMessage': {
        const channel = params.channel ?? '';
        if (!channel) return json(res, 200, { ok: false, error: 'channel_not_found' });
        const dmUser = [...this.dms.entries()].find(([, d]) => d === channel)?.[0] ?? null;
        this.posts.push({
          channel,
          dmUser,
          text: params.text ?? '',
          unfurlLinks: params.unfurl_links ?? null,
          unfurlMedia: params.unfurl_media ?? null,
        });
        return json(res, 200, {
          ok: true,
          channel,
          ts: `${Math.floor(this.now() / 1000)}.000100`,
          message: { text: params.text },
        });
      }
      default:
        return json(res, 200, { ok: false, error: 'unknown_method' });
    }
  }

  /** The admin's "Allow" click: a 302 to the redirect URI with a fresh code (or `error=access_denied`). */
  private authorize(url: URL, res: ServerResponse): true {
    const p = url.searchParams;
    const redirect = p.get('redirect_uri') ?? '';
    if (p.get('client_id') !== this.clientId || !this.redirectUris.includes(redirect)) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('invalid client_id or redirect_uri');
      return true;
    }
    const back = new URL(redirect);
    const state = p.get('state');
    if (state !== null) back.searchParams.set('state', state);
    if (this.grant.deny) {
      back.searchParams.set('error', 'access_denied');
    } else {
      const code = `${Date.now()}.${Math.random().toString(36).slice(2)}`;
      this.codes.set(code, {
        redirectUri: redirect,
        scopes: (p.get('scope') ?? '').split(',').filter((s) => s !== ''),
        expiresAt: this.now() + 10 * 60_000,
        used: false,
      });
      back.searchParams.set('code', code);
    }
    res.writeHead(302, { location: back.toString() });
    res.end();
    return true;
  }

  private access(params: Record<string, string>, res: ServerResponse): true {
    if (params.client_id !== this.clientId) return json(res, 200, { ok: false, error: 'invalid_client_id' });
    if (params.client_secret !== this.clientSecret) return json(res, 200, { ok: false, error: 'bad_client_secret' });
    const c = this.codes.get(params.code ?? '');
    if (!c || c.used || c.expiresAt <= this.now()) return json(res, 200, { ok: false, error: 'invalid_code' });
    c.used = true;
    if (params.redirect_uri !== c.redirectUri) return json(res, 200, { ok: false, error: 'bad_redirect_uri' });
    const teamId = this.grant.teamId ?? this.team.id;
    tokenSeq += 1;
    const prefix = this.grant.tokenType === 'bot' ? 'xoxb' : 'xoxp';
    const accessToken = `${prefix}-${teamId}-${String(tokenSeq).padStart(6, '0')}-fake`;
    this.tokens.set(accessToken, { teamId, kind: this.grant.tokenType, revoked: false });
    const authed: Record<string, unknown> = { id: 'U0INSTALL1' };
    if (this.grant.userToken) {
      tokenSeq += 1;
      const ut = `xoxp-${teamId}-${String(tokenSeq).padStart(6, '0')}-user`;
      this.tokens.set(ut, { teamId, kind: 'user', revoked: false });
      Object.assign(authed, { scope: 'search:read', access_token: ut, token_type: 'user' });
    }
    return json(res, 200, {
      ok: true,
      access_token: accessToken,
      token_type: this.grant.tokenType,
      scope: this.grant.scopes.join(','),
      bot_user_id: this.botUserId,
      app_id: 'A0FACTAPP',
      team: { name: this.team.name, id: teamId },
      enterprise: this.grant.enterprise ? { name: 'Acme Grid', id: 'E0GRID001' } : null,
      authed_user: authed,
      is_enterprise_install: this.grant.enterprise,
    });
  }

  /** Every token the fake issued, live or revoked (tests check that none leaked anywhere). */
  allTokens(): string[] {
    return [...this.tokens.keys()];
  }
}
