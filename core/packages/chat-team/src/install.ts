// The install flow (plan-v1.x CHT "Adds": "an install flow in place of pasted tokens"; owner call 3:
// the client's admin installs the client's own app). Slack's OAuth v2 ("Installing with OAuth",
// api.slack.com/authentication/oauth-v2): the owner, signed in on ACC's page, is sent to Slack's
// authorize URL pinned to the configured workspace; Slack redirects back with a code; the flow
// trades it with `oauth.v2.access`, checks what Slack granted, and writes the bot token into the
// credential registry. No person ever sees or pastes the bot token.
//
// Checks, each a refusal that leaves nothing stored (and revokes a token already issued):
// - only the factory owner's forge session may start or finish an install;
// - the `state` is single-use, expires in 10 minutes, and is bound to the browser that started it
//   (a cookie) and to the same forge session (login CSRF: a victim cannot be made to finish an
//   attacker's install, nor an attacker to finish the owner's);
// - the workspace is the configured one, the install is not an Enterprise Grid org install;
// - the token is a bot token whose scopes are exactly the manifest's (no more, no fewer):
//   `TEAM_BOT_SCOPES`, plus `TEAM_HISTORY_SCOPES` only when the factory's code turns channel
//   history on (decision 65; `ResolvedChat.scopes`);
// - Slack issued no user token (the app asks for no user scope);
// - `auth.test` with the new token answers the same workspace and bot user.
import type { ResolvedChat } from './config.js';
import type { ForgeSession, SecretSink, SlackOAuthClient } from './contract.js';
import { digest, isSecretShape, newSecret, sameSecret } from './secrets.js';
import { SLACK_AUTHORIZE_URL, type SlackWeb, SlackWebError } from './slack-web.js';

export const INSTALL_STATE_TTL_MS = 10 * 60_000;
const MAX_PENDING = 16;

export type InstallRefusal =
  | 'not-owner'
  | 'unknown-state'
  | 'expired'
  | 'other-browser'
  | 'other-session'
  | 'denied'
  | 'exchange-failed'
  | 'not-bot'
  | 'wrong-workspace'
  | 'enterprise-install'
  | 'scopes'
  | 'user-token'
  | 'auth-test-failed'
  | 'store-failed';

export type InstallResult =
  | { ok: true; workspace: string; botUserId: string }
  | { ok: false; reason: InstallRefusal; revoked: boolean };

export interface InstallStart {
  /** Where to send the browser: Slack's authorize URL. */
  location: string;
  /** Set as an HttpOnly, Secure, SameSite=Lax cookie scoped to the callback path. */
  browserCookie: string;
}

export interface InstallOptions {
  chat: ResolvedChat;
  client: SlackOAuthClient;
  web: SlackWeb;
  sink: SecretSink;
  ownerForgeId: number;
  authorizeUrl?: string;
  now?: () => number;
  /** Counts only: no ID, token or code. */
  log?: (line: string) => void;
}

interface Pending {
  browser: string;
  session: string;
  expiresAt: number;
}

export class SlackInstall {
  private readonly pending = new Map<string, Pending>();
  private readonly now: () => number;

  constructor(private readonly o: InstallOptions) {
    this.now = o.now ?? Date.now;
  }

