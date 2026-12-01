// The Monday post (plan-v0.4 §3.2): the digest of the ISO week that just ended, posted once to the
// owner's DM from Monday 08:00 local. The service holds no Slack client, so the door claims the
// post with `digest { week, claimPost: true }`: the service writes `digest.posted { week }` unless
// such a row exists and answers `claimed: true` that one time. The door posts only on `claimed`,
// so a restart of either side never posts a week twice. Within one run of the door the post is
// one request with no retry inside the Slack client (review m6): a post Slack refused is retried
// from memory; a post that may have reached Slack (a timeout, a lost connection) counts as posted
// and is never sent again. So a week is posted at most once: a crash between the claim and the
// post, or a lost post that never arrived, loses it, and `factory digest --week` still shows it.
// Nothing is stored here.
import { ApiError, type IsoWeek, isoWeekMinus, isoWeekOf, isoWeekRange } from '@asf/api';
import type { SlackApi } from './door.js';
import { type DoorLogger, errorName } from './log.js';
import type { PostOnceResult } from './port.js';
import * as t from './templates.js';

/** How often the door checks whether a week is due. A due week costs one call; the rest are local. */
export const WEEKLY_CHECK_MS = 5 * 60_000;
/** The local hour on Monday from which the week that just ended is posted (*ours*, §13 call 7). */
export const WEEKLY_POST_HOUR = 8;

/** The last ISO week that has ended by `now` (UTC weeks, like the digest's window). */
export function lastEndedWeek(now: Date): IsoWeek {
  return isoWeekMinus(isoWeekOf(now), 1);
}

/**
 * When `week` may be posted: Monday 08:00 local time on the calendar day the week ends (its end
 * is a Monday 00:00 UTC), and never before the week has ended in UTC (east of UTC+8, 08:00 local
 * comes first).
 */
export function postableFrom(week: IsoWeek): Date {
  const r = isoWeekRange(week);
  if (r === null) throw new RangeError('not an ISO week');
  const e = r.end;
  const local = new Date(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), WEEKLY_POST_HOUR, 0, 0, 0);
  return local.getTime() > e.getTime() ? local : e;
}

export type WeeklyOutcome =
  /** Before Monday 08:00 local, or the week was already handled by this process. */
  | { kind: 'waiting' | 'done'; week: IsoWeek }
  /** Claimed and posted. */
  | { kind: 'posted'; week: IsoWeek }
  /** The service had already recorded this week's post (a restart of either side): nothing posted. */
  | { kind: 'not-claimed'; week: IsoWeek }
  /** Claimed, but Slack refused the post (nothing was posted); retried on the next tick. */
  | { kind: 'post-failed'; week: IsoWeek }
  /** Claimed, and the post may have reached Slack: counted as posted, never sent again (review m6). */
  | { kind: 'post-unknown'; week: IsoWeek }
  /** The service refused the claim (an `ApiError` code); not retried for this week. */
  | { kind: 'refused'; week: IsoWeek; code: string }
  /** The service did not answer; retried on the next tick. */
  | { kind: 'unavailable'; week: IsoWeek };

export interface WeeklyDigestOptions {
  api: Pick<SlackApi, 'digest'>;
  /** The door's `postOnce`: masks the whole text again and posts it to the owner's DM, one request. */
  post: (text: string) => Promise<PostOnceResult>;
  logger: DoorLogger;
  now?: () => Date;
  intervalMs?: number;
}

export interface WeeklyDigest {
  /** One check. Safe to call while another runs (the second answers `waiting`). */
  tick(): Promise<WeeklyOutcome>;
  /** Checks every `intervalMs` (the first check one interval after start) until `stop`. */
  start(): void;
  stop(): void;
}

export function createWeeklyDigest(o: WeeklyDigestOptions): WeeklyDigest {
  const now = o.now ?? (() => new Date());
  const intervalMs = o.intervalMs ?? WEEKLY_CHECK_MS;
  /** The last week this process claimed, found claimed, or was refused for. */
  let handled: IsoWeek | null = null;
  /** A claimed week whose post failed: only this process can still post it. */
  let pending: { week: IsoWeek; text: string } | null = null;
  let busy = false;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  async function postPending(): Promise<WeeklyOutcome> {
    const p = pending as { week: IsoWeek; text: string };
    const r = await o.post(p.text);
    if (r === 'posted') {
      pending = null;
      o.logger.info(`weekly digest ${p.week} posted`);
      return { kind: 'posted', week: p.week };
    }
    if (r === 'unknown') {
      // It may be in the DM already: a second post could be a duplicate, so none is made.
      pending = null;
      o.logger.warn(`weekly digest ${p.week} may not have been posted; not retried (factory digest --week shows it)`);
      return { kind: 'post-unknown', week: p.week };
    }
    o.logger.warn(`weekly digest ${p.week} not posted yet; retrying`);
    return { kind: 'post-failed', week: p.week };
  }

  async function check(): Promise<WeeklyOutcome> {
    if (pending) return postPending();
    const at = now();
    const week = lastEndedWeek(at);
    if (handled === week) return { kind: 'done', week };
    if (at.getTime() < postableFrom(week).getTime()) return { kind: 'waiting', week };
    let claimed: boolean;
    let text: string;
    try {
      const v = await o.api.digest({ week, claimPost: true });
      claimed = v.claimed === true;
      text = t.weeklyDigest(v);
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'internal') {
        handled = week;
        o.logger.info(`weekly digest ${week} refused (${e.code}${e.rule ? `: ${e.rule}` : ''})`);
        return { kind: 'refused', week, code: e.code };
      }
      o.logger.warn(`weekly digest ${week} failed (${errorName(e)})`);
      return { kind: 'unavailable', week };
    }
    handled = week;
    if (!claimed) {
      o.logger.info(`weekly digest ${week} already posted`);
      return { kind: 'not-claimed', week };
    }
    pending = { week, text };
    return postPending();
  }

  async function tick(): Promise<WeeklyOutcome> {
    if (busy) return { kind: 'waiting', week: lastEndedWeek(now()) };
    busy = true;
    try {
      return await check();
    } finally {
      busy = false;
    }
  }

  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick()
        .catch((e) => o.logger.error(`weekly digest check failed (${errorName(e)})`))
        .finally(schedule);
    }, intervalMs);
  }

  return {
    tick,
    start() {
      stopped = false;
      if (timer === null) schedule();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
