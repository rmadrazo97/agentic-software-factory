// The door's process (plan §10): read the two 0600 files, connect to Slack, poll the service.
// `factory up` starts it with `node packages/slack/dist/main.js` when `slack.yaml` exists.
import { homedir } from 'node:os';
import { createApiClient, INSTANCE_ENV } from '@asf/api';
import { createBoltSlackPort } from './bolt.js';
import { apiBaseUrl, doorPaths, loadApiToken, loadSlackConfig } from './config.js';
import { type Door, type SlackApi, startDoor } from './door.js';
import { type DoorLogger, errorName } from './log.js';
import { createNotifier, type Notifier } from './notifier.js';
import type { SlackPort } from './port.js';
import { createWeeklyDigest, type WeeklyDigest } from './weekly.js';

export interface RunDeps {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  logger: DoorLogger;
  /** Tests: replace the Bolt port and the HTTP client. */
  makePort?: (config: Awaited<ReturnType<typeof loadSlackConfig>>) => SlackPort;
  makeApi?: (baseUrl: string, apiToken: string, pin: { workspaceId: string; userId: string }) => SlackApi;
  pollMs?: number;
  /** Tests: the weekly post's check interval and clock (plan-v0.4 §3.2). */
  weeklyMs?: number;
  now?: () => Date;
}

export interface RunningDoor {
  door: Door;
  notifier: Notifier;
  /** The Monday post of the week that just ended, claimed once with `digest { claimPost }`. */
  weekly: WeeklyDigest;
  stop(): Promise<void>;
}

export async function runSlackDoor(d: RunDeps): Promise<RunningDoor> {
  const paths = doorPaths(d.homeDir ?? homedir(), (d.env ?? process.env)[INSTANCE_ENV] || undefined); // AU-11
  const config = await loadSlackConfig(paths.slackConfig);
  const apiToken = await loadApiToken(paths.apiToken);
  const pin = { workspaceId: config.workspaceId, userId: config.userId };
  const baseUrl = apiBaseUrl(d.env ?? process.env);
  const api: SlackApi = d.makeApi
    ? d.makeApi(baseUrl, apiToken, pin)
    : createApiClient({ baseUrl, apiToken, door: { kind: 'slack', pin } });
  const port = d.makePort ? d.makePort(config) : createBoltSlackPort({ config, logger: d.logger });
  // `accept <key>` answers from the notifier's last brief rows: it calls no action (§3.8).
  let notifierRef: Notifier | null = null;
  const door = await startDoor({
    port,
    api,
    pin,
    logger: d.logger,
    ...(d.now ? { now: d.now } : {}),
    handOver: (key) => notifierRef?.handOver(key) ?? null,
  });
  const notifier = createNotifier({
    api,
    post: door.post,
    logger: d.logger,
    ...(d.pollMs ? { intervalMs: d.pollMs } : {}),
    ...(d.now ? { now: d.now } : {}),
    ...(config.acceptUrl ? { acceptOrigin: config.acceptUrl } : {}),
  });
  notifierRef = notifier;
  await notifier.start();
  const weekly = createWeeklyDigest({
    api,
    post: door.postOnce,
    logger: d.logger,
    ...(d.now ? { now: d.now } : {}),
    ...(d.weeklyMs ? { intervalMs: d.weeklyMs } : {}),
  });
  weekly.start();
  d.logger.info('started');
  return {
    door,
    notifier,
    weekly,
    async stop() {
      notifier.stop();
      weekly.stop();
      try {
        await door.stop();
      } catch (e) {
        d.logger.warn(`stop failed (${errorName(e)})`);
      }
    },
  };
}
