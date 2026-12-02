// v1.x CHT (wave 2 wiring): Socket Mode for the team door. Like `bolt.ts`, it dials out and opens no
// port (inv 1; decision 72: the client's ingress still serves `/v1/hooks/*` only). It listens for the
// `/factory` command and, only with channel history on (decision 65), `app_mention`; no `message`
// event is subscribed in either manifest, so no plain channel or DM message reaches the door (CHT-5).
// The command is acknowledged empty: Slack shows nothing in the channel (CHT-3).
import { type TeamInbound, toTeamInbound } from '@asf/chat-team';
import { App, type Logger, LogLevel, SocketModeReceiver, type webApi } from '@slack/bolt';
import { SlackStartError } from './bolt.js';
import { type DoorLogger, errorName } from './log.js';

export interface TeamSocket {
  botUserId: string;
  workspaceName: string;
}

export interface TeamSocketPort {
  start(onInbound: (m: TeamInbound) => Promise<void>): Promise<TeamSocket>;
  stop(): Promise<void>;
}

export interface BoltTeamPortOptions {
  workspaceId: string;
  botToken: string;
  appToken: string;
  logger: DoorLogger;
  /** Decision 65: `factory.yaml` `chat.history`; off, no `app_mention` listener. */
  history: boolean;
  receiver?: SocketModeReceiver;
  webApiAdapter?: webApi.WebClientOptions['adapter'];
}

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

export function createBoltTeamPort(o: BoltTeamPortOptions): TeamSocketPort {
  const logger = boltLogger(o.logger);
  let app: App | null = null;
  return {
    async start(onInbound) {
      const receiver = o.receiver ?? new SocketModeReceiver({ appToken: o.appToken, logger, logLevel: LogLevel.WARN });
      const a = new App({
        token: o.botToken,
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
      if (!auth.ok || auth.team_id !== o.workspaceId || typeof auth.user_id !== 'string') {
        throw new SlackStartError('wrong-workspace', 'the bot token does not belong to the configured workspace');
      }
      if (o.history) {
        a.event('app_mention', async ({ body }) => {
          await onInbound(toTeamInbound({ type: 'events_api', payload: body }));
        });
      }
      a.command('/factory', async ({ ack, body }) => {
        await ack();
        await onInbound(toTeamInbound({ type: 'slash_commands', payload: body }));
      });
      a.error(async (e) => {
        o.logger.error(`listener error (${errorName(e)})`);
      });
      await a.start();
      app = a;
      return { botUserId: auth.user_id, workspaceName: typeof auth.team === 'string' ? auth.team : '' };
    },
    async stop() {
      const a = app;
      app = null;
      if (a) await a.stop();
    },
  };
}
