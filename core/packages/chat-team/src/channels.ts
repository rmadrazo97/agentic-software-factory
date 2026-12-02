// Which inbound the team door reads at all (CHT-1, CHT-5, decision 65), decided before any parse
// or call:
// 1. the workspace: the configured one in every team field; no enterprise, no Slack Connect;
// 2. addressed to the door: an `app_mention`, or the `/factory` command. Nothing else is read;
// 3. where: with history off (the default), `/factory` in a DM only: a mention, or the command in
//    a channel, is dropped (`history-off`); with history on, also a channel the bot is in, and
//    only a listed one when `DeployConfig.chat.channels` lists any;
// 4. kinds the door ignores: bots, edited or other subtypes, files, empty text, redeliveries.
// The verdict holds a reason code only; the sender's IDs are not kept.
import { SlackUserIdSchema } from '@asf/api';
import { SlackDmChannelIdSchema, SlackTeamChannelIdSchema, TEAM_SLASH_COMMAND } from './contract.js';
import type { TeamInbound } from './inbound.js';

export const TEAM_DROP_REASONS = [
  'wrong-workspace',
  'not-addressed',
  'wrong-command',
  'history-off',
  'channel-not-allowed',
] as const;
export type TeamDropReason = (typeof TEAM_DROP_REASONS)[number];
export const TEAM_IGNORE_REASONS = ['bot', 'subtype', 'file', 'no-id', 'duplicate', 'empty'] as const;
export type TeamIgnoreReason = (typeof TEAM_IGNORE_REASONS)[number];

export type GateVerdict =
  | { kind: 'accept'; where: 'dm' | 'channel' }
  | { kind: 'drop'; reason: TeamDropReason }
  | { kind: 'ignore'; reason: TeamIgnoreReason };

export interface GateConfig {
  workspace: string;
  /** Decision 65: channels are read only when the factory's code turns history on. */
  history: boolean;
  /** With history on and not empty: the only channels read. */
  channels: ReadonlySet<string>;
}

export function checkTeamMessage(m: TeamInbound, c: GateConfig): GateVerdict {
  if (
    m.workspaceId !== c.workspace ||
    m.enterprise ||
    m.externalShared ||
    m.otherTeamIds.some((t) => t !== c.workspace)
  ) {
    return { kind: 'drop', reason: 'wrong-workspace' };
  }
  if (m.via === 'other') return { kind: 'drop', reason: 'not-addressed' };
  if (m.via === 'command' && m.command !== TEAM_SLASH_COMMAND) return { kind: 'drop', reason: 'wrong-command' };
  if (!SlackUserIdSchema.safeParse(m.userId).success) return { kind: 'drop', reason: 'wrong-workspace' };
  let where: 'dm' | 'channel';
  if (!c.history && m.via !== 'command') return { kind: 'drop', reason: 'history-off' };
  if (SlackDmChannelIdSchema.safeParse(m.channelId).success) where = 'dm';
  else if (!SlackTeamChannelIdSchema.safeParse(m.channelId).success) {
    return { kind: 'drop', reason: 'channel-not-allowed' };
  } else if (!c.history) return { kind: 'drop', reason: 'history-off' };
  else if (c.channels.size === 0 || c.channels.has(m.channelId as string)) where = 'channel';
  else return { kind: 'drop', reason: 'channel-not-allowed' };
  if (m.botId !== null || m.subtype === 'bot_message') return { kind: 'ignore', reason: 'bot' };
  if (m.subtype === 'file_share' || m.hasFiles) return { kind: 'ignore', reason: 'file' };
  if (m.subtype !== null) return { kind: 'ignore', reason: 'subtype' };
  if (m.dedupeId === null) return { kind: 'ignore', reason: 'no-id' };
  return { kind: 'accept', where };
}

/**
 * The text addressed to the door: a command's text as typed; a mention's text with the leading
 * mention of the door's bot user removed. A mention that does not start the message reads as
 * help, so "thanks <@bot>" starts nothing.
 */
export function addressedText(m: TeamInbound, botUserId: string): string | null {
  if (m.via === 'command') return m.text;
  const lead = new RegExp(`^\\s*<@${botUserId}(?:\\|[^>]*)?>[\\s:,]*`);
  const match = lead.exec(m.text);
  return match ? m.text.slice(match[0].length) : null;
}

/** Remembers recent dedupe IDs so a redelivered envelope is handled once. */
export class SeenIds {
  private readonly seen = new Set<string>();
  constructor(private readonly max = 2000) {}

  firstTime(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    while (this.seen.size > this.max) {
      const oldest = this.seen.values().next();
      if (oldest.done) break;
      this.seen.delete(oldest.value);
    }
    return true;
  }
}
