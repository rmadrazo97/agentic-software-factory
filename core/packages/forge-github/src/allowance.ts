// The App's hourly allowance (GitHub's primary rate limit: 5,000 requests an hour per installation,
// shared by the forge and the tracker door). Every REST call of both passes through one
// `GitHubAllowance`, which does two things:
//   - it counts them: an answer costs allowance, a 304 does not. Once an hour one log line says how
//     many of each, and which endpoints cost most;
//   - once GitHub says the allowance is used up, nothing more is asked until the time GitHub names
//     (a minute when it names none): each call fails as `rate-limited` at once. One log line when that
//     starts, one when it ends.
// Nothing is answered from here: a call made while limited always fails (callers fail closed).
// The log holds numbers and endpoint names from a fixed word list, never an owner, repo or branch.
import { isHttpFailure, isRateLimited } from './errors.js';

export const ALLOWANCE_WINDOW_MS = 60 * 60_000;
/** Longest pause taken from one answer: GitHub's window, and some room for the two clocks. */
const PAUSE_MAX_MS = 65 * 60_000;
/** Pause after a refusal that names no time still ahead (GitHub asks for a minute at least). */
const PAUSE_UNNAMED_MS = 60_000;
/** A limit this short (s) is waited out once by the client, and is no pause when a role read meets it. */
export const SHORT_LIMIT_S = 60;
/** Endpoints named in the hourly line, at most (the service's log cuts a string at 200 characters). */
const TOP_ENDPOINTS = 5;

/** The fixed words of the REST paths the adapters ask for; any other path segment is left out. */
const PATH_WORDS: ReadonlySet<string> = new Set(
  (
    'access_tokens activity alerts annotations app branches check-runs collaborators comments commits compare ' +
    'events files git installation installations issues labels members merge orgs permission protection pulls ref ' +
    'refs repos reviews rules rulesets statuses teams user'
  ).split(' '),
);

type Headers = Record<string, string | number | undefined>;
interface RequestOptions {
  method: string;
  url: string;
}
interface Answer {
  status: number;
  headers: object;
}
/** An Octokit `request` wrap hook. */
export type RequestHook = <O extends RequestOptions, R extends Answer>(
  request: (options: O) => R | Promise<R>,
  options: O,
) => Promise<R>;

export type AllowanceLog = (event: string, fields: Record<string, string | number | boolean | null>) => void;

interface Account {
  /** Nothing is asked before this time (ms). */
  pausedUntil: number;
  /** No role read is asked for before this time (ms): one met a short limit. Other calls are. */
  rolesPausedUntil: number;
  limited: boolean;
  countedFrom: number;
  paid: number;
  free: number;
  remaining: number | null;
  paidBy: Map<string, number>;
}

/** A role read is the one kind of call sent with no retries through this hook (`forge.ts` `roleRead`). */
function isRoleRead(o: RequestOptions): boolean {
  return (o as { request?: { retries?: unknown } }).request?.retries === 0;
}

/** `GET repos/issues/events` for `/repos/acme/app/issues/7/events?per_page=100`. */
export function endpointName(o: RequestOptions): string {
  const path = (o.url.split('?')[0] as string).replace(/\/repos\/[^/]+\/[^/]+/u, '/repos');
  const words = path.split('/').filter((s) => PATH_WORDS.has(s));
  return `${o.method} ${words.join('/') || 'other'}`;
}

