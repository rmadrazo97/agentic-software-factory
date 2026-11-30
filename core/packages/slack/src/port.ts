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

export interface SlackSession {
  /** The DM channel between the pinned user and the app (`conversations.open`). */
  dmChannelId: string;
}

export interface SlackPort {
  /** Connects, opens the DM with the pinned user, then delivers every message event to `onMessage`. */
  start(onMessage: MessageHandler): Promise<SlackSession>;
  /** Posts to the pinned user's DM. There is no way to post anywhere else. */
  postToDm(text: string): Promise<void>;
  stop(): Promise<void>;
}
