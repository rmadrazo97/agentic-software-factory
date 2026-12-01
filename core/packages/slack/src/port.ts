// The door's view of Slack (plan WP-17): receive a message event, post to the owner's DM.
// Two implementations: the Bolt Socket Mode adapter (`bolt.ts`, the only file that imports
// `@slack/bolt`) and `FakeSlack` for tests (`testing/fake-slack.ts`).

/**
 * One `message` event as delivered, reduced to the fields the identity check and the parser
 * read. Nothing here is trusted: every field comes from the event envelope.
 */
export interface InboundMessage {
  /** The envelope's `event_id` (a redelivery keeps it). */
  eventId: string | null;
  /** The envelope's `team_id`. */
  workspaceId: string | null;
  /** Every other team field the event carries (`event.team`, `user_team`, `source_team`); all must match. */
  otherTeamIds: string[];
  /** True when the envelope says the channel is shared with another organisation. */
  externalShared: boolean;
  userId: string | null;
  channelId: string | null;
  channelType: string | null;
  /** `message_changed`, `bot_message`, `thread_broadcast`, `file_share`, … ; null for a plain message. */
  subtype: string | null;
  botId: string | null;
  ts: string | null;
  threadTs: string | null;
  hasFiles: boolean;
  text: string;
}

export type MessageHandler = (m: InboundMessage) => Promise<void>;

export type PostOnceResult = 'posted' | 'not-posted' | 'unknown';

export interface SlackSession {
  /** The DM channel between the pinned user and the app (`conversations.open`). */
  dmChannelId: string;
}

export interface SlackPort {
  /** Connects, opens the DM with the pinned user, then delivers every message event to `onMessage`. */
  start(onMessage: MessageHandler): Promise<SlackSession>;
  /** Posts to the pinned user's DM. There is no way to post anywhere else. */
  postToDm(text: string): Promise<void>;
  /**
   * v0.4 review m6: posts to the DM with one request and no retry inside the client, and says
   * whether Slack took it: `posted`; `not-posted` when Slack answered and refused (an error
   * answer, a rate limit) or nothing was sent; `unknown` when the request may have reached Slack
   * (a timeout, a lost connection, an unexpected status). Never throws.
   */
  postToDmOnce(text: string): Promise<PostOnceResult>;
  stop(): Promise<void>;
}