function numberOf(v: unknown): number | null {
  const n = v === undefined || v === '' ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

export class GitHubAllowance {
  private readonly accounts = new Map<string, Account>();

  constructor(
    private readonly log: AllowanceLog = () => undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The hook for calls made with `owner`'s installation (GitHub counts each installation apart), or
   * as the App itself (null: its own count).
   */
  hook(owner: string | null): RequestHook {
    const key = owner === null ? '' : owner.toLowerCase();
    const as = owner === null ? 'app' : 'installation';
    return async (request, options) => {
      const a = this.account(key);
      if (this.now() < (isRoleRead(options) ? Math.max(a.pausedUntil, a.rolesPausedUntil) : a.pausedUntil)) {
        // Shaped as GitHub's own 429, so both adapters map it to `rate-limited`.
        throw Object.assign(new Error('GitHub: the allowance is used up'), { status: 429 });
      }
      try {
        const res = await request(options);
        this.answered(a, as, options, res.status, res.headers as Headers, false);
        return res;
      } catch (e) {
        if (isHttpFailure(e) && e.response) {
          this.answered(a, as, options, e.status, e.response.headers ?? {}, isRateLimited(e));
        }
        throw e;
      }
    };
  }

  private account(key: string): Account {
    let a = this.accounts.get(key);
    if (!a) {
      a = {
        pausedUntil: 0,
        rolesPausedUntil: 0,
        limited: false,
        countedFrom: this.now(),
        paid: 0,
        free: 0,
        remaining: null,
        paidBy: new Map(),
      };
      this.accounts.set(key, a);
    }
    return a;
  }

  private answered(a: Account, as: string, o: RequestOptions, status: number, h: Headers, refused: boolean): void {
    const now = this.now();
    this.count(a, as, o, status, now);
    const remaining = numberOf(h['x-ratelimit-remaining']);
    // Search and GraphQL have small limits of their own: one used up says nothing about this one.
    if (remaining === 0 && (h['x-ratelimit-resource'] ?? 'core') !== 'core') return;
    a.remaining = remaining ?? a.remaining;
    const retryAfter = numberOf(h['retry-after']);
    const reset = numberOf(h['x-ratelimit-reset']);
    let until: number | null = null;
    if (refused && retryAfter !== null) until = now + retryAfter * 1000;
    // The last answer before the limit names it too: the next call would be refused.
    else if (remaining === 0 && reset !== null) until = reset * 1000;
    // No time named, or one already past here (this clock is ahead of GitHub's).
    const past = until !== null && until <= now;
    if (refused && (until === null || past)) until = now + PAUSE_UNNAMED_MS;
    // The client waits a short limit out before any other call's refusal gets here. A role read is not
    // held back, so its refusal does at once: it stops the role reads that follow, never other calls.
    // A time already past stops nothing: the next role read may well be answered.
    const short = until !== null && until - now <= SHORT_LIMIT_S * 1000;
    if (refused && short && isRoleRead(o)) {
      if (!past) a.rolesPausedUntil = Math.max(a.rolesPausedUntil, until as number);
      return;
    }
    if (until !== null && until > now) {
      a.pausedUntil = Math.max(a.pausedUntil, Math.min(until, now + PAUSE_MAX_MS));
      if (!a.limited) this.log('forge.limit_reached', { as, until: new Date(a.pausedUntil).toISOString() });
      a.limited = true;
    } else if (a.limited && !refused && now >= a.pausedUntil) {
      a.limited = false;
      this.log('forge.limit_ended', { as });
    }
  }

  /** The hourly line goes out with the first answer after the hour (no timer). */
  private count(a: Account, as: string, o: RequestOptions, status: number, now: number): void {
    if (now - a.countedFrom >= ALLOWANCE_WINDOW_MS) {
      const top = [...a.paidBy].sort(([, x], [, y]) => y - x).slice(0, TOP_ENDPOINTS);
      this.log('forge.allowance_hour', {
        as,
        minutes: Math.round((now - a.countedFrom) / 60_000),
        paid: a.paid,
        free: a.free,
        remaining: a.remaining,
        most: top.map(([name, n]) => `${name}: ${n}`).join(', '),
      });
      Object.assign(a, { countedFrom: now, paid: 0, free: 0, paidBy: new Map() });
    }
    if (status === 304) {
      a.free += 1;
      return;
    }
    a.paid += 1;
    const name = endpointName(o);
    a.paidBy.set(name, (a.paidBy.get(name) ?? 0) + 1);
  }
}
