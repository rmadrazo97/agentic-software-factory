// The Bolt Socket Mode adapter: the only file that imports `@slack/bolt` (inv 17). The door
// dials out over a WebSocket; it opens no port and needs no public URL (inv 1). At start it
// checks that the bot token belongs to the pinned workspace and opens the DM with the pinned
// user; it posts only to that DM. Tokens go to Bolt and nowhere else.

import type { SlackDoorConfig } from '@asf/api';
import { SlackChannelIdSchema } from '@asf/api';
import { App, type Logger, LogLevel, type SlackEventMiddlewareArgs, SocketModeReceiver, webApi } from '@slack/bolt';
import { type DoorLogger, errorName } from './log.js';
import type { InboundMessage, MessageHandler, PostOnceResult, SlackPort, SlackSession } from './port.js';

export class SlackStartError extends Error {
  override readonly name = 'SlackStartError';
  constructor(
    readonly rule: 'wrong-workspace' | 'no-dm' | 'auth-failed',
    message: string,
  ) {
    super(message);
  }
}

export interface BoltPortOptions {
  config: SlackDoorConfig;
  logger: DoorLogger;
  /** Tests: a `SocketModeReceiver` whose client never connects. Default: a real one. */
  receiver?: SocketModeReceiver;
  /** Tests: an axios adapter that answers Web API calls with no network. */
  webApiAdapter?: webApi.WebClientOptions['adapter'];
}

/** Bolt's and the Socket Mode client's own logs, masked and capped; debug and info are dropped. */
function boltLogger(log: DoorLogger): Logger {
  let level = LogLevel.WARN;
  const text = (args: unknown[]) =>
    `bolt: ${args.map((a) => (a instanceof Error ? errorName(a) : typeof a === 'string' ? a : typeof a)).join(' ')}`;
  return {
    debug: () => {},
    info: () => {},
    warn: (...a: unknown[]) => log.warn(text(a)),
    error: (...a: unknown[]) => log.error(text(a)),
    setLevel: (l: LogLevel) => {
      level = l;
    },
    getLevel: () => level,
    setName: () => {},
  };
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

/** Reduces a `message` event and its envelope to the fields the door reads. */
export function toInbound(body: Record<string, unknown>, event: Record<string, unknown>): InboundMessage {
  const otherTeamIds = [event.team, event.user_team, event.source_team]
    .map((v) => (v === undefined ? null : typeof v === 'string' ? v : '?'))
    .filter((v): v is string => v !== null);
  return {
    eventId: str(body.event_id),
    workspaceId: str(body.team_id),
    otherTeamIds,
    externalShared: body.is_ext_shared_channel === true,
    userId: str(event.user),
    channelId: str(event.channel),
    channelType: str(event.channel_type),
    subtype: str(event.subtype),
    botId: str(event.bot_id),
    ts: str(event.ts),
    threadTs: str(event.thread_ts),
    hasFiles: Array.isArray(event.files) && event.files.length > 0,
    text: typeof event.text === 'string' ? event.text : '',
  };
}

/**
 * Review m6: whether Slack took a post that threw. Slack's answer with `ok: false` (the platform
 * error) and a rate limit mean it was refused; any other failure may have reached Slack.
 */
export function postOutcomeOf(e: unknown): Exclude<PostOnceResult, 'posted'> {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === webApi.ErrorCode.PlatformError || code === webApi.ErrorCode.RateLimitedError) return 'not-posted';
  return 'unknown';
}

export function createBoltSlackPort(o: BoltPortOptions): SlackPort {
  const logger = boltLogger(o.logger);
  let app: App | null = null;
  let dm: string | null = null;
  /** One request per call, no retry and no waiting out a rate limit (review m6): the weekly post's client. */
  let once: webApi.WebClient | null = null;

  return {
    async start(onMessage: MessageHandler): Promise<SlackSession> {
      const receiver =
        o.receiver ?? new SocketModeReceiver({ appToken: o.config.appToken, logger, logLevel: LogLevel.WARN });
      const a = new App({
        token: o.config.botToken,
        receiver,
        logger,
        logLevel: LogLevel.WARN,
        ignoreSelf: true,
        deferInitialization: true,
        ...(o.webApiAdapter ? { clientOptions: { adapter: o.webApiAdapter } } : {}),
      });
      try {
        await a.init();
      } catch (e) {
        throw new SlackStartError('auth-failed', `Slack refused the bot token (${errorName(e)})`);
      }
      const auth = await a.client.auth.test();
      if (!auth.ok || auth.team_id !== o.config.workspaceId) {
        throw new SlackStartError('wrong-workspace', 'the bot token does not belong to the pinned workspace');
      }
      const opened = await a.client.conversations.open({ users: o.config.userId });
      const channel = opened.channel?.id;
      if (!opened.ok || !SlackChannelIdSchema.safeParse(channel).success) {
        throw new SlackStartError('no-dm', 'could not open the DM with the pinned user');
      }
      dm = channel as string;
      once = new webApi.WebClient(o.config.botToken, {
        retryConfig: { retries: 0 },
        rejectRateLimitedCalls: true,
        logger,
        logLevel: LogLevel.WARN,
        ...(o.webApiAdapter ? { adapter: o.webApiAdapter } : {}),
      });

      a.event('message', async ({ event, body }: SlackEventMiddlewareArgs<'message'>) => {
        await onMessage(
          toInbound(body as unknown as Record<string, unknown>, event as unknown as Record<string, unknown>),
        );
      });
      a.error(async (e) => {
        o.logger.error(`listener error (${errorName(e)})`);
      });
      await a.start();
      app = a;
      return { dmChannelId: dm };
    },

    async postToDm(text: string): Promise<void> {
      if (!app || !dm) throw new Error('the Slack door is not started');
      await app.client.chat.postMessage({ channel: dm, text, mrkdwn: true, unfurl_links: false, unfurl_media: false });
    },

    async postToDmOnce(text: string): Promise<PostOnceResult> {
      if (!once || !dm) return 'not-posted';
      try {
        await once.chat.postMessage({ channel: dm, text, mrkdwn: true, unfurl_links: false, unfurl_media: false });
        return 'posted';
      } catch (e) {
        return postOutcomeOf(e);
      }
    },

    async stop(): Promise<void> {
      once = null;
      const a = app;
      app = null;
      if (a) await a.stop();
    },
  };
}
