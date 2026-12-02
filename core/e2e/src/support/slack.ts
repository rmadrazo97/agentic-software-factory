// The Slack door (WP-17) as `factory up` starts it: its own 0600 `slack.yaml` and API token in the
// owner's home, the real API client with the `slack` door header against the world's service,
// and `FakeSlack` in place of Bolt's Socket Mode connection. The notifier is driven by hand
// (`poll()`), not by its 15-second timer.
import { API_URL_ENV, createApiClient, LOCAL_FILES } from '@asf/api';
import { type RunningDoor, runSlackDoor } from '@asf/slack';
import { FakeSlack, PIN, rawLogger } from '@asf/slack/testing';
import type { World } from './world.js';

export const BOT_TOKEN = 'xoxb-1111111111-2222222222-e2eBOTtokenABCDEF';
export const APP_TOKEN = 'xapp-1-A0E2EAPP01-3333333333-e2eappTOKEN0123';

export interface SlackDoor {
  slack: FakeSlack;
  door: RunningDoor;
  log: ReturnType<typeof rawLogger>;
  /** Every API path the door called (`/v1/request`, …), in order. */
  calls: string[];
  /** One poll-and-compare; returns the posts it made. */
  poll(): Promise<string[]>;
}

/** v0.4: the weekly post's clock and check interval (scenario aq drives `door.weekly.tick()` by hand). */
export interface SlackDoorOptions {
  now?: () => Date;
  weeklyMs?: number;
  /** v1.x ACC: the accept page's origin in `slack.yaml` (hand-overs link it). */
  acceptUrl?: string;
}

export async function startSlackDoor(w: World, o: SlackDoorOptions = {}): Promise<SlackDoor> {
  await w.writePrivate(
    LOCAL_FILES.slack,
    `workspaceId: ${PIN.workspaceId}\nuserId: ${PIN.userId}\nbotToken: ${BOT_TOKEN}\nappToken: ${APP_TOKEN}\n${o.acceptUrl ? `acceptUrl: ${o.acceptUrl}\n` : ''}`,
  );
  const slack = new FakeSlack();
  const log = rawLogger();
  const calls: string[] = [];
  // The real client over real HTTP; the fetch only notes which action each call was.
  const counting: typeof fetch = (input, init) => {
    calls.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
    return fetch(input, init);
  };
  const door = await runSlackDoor({
    homeDir: w.home,
    env: { [API_URL_ENV]: w.svc.apiUrl },
    logger: log,
    pollMs: 60 * 60 * 1000,
    // The weekly check never fires on its own in a scenario: an hour by default.
    weeklyMs: o.weeklyMs ?? 60 * 60 * 1000,
    ...(o.now ? { now: o.now } : {}),
    makePort: () => slack,
    makeApi: (baseUrl, apiToken, pin) =>
      createApiClient({ baseUrl, apiToken, door: { kind: 'slack', pin }, fetch: counting }),
  });
  w.onClose(() => door.stop());
  return {
    slack,
    door,
    log,
    calls,
    async poll() {
      await door.notifier.tick();
      return slack.take();
    },
  };
}