  start(session: ForgeSession): InstallStart | { refused: 'not-owner' } {
    if (session.user.id !== this.o.ownerForgeId) return { refused: 'not-owner' };
    const state = newSecret();
    const browserCookie = newSecret();
    for (const [k, p] of this.pending) if (p.expiresAt <= this.now()) this.pending.delete(k);
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next();
      if (oldest.done) break;
      this.pending.delete(oldest.value);
    }
    this.pending.set(digest(state), {
      browser: digest(browserCookie),
      session: session.id,
      expiresAt: this.now() + INSTALL_STATE_TTL_MS,
    });
    const u = new URL(this.o.authorizeUrl ?? SLACK_AUTHORIZE_URL);
    u.searchParams.set('client_id', this.o.client.clientId);
    u.searchParams.set('scope', this.o.chat.scopes.join(','));
    u.searchParams.set('user_scope', '');
    u.searchParams.set('redirect_uri', this.o.chat.redirectUri);
    u.searchParams.set('state', state);
    u.searchParams.set('team', this.o.chat.workspace);
    return { location: u.toString(), browserCookie };
  }

  /** The callback: `query` is the redirect's `code`, `state` and `error`; `browserCookie` the cookie set at start. */
  async finish(
    session: ForgeSession,
    query: { code?: string | null; state?: string | null; error?: string | null },
    browserCookie: string | null,
  ): Promise<InstallResult> {
    const refuse = (reason: InstallRefusal, revoked = false): InstallResult => {
      this.o.log?.(`install refused (${reason})`);
      return { ok: false, reason, revoked };
    };
    if (session.user.id !== this.o.ownerForgeId) return refuse('not-owner');
    const state = query.state ?? '';
    if (!isSecretShape(state)) return refuse('unknown-state');
    const key = digest(state);
    const p = this.pending.get(key);
    if (!p) return refuse('unknown-state');
    // Single use: whatever happens next, this state is spent.
    this.pending.delete(key);
    if (p.expiresAt <= this.now()) return refuse('expired');
    if (browserCookie === null || !isSecretShape(browserCookie) || !sameSecret(p.browser, digest(browserCookie))) {
      return refuse('other-browser');
    }
    if (!sameSecret(p.session, session.id)) return refuse('other-session');
    if (query.error) return refuse('denied');
    const code = query.code ?? '';
    if (!/^[A-Za-z0-9._-]{1,256}$/.test(code)) return refuse('exchange-failed');

    let access: Awaited<ReturnType<SlackWeb['oauthV2Access']>>;
    try {
      access = await this.o.web.oauthV2Access({
        clientId: this.o.client.clientId,
        clientSecret: this.o.client.clientSecret,
        code,
        redirectUri: this.o.chat.redirectUri,
      });
    } catch (e) {
      this.o.log?.(`oauth.v2.access failed (${e instanceof SlackWebError ? e.code : 'error'})`);
      return refuse('exchange-failed');
    }

    const revokeAll = async (): Promise<boolean> => {
      let ok = true;
      for (const t of [access.accessToken, access.userToken]) {
        if (t === null) continue;
        try {
          await this.o.web.authRevoke(t);
        } catch {
          ok = false;
        }
      }
      return ok;
    };
    const refuseAndRevoke = async (reason: InstallRefusal): Promise<InstallResult> => refuse(reason, await revokeAll());

    if (access.userToken !== null) return refuseAndRevoke('user-token');
    if (access.tokenType !== 'bot' || !access.accessToken.startsWith('xoxb-') || access.botUserId === null) {
      return refuseAndRevoke('not-bot');
    }
    if (access.isEnterpriseInstall) return refuseAndRevoke('enterprise-install');
    if (access.teamId !== this.o.chat.workspace) return refuseAndRevoke('wrong-workspace');
    const granted = [...new Set(access.scopes)].sort();
    if (granted.join(',') !== [...this.o.chat.scopes].sort().join(',')) return refuseAndRevoke('scopes');

    try {
      const who = await this.o.web.authTest(access.accessToken);
      if (who.teamId !== this.o.chat.workspace || who.userId !== access.botUserId)
        return refuseAndRevoke('auth-test-failed');
    } catch {
      return refuseAndRevoke('auth-test-failed');
    }

    try {
      await this.o.sink.write(this.o.chat.install.botToken, access.accessToken);
    } catch {
      return refuseAndRevoke('store-failed');
    }
    this.o.log?.('install done');
    return { ok: true, workspace: access.teamId, botUserId: access.botUserId };
  }
}
