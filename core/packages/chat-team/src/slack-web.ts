// A minimal Slack Web API client over `fetch`: the six methods the team door uses, form-encoded
// POSTs to one base URL, no retry. It adds no third-party dependency (plan §3) and fetches no
// other URL: a link in chat text has no path to it (CHT-5). Errors carry the method and Slack's
// error code, never a token, code or secret.
//
// Shapes from Slack's public method docs (api.slack.com/methods/<name>): oauth.v2.access,
// auth.test, auth.revoke, users.info, conversations.open, chat.postMessage.

export const SLACK_API_BASE = 'https://slack.com/api';
export const SLACK_AUTHORIZE_URL = 'https://slack.com/oauth/v2/authorize';

export class SlackWebError extends Error {
  override readonly name = 'SlackWebError';
  constructor(
    readonly method: string,
    /** Slack's `error` (e.g. `invalid_code`), or `http-<status>`, `network`, `bad-answer`. */
    readonly code: string,
  ) {
    super(`slack ${method} failed (${code})`);
  }
}

export interface SlackWebOptions {
  /** Default `https://slack.com/api`. https, or http on loopback (tests). */
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface OAuthAccess {
  accessToken: string;
  tokenType: string;
  scopes: string[];
  botUserId: string | null;
  appId: string | null;
  teamId: string | null;
  teamName: string | null;
  enterpriseId: string | null;
  isEnterpriseInstall: boolean;
  /** A user token Slack issued alongside (only if user scopes were granted): refused and revoked. */
  userToken: string | null;
}

export interface SlackUser {
  id: string;
  teamId: string | null;
  name: string;
  displayName: string;
  deleted: boolean;
  isBot: boolean;
  isAppUser: boolean;
  /** Multi-channel guest. */
  isRestricted: boolean;
  /** Single-channel guest. */
  isUltraRestricted: boolean;
  /** A user from another organisation the app can see through a shared channel. */
  isStranger: boolean;
}

export interface SlackWeb {
  oauthV2Access(i: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<OAuthAccess>;
  authTest(token: string): Promise<{ teamId: string | null; userId: string | null; botId: string | null }>;
  authRevoke(token: string): Promise<void>;
  usersInfo(token: string, user: string): Promise<SlackUser>;
  conversationsOpen(token: string, user: string): Promise<string>;
  chatPostMessage(token: string, channel: string, text: string): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}
function obj(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function createSlackWeb(o: SlackWebOptions = {}): SlackWeb {
  const base = new URL(o.baseUrl ?? SLACK_API_BASE);
  if (!(base.protocol === 'https:' || (base.protocol === 'http:' && LOOPBACK.has(base.hostname)))) {
    throw new Error('the Slack API base must be https (http on loopback only)');
  }
  const baseHref = base.href.endsWith('/') ? base.href : `${base.href}/`;
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 15_000;

  async function call(
    method: string,
    params: Record<string, string>,
    token?: string,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' };
    if (token !== undefined) headers.authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await doFetch(new URL(method, baseHref), {
        method: 'POST',
        headers,
        body: new URLSearchParams(params).toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new SlackWebError(method, 'network');
    }
    if (res.status !== 200) throw new SlackWebError(method, `http-${res.status}`);
    const json = obj(await res.json().catch(() => null));
    if (json.ok !== true) {
      const code = str(json.error);
      throw new SlackWebError(method, code !== null && /^[a-z0-9_]{1,64}$/.test(code) ? code : 'bad-answer');
    }
    return json;
  }

  return {
    async oauthV2Access(i) {
      const j = await call('oauth.v2.access', {
        client_id: i.clientId,
        client_secret: i.clientSecret,
        code: i.code,
        redirect_uri: i.redirectUri,
      });
      const team = obj(j.team);
      const enterprise = obj(j.enterprise);
      const authed = obj(j.authed_user);
      const accessToken = str(j.access_token);
      if (accessToken === null) throw new SlackWebError('oauth.v2.access', 'bad-answer');
      return {
        accessToken,
        tokenType: str(j.token_type) ?? '',
        scopes: (str(j.scope) ?? '').split(',').filter((s) => s !== ''),
        botUserId: str(j.bot_user_id),
        appId: str(j.app_id),
        teamId: str(team.id),
        teamName: str(team.name),
        enterpriseId: str(enterprise.id),
        isEnterpriseInstall: j.is_enterprise_install === true,
        userToken: str(authed.access_token),
      };
    },
    async authTest(token) {
      const j = await call('auth.test', {}, token);
      return { teamId: str(j.team_id), userId: str(j.user_id), botId: str(j.bot_id) };
    },
    async authRevoke(token) {
      await call('auth.revoke', {}, token);
    },
    async usersInfo(token, user) {
      const j = await call('users.info', { user }, token);
      const u = obj(j.user);
      const profile = obj(u.profile);
      const id = str(u.id);
      if (id === null) throw new SlackWebError('users.info', 'bad-answer');
      return {
        id,
        teamId: str(u.team_id),
        name: str(u.name) ?? '',
        displayName: str(profile.display_name) ?? str(profile.real_name) ?? '',
        deleted: u.deleted === true,
        isBot: u.is_bot === true,
        isAppUser: u.is_app_user === true,
        isRestricted: u.is_restricted === true,
        isUltraRestricted: u.is_ultra_restricted === true,
        isStranger: u.is_stranger === true,
      };
    },
    async conversationsOpen(token, user) {
      const j = await call('conversations.open', { users: user }, token);
      const id = str(obj(j.channel).id);
      if (id === null) throw new SlackWebError('conversations.open', 'bad-answer');
      return id;
    },
    async chatPostMessage(token, channel, text) {
      // No unfurling: Slack fetches no link in what the door posts (CHT-5).
      await call(
        'chat.postMessage',
        { channel, text, unfurl_links: 'false', unfurl_media: 'false', mrkdwn: 'true' },
        token,
      );
    },
  };
}
