// v1.x CHT (V1x contracts design §4; request ahead-v1x-cht §1 to §3): the team chat door's names.
// `DeployConfig.chat` absent: the v0.1 pinned DM door stays the only chat door, nothing of CHT is
// loaded, no team action is served and `chat_links` stays empty (X1, X2). Every value here is a
// name or an ID, never a secret (X3: the switch is the human-merged `DeployConfig` only).
// `ChatDeployConfigSchema` and `CHAT_CREDENTIAL_KINDS` live in `deploy.ts` (as ACC's config: a
// `chat.ts` → `deploy.ts` → `chat.ts` cycle otherwise); the channel ID shapes in `door.ts`.
import { z } from 'zod';
import { type ChatUserKey, ChatUserKeySchema, SlackUserIdSchema, SlackWorkspaceIdSchema } from './door.js';
import { AppNameSchema, PersonIdSchema, WorkItemKeySchema } from './ids.js';
import { PlainStatusFields } from './plain.js';
import { ITEM_STATES } from './states.js';
import { STEP_LIMITS } from './steps.js';

/**
 * The bot scopes the team app asks for with channel history off, exactly (CHT-5, decision 65: the
 * default): the `/factory` command in DMs only, so no mention and no `*:history` scope; the app
 * reads no message it is not addressed by. Sorted.
 */
export const TEAM_BOT_SCOPES = ['chat:write', 'commands', 'im:write', 'users:read'] as const;

/**
 * Decision 65: the scopes added when the factory's code turns channel history on
 * (`factory.yaml` `spec.chat.history: true`): mentions, and the history of the public and private
 * channels the bot is a member of. Never `im:history` or `mpim:history`: a person's other DMs stay
 * unread either way. Sorted.
 */
export const TEAM_HISTORY_SCOPES = ['app_mentions:read', 'channels:history', 'groups:history'] as const;

/** The bot scopes the install flow asks for and checks, exactly, for a history setting. Sorted. */
export function teamBotScopes(history: boolean): string[] {
  return [...TEAM_BOT_SCOPES, ...(history ? TEAM_HISTORY_SCOPES : [])].sort();
}
export const TEAM_SLASH_COMMAND = '/factory';

/** The install and link page paths, on ACC's page origin (`DeployConfig.accept.url`). */
export const CHAT_PATHS = {
  installStart: '/chat/install',
  installCallback: '/chat/install/callback',
  link: '/chat/link',
} as const;

/** A chat account. */
export interface ChatUserRef {
  readonly workspace: string;
  readonly user: string;
}

/** `T…:U…` for a chat account; throws when either half is not a Slack ID. */
export function chatUserKey(r: ChatUserRef): ChatUserKey {
  if (!SlackWorkspaceIdSchema.safeParse(r.workspace).success || !SlackUserIdSchema.safeParse(r.user).success) {
    throw new Error('not a chat account');
  }
  return `${r.workspace}:${r.user}`;
}

/**
 * One `chat_links` row (migration `…_cht.sql`). `person` is v0.8's opaque person ID
 * (`person_ids.opaque_id`), never a forge ID or login: forgetting the person drops the link. Both
 * columns are unique *(ours)*: one chat account per person and one person per chat account.
 */
export interface ChatLinkRow {
  readonly chatUser: ChatUserKey;
  readonly person: string;
  readonly linkedAt: Date;
}
export const ChatLinkPersonSchema = PersonIdSchema;

/** A unique column of `chat_links` already held. */
export class LinkConflict extends Error {
  override readonly name = 'LinkConflict';
  constructor(readonly column: 'chat_user' | 'person') {
    super(`a link already holds this ${column === 'chat_user' ? 'chat account' : 'person'}`);
  }
}

/** The `chat_links` port (store). Codes, nonces and install states stay in memory, never here. */
export interface LinkStore {
  get(chatUser: ChatUserKey): Promise<ChatLinkRow | null>;
  byPerson(person: string): Promise<ChatLinkRow | null>;
  /** Throws `LinkConflict` when either unique column is taken. */
  insert(row: ChatLinkRow): Promise<void>;
  delete(chatUser: ChatUserKey): Promise<boolean>;
}

// ---- the team catalogue (OPTIONAL_ACTIONS, `slack` door only) ----

/** `chatWhoami`: is this chat account linked? Reads `chat_links` only. */
export const ChatWhoamiInputSchema = z.object({ chatUser: ChatUserKeySchema }).strict();
export const ChatWhoamiOutputSchema = z.object({ linked: z.boolean() }).strict();

