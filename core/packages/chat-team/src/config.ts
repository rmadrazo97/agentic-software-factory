// `DeployConfig.chat` → the team door's settings, or null (plan-v1.x CHT "Seam, switch", inv-X-1,
// X-4). Absent means off: null, nothing bound. Present and wrong fails start with an error that
// names this module (`chat door:`), the rule and the field, never a value.
//
// Decision 65: whether the door reads channels is the factory's code, not the deployment's:
// `factory.yaml` `spec.chat.history` (`EffectiveConfig.chat`, read with `chatHistoryOn`), passed in
// as `history`. Off (the default): `/factory` in DMs only, and the install asks for
// `TEAM_BOT_SCOPES`. On: mentions and `/factory` in the channels the bot is in (narrowed to
// `channels` when the deployment lists any), and the install adds `TEAM_HISTORY_SCOPES`.
import {
  CHAT_CREDENTIAL_KINDS,
  CHAT_PATHS,
  ChatDeployConfigSchema,
  type CredentialKindOf,
  teamBotScopes,
} from './contract.js';

export type ChatConfigRule =
  | 'invalid'
  | 'needs-accept'
  | 'accept-url'
  | 'missing-credential'
  | 'wrong-credential-kind'
  | 'same-credential';

export class ChatConfigError extends Error {
  override readonly name = 'ChatConfigError';
  constructor(
    readonly rule: ChatConfigRule,
    message: string,
  ) {
    super(`chat door: ${message} (${rule})`);
  }
}

export interface ResolvedChat {
  kind: 'slack';
  workspace: string;
  /**
   * Decision 65, from the factory's code: false (the default), the door reads `/factory` in DMs
   * only; true, also mentions and `/factory` in the channels its bot is in.
   */
  history: boolean;
  /**
   * With history on: when not empty, the only channels read (*ours*: the deployment can narrow
   * what the factory allows, never widen it). Empty: every channel the bot is in. Unused with
   * history off.
   */
  channels: ReadonlySet<string>;
  /** The bot scopes the install asks for and checks, exactly (`teamBotScopes(history)`). Sorted. */
  scopes: readonly string[];
  install: { oauthClient: string; botToken: string; appToken: string };
  /** ACC's page origin, e.g. `https://factory.example.com`. */
  origin: string;
  /** Where a person types their link code, in ACC's forge session. */
  linkUrl: string;
  /** The OAuth redirect the client's app must list (manifest `redirect_urls`). */
  redirectUri: string;
}

export interface ResolveChatContext {
  /** `DeployConfig.accept` (ACC); CHT needs its forge session (plan §2 "Needs"). */
  accept: { url: string } | undefined;
  credentialKind: CredentialKindOf;
  /**
   * Decision 65: `chatHistoryOn(effectiveConfig)`, from `factory.yaml` `spec.chat.history`.
   * Absent: false.
   */
  history?: boolean;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function originOf(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ChatConfigError('accept-url', 'accept.url is not a URL');
  }
  const httpsOrLoopback = u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
  if (!httpsOrLoopback || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
    throw new ChatConfigError('accept-url', 'accept.url must be an https origin (http on loopback only)');
  }
  return u.origin;
}

/** Null when `chat` is absent. Throws `ChatConfigError` when it is present and cannot be served. */
export function resolveChat(raw: unknown, ctx: ResolveChatContext): ResolvedChat | null {
  if (raw === undefined || raw === null) return null;
  const parsed = ChatDeployConfigSchema.safeParse(raw);
  if (!parsed.success) {
    // Field paths only: a zod issue may quote the value.
    const fields = [...new Set(parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : '(chat)')))];
    throw new ChatConfigError('invalid', `invalid or unexpected field(s): ${fields.join(', ')}`);
  }
  const c = parsed.data;
  if (!ctx.accept) throw new ChatConfigError('needs-accept', 'chat needs accept (the link page runs in its session)');
  const origin = originOf(ctx.accept.url);

  const names = [c.install.oauthClient, c.install.botToken, c.install.appToken];
  if (new Set(names).size !== names.length) {
    throw new ChatConfigError('same-credential', 'install names one registry entry twice');
  }
  for (const field of ['oauthClient', 'botToken', 'appToken'] as const) {
    const kind = ctx.credentialKind(c.install[field]);
    // v1.x fix-cht-shd (correctness w23 #5): the bot token's entry must exist before the install
    // (its file may hold a placeholder such as `pending-install`; the install replaces it whole).
    // A missing or wrong-kind entry refuses the start here (X-4), not after Slack's code exchange.
    if (kind === null) {
      throw new ChatConfigError('missing-credential', `install.${field} names no registry entry`);
    }
    if (kind !== null && kind !== CHAT_CREDENTIAL_KINDS[field]) {
      throw new ChatConfigError('wrong-credential-kind', `install.${field} must be a ${CHAT_CREDENTIAL_KINDS[field]}`);
    }
  }

  const history = ctx.history === true;
  return {
    kind: 'slack',
    workspace: c.workspace,
    history,
    channels: new Set(c.channels ?? []),
    scopes: teamBotScopes(history),
    install: { ...c.install },
    origin,
    linkUrl: `${origin}${CHAT_PATHS.link}`,
    redirectUri: `${origin}${CHAT_PATHS.installCallback}`,
  };
}
