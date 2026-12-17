// The door (plan §10, plan-v0.3 §3.7): identity check → once per event → parse → at most one
// catalogue action → a fixed-template reply in the owner's DM. It holds no logic of its own and
// no door-only action. `accept` calls nothing: it answers with the hand-over (§3.8).
import { type AcceptHandover, type ApiClient, ApiError, mask, type SlackPin } from '@asf/api';
import { type Command, parseCommand } from './commands.js';
import { checkIdentity, type DropReason, type IgnoreReason, SeenEvents } from './identity.js';
import { type DoorLogger, errorName } from './log.js';
import type { InboundMessage, PostOnceResult, SlackPort } from './port.js';
import * as t from './templates.js';

/**
 * The catalogue actions this door may call: every HTTP action but `accept`, which is absent by
 * type; the shared client also refuses it for the `slack` door before sending (decision 57,
 * plan-v0.3 §3.8). `brief` is `getStepInput` with a key. `config` also finds the one configured
 * app when `request` has no `--app`.
 */
export type SlackApi = Pick<
  ApiClient,
  | 'request'
  | 'status'
  | 'needsYou'
  | 'whoami'
  | 'history'
  | 'pause'
  | 'resume'
  | 'kill'
  | 'retry'
  | 'config'
  | 'getStepInput'
  | 'answer'
  | 'onboard'
  | 'digest'
  | 'close'
  | 'replay'
  | 'ask'
>;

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
  /**
   * The hand-over for `accept <key>` from what the door already read (the notifier's last brief
   * rows), so `accept` calls no action at all. Null or absent: the reply is the command only.
   */
  handOver?: (key: string) => AcceptHandover | null;
}

export interface Door {
  /** The DM channel opened at start. */
  readonly dmChannelId: string;
  handle(m: InboundMessage): Promise<Outcome>;
  /** Masks the whole text once more and posts it to the owner's DM. Never throws. */
  post(text: string): Promise<boolean>;
  /** Review m6: one masked post with no retry anywhere, for the weekly digest (`SlackPort.postToDmOnce`). */
  postOnce(text: string): Promise<PostOnceResult>;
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

  async function postOnce(text: string): Promise<PostOnceResult> {
    try {
      return await o.port.postToDmOnce(mask(text));
    } catch (e) {
      o.logger.warn(`post to the DM failed (${errorName(e)})`);
      return 'unknown';
    }
  }

  async function call<T>(
    action: string,
    f: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; reply: string; code: string | null }> {
    try {
      return { ok: true, value: await f() };
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'internal') {
        o.logger.info(`${action} refused (${e.code}${e.rule ? `: ${e.rule}` : ''})`);
        return { ok: false, reply: t.refused(e.code, e.rule), code: e.code };
      }
      o.logger.warn(`${action} failed (${errorName(e)})`);
      return { ok: false, reply: t.serviceDown(), code: null };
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
      case 'ask': {
        // v1.x ASK: the question goes to the service unchanged, as data; the reply is the person's.
        const r = await call('ask', () => o.api.ask({ question: c.question }));
        if (!r.ok) return r.code === 'not-found' ? t.askOff() : r.reply;
        return t.askReply(r.value);
      }
      case 'request': {
        const app = await resolveApp(c.app);
        if (!app.ok) return app.reply;
        // The text goes to the service unchanged, as untrusted input; the service masks it.
        const r = await call('request', () => o.api.request({ app: app.app, text: c.text }));
        return r.ok ? t.requestCreated(r.value.key, r.value.url) : r.reply;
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
      case 'whoami': {
        const r = await call('whoami', () => o.api.whoami({}));
        return r.ok ? t.whoami(r.value) : r.reply;
      }
      case 'history': {
        const r = await call('history', () => o.api.history({ limit: t.HISTORY_POST_MAX }));
        return r.ok ? t.history(r.value) : r.reply;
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
      case 'retry': {
        const key = c.key;
        const r = await call('retry', () => o.api.retry({ key }));
        return r.ok ? t.retried(r.value) : r.reply;
      }
      case 'answer': {
        // The texts go to the service unchanged, as untrusted input; it masks them. None is echoed.
        const { key, answers } = c;
        const r = await call('answer', () => o.api.answer({ key, answers }));
        return r.ok ? t.answered(r.value, answers.length) : r.reply;
      }
      case 'onboard': {
        const { repo, name } = c;
        const r = await call('onboard', () => o.api.onboard({ repo, name }));
        return r.ok ? t.onboardCreated(r.value, name) : r.reply;
      }
      case 'brief': {
        const key = c.key;
        const r = await call('getStepInput', () => o.api.getStepInput({ key }));
        if (r.ok) return t.briefAccepted(key, r.value);
        return r.code === 'not-found' ? t.noAcceptedBrief(key) : r.reply;
      }
      case 'config': {
        const r = await call('config', () => o.api.config(c.refresh ? { refresh: true } : {}));
        return r.ok ? t.config(r.value, now()) : r.reply;
      }
      case 'digest': {
        // Fixed fields only, no title (inv-36); never `claimPost`: the weekly post is `weekly.ts`'s.
        const week = c.week;
        const r = await call('digest', () => o.api.digest(week === null ? {} : { week }));
        return r.ok ? t.digest(r.value) : r.reply;
      }
      case 'close': {
        const { key, reason } = c;
        const r = await call('close', () => o.api.close({ key, reason }));
        return r.ok ? t.closed(r.value) : r.reply;
      }
      case 'replay': {
        const { runner, set } = c;
        const r = await call('replay', () => o.api.replay(set === null ? { runner } : { runner, set }));
        return r.ok ? t.replayed(r.value) : r.reply;
      }
      case 'accept':
        return t.acceptHandOver(c.key, c.key === null ? null : (o.handOver?.(c.key) ?? null));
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
    postOnce,
    counters: () => ({ ...counts }),
    stop: () => o.port.stop(),
  };
}
