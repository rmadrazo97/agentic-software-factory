// FakeSlack: the test implementation of `SlackPort`. It delivers message events the way the Bolt
// adapter would (already reduced to `InboundMessage`) and records every post. Test code only.
import type { InboundMessage, MessageHandler, PostOnceResult, SlackPort, SlackSession } from '../port.js';

export const PIN = { workspaceId: 'T0PINNED1', userId: 'U0OWNER01' } as const;
export const DM = 'D0OWNERDM1';

let seq = 0;

/** A plain message from the pinned owner in their DM; override any field to make it something else. */
export function ownerMessage(text: string, over: Partial<InboundMessage> = {}): InboundMessage {
  seq += 1;
  const ts = `1764500000.${String(seq).padStart(6, '0')}`;
  return {
    eventId: `Ev0TEST${seq}`,
    workspaceId: PIN.workspaceId,
    otherTeamIds: [PIN.workspaceId],
    externalShared: false,
    userId: PIN.userId,
    channelId: DM,
    channelType: 'im',
    subtype: null,
    botId: null,
    ts,
    threadTs: null,
    hasFiles: false,
    text,
    ...over,
  };
}

export class FakeSlack implements SlackPort {
  readonly posts: string[] = [];
  /** Every post ever made (`take` does not clear it). */
  readonly history: string[] = [];
  started = false;
  stopped = false;
  private handler: MessageHandler | null = null;
  private failPosts = 0;
  private readonly onceAnswers: Exclude<PostOnceResult, 'posted'>[] = [];

  constructor(private readonly dmChannelId: string = DM) {}

  async start(onMessage: MessageHandler): Promise<SlackSession> {
    this.handler = onMessage;
    this.started = true;
    return { dmChannelId: this.dmChannelId };
  }

  async postToDm(text: string): Promise<void> {
    if (this.failPosts > 0) {
      this.failPosts -= 1;
      throw new Error('fake post failure');
    }
    this.posts.push(text);
    this.history.push(text);
  }

  /**
   * Review m6: one attempt. A scripted `not-posted` posts nothing; a scripted `unknown` delivers
   * the message (as a timeout after Slack took it would) and answers `unknown`.
   */
  async postToDmOnce(text: string): Promise<PostOnceResult> {
    const next = this.onceAnswers.shift();
    if (next === 'not-posted') return 'not-posted';
    this.posts.push(text);
    this.history.push(text);
    return next ?? 'posted';
  }

  /** The next `postToDmOnce` calls answer these, in order. */
  answerNextOnce(...answers: Exclude<PostOnceResult, 'posted'>[]): void {
    this.onceAnswers.push(...answers);
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  /** Delivers one event through the handler the door registered. */
  async deliver(m: InboundMessage): Promise<void> {
    if (!this.handler) throw new Error('FakeSlack not started');
    await this.handler(m);
  }

  failNextPosts(n: number): void {
    this.failPosts = n;
  }

  /** Posts since the last call. */
  take(): string[] {
    return this.posts.splice(0, this.posts.length);
  }
}
