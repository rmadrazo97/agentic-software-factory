// The three-ID check (invariant 17), run before any parse: the workspace, the user and the DM
// channel must equal the pinned ones. Then the kinds of message the door ignores: bot messages,
// edits and other subtypes, files, thread replies and broadcasts. The verdict holds a reason
// code only; the sender's IDs are never kept.
import type { SlackPin } from '@asf/api';
import type { InboundMessage } from './port.js';

export const DROP_REASONS = ['wrong-workspace', 'wrong-user', 'wrong-channel'] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export const IGNORE_REASONS = ['bot', 'subtype', 'file', 'thread', 'no-event-id', 'duplicate', 'empty'] as const;
export type IgnoreReason = (typeof IGNORE_REASONS)[number];

export type Verdict =
  | { kind: 'accept' }
  | { kind: 'drop'; reason: DropReason }
  | { kind: 'ignore'; reason: IgnoreReason };

export function checkIdentity(m: InboundMessage, pin: SlackPin, dmChannelId: string): Verdict {
  if (m.workspaceId !== pin.workspaceId || m.externalShared || m.otherTeamIds.some((t) => t !== pin.workspaceId)) {
    return { kind: 'drop', reason: 'wrong-workspace' };
  }
  if (m.userId !== pin.userId) return { kind: 'drop', reason: 'wrong-user' };
  if (m.channelId !== dmChannelId || m.channelType !== 'im') return { kind: 'drop', reason: 'wrong-channel' };
  if (m.botId !== null || m.subtype === 'bot_message') return { kind: 'ignore', reason: 'bot' };
  if (m.subtype === 'file_share' || m.hasFiles) return { kind: 'ignore', reason: 'file' };
  if (m.subtype === 'thread_broadcast' || (m.threadTs !== null && m.threadTs !== m.ts)) {
    return { kind: 'ignore', reason: 'thread' };
  }
  if (m.subtype !== null) return { kind: 'ignore', reason: 'subtype' };
  if (m.eventId === null) return { kind: 'ignore', reason: 'no-event-id' };
  if (m.text.trim() === '') return { kind: 'ignore', reason: 'empty' };
  return { kind: 'accept' };
}

/** Remembers recent event IDs (and message timestamps) so a redelivered event is handled once. */
export class SeenEvents {
  private readonly seen = new Set<string>();
  constructor(private readonly max = 2000) {}

  /** True the first time; false for a redelivery. */
  firstTime(m: InboundMessage): boolean {
    const keys = [`e:${m.eventId ?? ''}`, ...(m.ts ? [`m:${m.channelId ?? ''}:${m.ts}`] : [])];
    if (keys.some((k) => this.seen.has(k))) return false;
    for (const k of keys) this.seen.add(k);
    while (this.seen.size > this.max) {
      const oldest = this.seen.values().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
    return true;
  }
}