/** What the link page shows to name the chat account and workspace (CHT-2): labels, shown escaped. */
export const LinkLabelsSchema = z
  .object({ user: z.string().min(1).max(80), workspace: z.string().min(1).max(80) })
  .strict();
export type LinkLabels = z.infer<typeof LinkLabelsSchema>;

/**
 * `chatLinkCode`: a single-use link code (CHT-2): ten Crockford base32 symbols as `XXXXX-XXXXX`,
 * ten minutes. The door sends it to the person's own DM only.
 */
export const ChatLinkCodeInputSchema = z.object({ chatUser: ChatUserKeySchema, shown: LinkLabelsSchema }).strict();
export const ChatLinkCodeOutputSchema = z
  .object({ code: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/), expiresAt: z.iso.datetime() })
  .strict();

export const ChatUnlinkInputSchema = z.object({ chatUser: ChatUserKeySchema }).strict();
export const ChatUnlinkOutputSchema = z.object({ unlinked: z.boolean() }).strict();

/**
 * What a team member sees of one item, in their own DM: narrower than the owner's item view, with the
 * same sentence and percentage (V1 plan, item 8).
 */
export const TeamItemViewSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    state: z.enum(ITEM_STATES),
    title: z.string().max(STEP_LIMITS.title).nullable(),
    ...PlainStatusFields,
  })
  .strict();
export type TeamItemView = z.infer<typeof TeamItemViewSchema>;

export const TeamStatusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('item'), item: TeamItemViewSchema }).strict(),
  z.object({ kind: z.literal('mine'), items: z.array(TeamItemViewSchema).max(500) }).strict(),
]);
export type TeamStatus = z.infer<typeof TeamStatusSchema>;

export const TEAM_NEEDS_YOU_WHAT = ['answer', 'accept', 'review'] as const;
export const TeamNeedsYouSchema = z
  .object({
    items: z.array(z.object({ key: WorkItemKeySchema, what: z.enum(TEAM_NEEDS_YOU_WHAT) }).strict()).max(500),
  })
  .strict();
export type TeamNeedsYou = z.infer<typeof TeamNeedsYouSchema>;

// ---- the external status view (CHT-4, decision 52; MCP door only) ----

/**
 * Decision 52's five status words, and decision 64's `failed` for an item whose run failed (it read
 * `declined` before). An external agent reads these and a key, nothing else; `failed` also carries
 * one of `FAILED_REASONS`.
 */
export const STATUS_WORDS = ['queued', 'accepted', 'in review', 'done', 'declined', 'failed'] as const;
const PLAIN_STATUS_WORDS = [
  'queued',
  'accepted',
  'in review',
  'done',
  'declined',
] as const satisfies readonly StatusWord[];
export type StatusWord = (typeof STATUS_WORDS)[number];

/**
 * Decision 64: the fixed reason categories a `failed` item shows outsiders, mapped from the item's
 * `RunReason` by a closed table (chat-team `FAILED_REASON_OF`). Fixed words only: never a log, a
 * path, code, a name or a title.
 */
export const FAILED_REASONS = [
  'checks did not pass',
  'over limit',
  'needs a person',
  'could not start',
  'could not finish',
] as const;
export type FailedReason = (typeof FAILED_REASONS)[number];

const ExternalItemSchema = z.union([
  z.object({ key: WorkItemKeySchema, word: z.enum(PLAIN_STATUS_WORDS) }).strict(),
  z.object({ key: WorkItemKeySchema, word: z.literal('failed'), reason: z.enum(FAILED_REASONS) }).strict(),
]);

/**
 * `externalStatus` output: a key and a word per item, and for `failed` a fixed reason category. No
 * title, name, login, app, path, log or code.
 */
export const ExternalStatusViewSchema = z
  .object({
    view: z.literal('external'),
    items: z.array(ExternalItemSchema).max(500),
  })
  .strict();
export type ExternalStatusView = z.infer<typeof ExternalStatusViewSchema>;
export const ExternalStatusInputSchema = z.object({ view: z.literal('external') }).strict();

/**
 * The external agents a person registered (identity: agents by registration). `statusView` is the
 * per-agent switch of decision 52. None registered: the view is served to no one.
 */
export interface ExternalAgentRegistry {
  get(agentId: string): Promise<{ statusView: boolean } | null>;
}
