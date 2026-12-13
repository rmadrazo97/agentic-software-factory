// CHT's contract (plan-v1.x CHT "Seam, switch", "Deltas"). Landed in `@asf/api` with the v1.x
// wave 2 contracts (V1x contracts design §4: `chat.ts`, `door.ts`, `OPTIONAL_ACTIONS`, the
// `chat_links` migration) and re-exported here. What stays local is this package's own: the door's
// port to the service (`TeamApi`, over the catalogue with `chatUser`), the ACC session as the pages
// see it, and the install flow's ports. Every type is door-neutral (plan §7, TMS) but the `slack`
// kind and the Slack ID shapes.
import type {
  AnswerItem,
  AskReply,
  ChatUserKey,
  LinkLabels,
  PersonCloseReason,
  TeamChatDecisionOutput,
  TeamNeedsYou,
  TeamStatus,
} from '@asf/api';

export {
  type AskReply,
  CHAT_CREDENTIAL_KINDS,
  CHAT_PATHS,
  type ChatDeployConfig,
  ChatDeployConfigSchema,
  type ChatLinkRow,
  type ChatUserKey,
  ChatUserKeySchema,
  type ChatUserRef,
  chatUserKey,
  type ExternalAgentRegistry,
  type ExternalStatusView,
  ExternalStatusViewSchema,
  FAILED_REASONS,
  type FailedReason,
  LinkConflict,
  type LinkLabels,
  type LinkStore,
  SlackDmChannelIdSchema,
  SlackTeamChannelIdSchema,
  STATUS_WORDS,
  type StatusWord,
  TEAM_BOT_SCOPES,
  TEAM_HISTORY_SCOPES,
  TEAM_SLASH_COMMAND,
  type TeamItemView,
  TeamItemViewSchema,
  type TeamNeedsYou,
  type TeamStatus,
  teamBotScopes,
} from '@asf/api';

/** The registry as config resolution sees it: an entry's kind by name, never its value. */
export type CredentialKindOf = (name: string) => string | null;

/** A Slack app's OAuth client, read from the registry by the install flow only. */
export interface SlackOAuthClient {
  clientId: string;
  clientSecret: string;
}

/** Writes one secret into the registry (0600 file). The install flow's only output of a token. */
export interface SecretSink {
  write(name: string, value: string): Promise<void>;
}

/** ACC's forge session as the link and install pages see it (accept-screen `Session`). */
export interface ForgeSession {
  /** The session cookie's digest: stable for the session, never the cookie itself. */
  id: string;
  user: { id: number; login: string };
  /** The per-session CSRF token every form carries. */
  csrf: string;
}

/** The person a door acts for: the chat account the door saw; the service resolves it by `chat_links`. */
export interface ChatCaller {
  chatUser: ChatUserKey;
}

/**
 * The service port the team door calls: one API token for the door, the person in each call. Over
 * HTTP it is the catalogue with `chatUser`, which the service honours only from the `slack` door's
 * token while `DeployConfig.chat` is set; an unlinked `chatUser` is refused `forbidden`, rule
 * `unlinked` (CHT-1, at the service as well as the door).
 */
export interface TeamApi {
  /** `chatWhoami`: is this chat account linked? Reads `chat_links` only. */
  whoami(as: ChatCaller): Promise<{ linked: boolean }>;
  /** `chatLinkCode`: a single-use link code (CHT-2); the door sends it to the person's DM only. */
  linkCode(as: ChatCaller, shown: LinkLabels): Promise<{ code: string; expiresAt: Date }>;
  /** `chatUnlink`. */
  unlink(as: ChatCaller): Promise<{ unlinked: boolean }>;
  /** `request` with `chatUser`; `app` null: the one configured app (as the v0.1 door does). */
  request(as: ChatCaller, input: { app: string | null; text: string }): Promise<{ key: string }>;
  status(as: ChatCaller, input: { key: string | null }): Promise<TeamStatus>;
  needsYou(as: ChatCaller): Promise<TeamNeedsYou>;
  /** ASK's `ask` with `chatUser` (C10). */
  ask(as: ChatCaller, input: { question: string }): Promise<AskReply>;
  // GH-115 part 5: the owner's decisions (`TEAM_CHAT_DECISION_ACTIONS`), on the team token only.
  /** Is `chat` a decision door now, and is this chat account the owner's? */
  decisionDoor(as: ChatCaller): Promise<TeamChatDecisionOutput<'decisionDoor'>>;
  /** `accept <KEY>`: the whole brief (the owner), or a hand-over. */
  accept(as: ChatCaller, input: { key: string }): Promise<TeamChatDecisionOutput<'accept'>>;
  adjust(
    as: ChatCaller,
    input: { key: string; mode: 'triage'; note: string } | { key: string; mode: 'answers'; answers: ChatAnswer[] },
  ): Promise<TeamChatDecisionOutput<'adjust'>>;
  /** `confirm <KEY> v<n>`: accepts the brief posted to this chat account. */
  confirm(as: ChatCaller, input: { key: string; version: number }): Promise<TeamChatDecisionOutput<'confirm'>>;
  cancel(
    as: ChatCaller,
    input: { key: string; reason: PersonCloseReason | null },
  ): Promise<TeamChatDecisionOutput<'cancel'>>;
  answer(as: ChatCaller, input: { key: string; answers: AnswerItem[] }): Promise<TeamChatDecisionOutput<'answer'>>;
}

/** One `<n>: <text>` of `adjust … answers` and `answer`. */
export interface ChatAnswer {
  n: number;
  text: string;
}
