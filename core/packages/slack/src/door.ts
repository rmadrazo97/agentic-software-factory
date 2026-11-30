// The door (plan §10): identity check → once per event → parse → at most one catalogue action →
// a fixed-template reply in the owner's DM. It holds no logic of its own and no door-only action.
import { type ApiClient, ApiError, mask, type SlackPin } from '@asf/api';
import { type Command, parseCommand } from './commands.js';
import { checkIdentity, type DropReason, type IgnoreReason, SeenEvents } from './identity.js';
import { type DoorLogger, errorName } from './log.js';
import type { InboundMessage, SlackPort } from './port.js';
import * as t from './templates.js';

/**
 * The catalogue actions this door may call. `accept` and `retry` are absent by type, and the
 * shared client also refuses them for the `slack` door before sending (decision 57).
 * `config` is used only to find the one configured app when `request` has no `--app`.
 */
export type SlackApi = Pick<ApiClient, 'request' | 'status' | 'needsYou' | 'pause' | 'resume' | 'kill' | 'config'>;

export type Outcome =
  | { kind: 'handled'; command: Command['kind'] }
  | { kind: 'dropped'; reason: DropReason }
  | { kind: 'ignored'; reason: IgnoreReason };

/** Counts only: no IDs, no text (telemetry: no per-person data). */
export type DoorCounters = Record<DropReason | IgnoreReason | 'handled', number>;

export interface DoorOptions {
  port: SlackPort;
  api: SlackApi;
  pin: SlackPin;
  logger: DoorLogger;
  now?: () => Date;
}

export interface Door {
  /** The DM channel opened at start. */
  readonly dmChannelId: string;
  handle(m: InboundMessage): Promise<Outcome>;
  /** Masks the whole text once more and posts it to the owner's DM. Never throws. */
  post(text: string): Promise<boolean>;
  counters(): DoorCounters;
  stop(): Promise<void>;
}

function zeroCounters(): DoorCounters {
  return {
    'wrong-workspace': 0,
    'wrong-user': 0,
    'wrong-channel': 0,
    bot: 0,
    subtype: 0,
    file: 0,
    thread: 0,
    'no-event-id': 0,
    duplicate: 0,
    empty: 0,
    handled: 0,
  };
}

/** Starts the port, opens the DM and returns the running door. */
export async function startDoor(o: DoorOptions): Promise<Door> {
  const now = o.now ?? (() => new Date());
  const seen = new SeenEvents();
  const counts = zeroCounters();
  let dmChannelId = '';

  async function post(text: string): Promise<boolean> {
    try {
      await o.port.postToDm(mask(text));
      return true;
    } catch (e) {
      o.logger.warn(`post to the DM failed (${errorName(e)})`);
      return false;
    }
  }

  async function call<T>(
    action: string,
    f: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; reply: string }> {
    try {
      return { ok: true, value: await f() };
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'internal') {
        o.logger.info(`${action} refused (${e.code}${e.rule ? `: ${e.rule}` : ''})`);
        return { ok: false, reply: t.refused(e.code, e.rule) };
      }
      o.logger.warn(`${action} failed (${errorName(e)})`);
      return { ok: false, reply: t.serviceDown() };
    }
  }

  /** `--app` goes to the service as given (it refuses an unknown app); without it, the one configured app. */
  async function resolveApp(app: string | null): Promise<{ ok: true; app: string } | { ok: false; reply: string }> {
    if (app !== null) return { ok: true, app };
    const cfg = await call('config', () => o.api.config({}));
    if (!cfg.ok) return cfg;
    const names = cfg.value.apps.map((a) => a.name);
    if (names.length === 1) return { ok: true, app: names[0] as string };
    return { ok: false, reply: t.chooseApp(names) };
  }

  async function run(c: Command): Promise<string> {
    switch (c.kind) {
      case 'request': {
        const app = await resolveApp(c.app);
        if (!app.ok) return app.reply;
        // The text goes to the service unchanged, as untrusted input; the service masks it.
        const r = await call('request', () => o.api.request({ app: app.app, text: c.text }));
        return r.ok ? t.requestCreated(r.value.key) : r.reply;
      }
      case 'status': {
        if (c.key === null) {
          const r = await call('status', () => o.api.status({}));
          if (!r.ok) return r.reply;
          return r.value.kind === 'factory' ? t.factoryStatus(r.value, now()) : t.serviceDown();
        }
        const key = c.key;
        const r = await call('status', () => o.api.status({ key }));
        if (!r.ok) return r.reply;
        return r.value.kind === 'item' ? t.itemStatus(r.value) : t.serviceDown();
      }
      case 'needs-you': {
        const r = await call('needsYou', () => o.api.needsYou({}));
        return r.ok ? t.needsYou(r.value) : r.reply;
      }
      case 'pause': {
        const r = await call('pause', () => o.api.pause({}));
        return r.ok ? t.paused() : r.reply;
      }
      case 'resume': {
        const r = await call('resume', () => o.api.resume({}));
        return r.ok ? t.resumed() : r.reply;
      }
      case 'kill': {
        const target = c.target;
        const r = await call('kill', () => o.api.kill(target));
        return r.ok ? t.killed(r.value, target) : r.reply;
      }
      case 'accept':
        return t.acceptHandOver(c.key);
      case 'cli-only':
        return t.cliOnly(c.name);
      case 'help':
        return t.help(c.problem);
    }
  }

  async function handle(m: InboundMessage): Promise<Outcome> {
    const verdict = checkIdentity(m, o.pin, dmChannelId);
    if (verdict.kind === 'drop') {
      counts[verdict.reason] += 1;
      o.logger.info(`dropped an event (${verdict.reason}; ${counts[verdict.reason]} so far)`);
      return { kind: 'dropped', reason: verdict.reason };
    }
    if (verdict.kind === 'ignore') {
      counts[verdict.reason] += 1;
      return { kind: 'ignored', reason: verdict.reason };
    }
    if (!seen.firstTime(m)) {
      counts.duplicate += 1;
      return { kind: 'ignored', reason: 'duplicate' };
    }
    counts.handled += 1;
    const command = parseCommand(m.text);
    o.logger.info(`command ${command.kind}`);
    await post(await run(command));
    return { kind: 'handled', command: command.kind };
  }

  // An event that arrives while `start` is still settling waits for the DM channel ID.
  let started: Promise<unknown> = Promise.resolve();
  started = o.port
    .start(async (m) => {
      try {
        await started;
        await handle(m);
      } catch (e) {
        o.logger.error(`handling an event failed (${errorName(e)})`);
      }
    })
    .then((session) => {
      dmChannelId = session.dmChannelId;
    });
  await started;

  return {
    get dmChannelId() {
      return dmChannelId;
    },
    handle,
    post,
    counters: () => ({ ...counts }),
    stop: () => o.port.stop(),
  };
}
