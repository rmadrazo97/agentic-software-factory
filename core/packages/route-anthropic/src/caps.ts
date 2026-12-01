// Dollar caps per run and per month, as pure functions (plan 3.2 to 3.4; cost invariant 2; inv-59,
// inv-60, inv-68). The service's `budget/**` (V7-5) calls these with sums it read from `model_calls`
// and `runs`; nothing here reads a clock, a store or anything a sandbox sends. Spend is integer
// micro-dollars (see price.ts), budgets are the dollar numbers of the model map.
import type { Refusal } from '@asf/seams';
import { toMicros } from './price.js';
import {
  MAX_OPEN_CALLS,
  type MeterMode,
  type ModelAccount,
  type ModelRefusal,
  type StartClass,
} from './proposed-contract.js';

// ---- per run: admit (at call start) ----

/** Count mode's cap: two calls per `maxTurns` (cost, ours). Triage: 2 × `triageTurns`. */
export function callCap(maxTurns: number): number {
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new Error('maxTurns must be a positive integer');
  return 2 * maxTurns;
}

export interface AdmitFacts {
  mode: MeterMode;
  /** The run's stored sum (`runs.spend_usd`, or the triage step's calls), micro-dollars. */
  spentMicros: bigint;
  /** `limits.maxBudgetUsd` (usage mode). */
  maxBudgetUsd: number;
  /** Calls admitted so far for the run (open ones included). */
  calls: number;
  /** `callCap(maxTurns)` (count mode). */
  callCap: number;
  /** Calls admitted and not yet recorded. */
  openCalls: number;
}

/**
 * The meter's answer at call start (plan 3.2 step 1). Refuses at the cap: usage mode when the stored
 * sum reaches `maxBudgetUsd`, count mode when the calls reach the call cap; and a fifth open call
 * (`open-calls`, answered 429: the harness may wait). Overshoot past the dollar cap is therefore at
 * most the calls already open: four. It never looks at the month (a running step finishes inside its
 * own limits).
 */
export function admit(
  f: AdmitFacts,
): { ok: true } | { ok: false; reason: Extract<ModelRefusal, 'run-cap' | 'call-cap' | 'open-calls'> } {
  if (f.mode === 'usage') {
    if (f.spentMicros >= toMicros(f.maxBudgetUsd)) return { ok: false, reason: 'run-cap' };
  } else if (f.calls >= f.callCap) {
    return { ok: false, reason: 'call-cap' };
  }
  if (f.openCalls >= MAX_OPEN_CALLS) return { ok: false, reason: 'open-calls' };
  return { ok: true };
}

/** A cap refusal ends the step from outside, by the kill path (plan 3.2); `open-calls` does not. */
export function endsStep(reason: ModelRefusal): boolean {
  return reason === 'run-cap' || reason === 'call-cap' || reason === 'drift';
}

// ---- per month ----

export type MonthLevel = 'under' | 'p80' | 'p100';

/** Where the month stands: from 80% the reserved fifth, at 100% the stop. Exact, in integers. */
export function monthLevel(spentMicros: bigint, monthlyBudgetUsd: number): MonthLevel {
  const budget = toMicros(monthlyBudgetUsd);
  if (spentMicros >= budget) return 'p100';
  if (spentMicros * 5n >= budget * 4n) return 'p80';
  return 'under';
}

export type StartWhat = { kind: 'run'; startClass: StartClass } | { kind: 'step' };

/**
 * `Budget.mayStart` (plan §5, 3.3; inv-60, inv-61), checked at every run start and every step start.
 *   - A run whose tier's model has no price row never starts (`unpriced`).
 *   - At 100% no run and no step starts.
 *   - From 80% only runs of class `person-accepted` or `alert` start; steps of a running run go on.
 * The class comes from the service (`startClassOf`), never from the run.
 */
export function mayStart(
  what: StartWhat,
  month: { spentMicros: bigint; monthlyBudgetUsd: number },
  tierPriced: boolean,
): { ok: true } | { ok: false; reason: 'budget' | 'unpriced' } {
  if (!tierPriced) return { ok: false, reason: 'unpriced' };
  const level = monthLevel(month.spentMicros, month.monthlyBudgetUsd);
  if (level === 'p100') return { ok: false, reason: 'budget' };
  if (level === 'p80' && what.kind === 'run' && what.startClass === 'background')
    return { ok: false, reason: 'budget' };
  return { ok: true };
}

/** Service facts a start class is derived from (plan 3.3; call 5). Nothing here comes from a run. */
export type StartFacts =
  | { kind: 'run'; trigger: string; acceptedByLevelHolder: boolean }
  | { kind: 'triage'; trigger: string; raisedBy: 'level-holder' | 'person' | 'agent' };

/**
 * `person-accepted`: a level-holder accepted the brief, or the triage of a level-holder's own request.
 * `alert`: the alert trigger. `background`: everything else (evidence re-runs, update, CI-failure and
 * scheduled triggers, replay, the triage of an agent-raised item).
 */
export function startClassOf(f: StartFacts): StartClass {
  if (f.trigger === 'alert') return 'alert';
  if (f.kind === 'run') return f.acceptedByLevelHolder ? 'person-accepted' : 'background';
  return f.raisedBy === 'level-holder' ? 'person-accepted' : 'background';
}

// ---- notices ----

export type NoticeKind = 'day' | 'p80' | 'p100';
export interface Notice {
  /** `YYYY-MM-01` for the month's notices; the day itself (`YYYY-MM-DD`) for `day`. */
  period: string;
  kind: NoticeKind;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The UTC month's first day, `YYYY-MM-01`. */
export function monthPeriod(at: Date): string {
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-01`;
}

/** The UTC day, `YYYY-MM-DD`. */
export function dayPeriod(at: Date): string {
  return `${monthPeriod(at).slice(0, 8)}${pad(at.getUTCDate())}`;
}

/** Start (inclusive) and end (exclusive) of the UTC month holding `at`: the bounds of the month's sum. */
export function monthBounds(at: Date): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)),
    to: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)),
  };
}

export interface NoticeFacts {
  at: Date;
  monthSpentMicros: bigint;
  daySpentMicros: bigint;
  monthlyBudgetUsd: number;
  /** Day notice threshold, percent of the month (cost: 10 for Solo and Startup, 5 for SMB). */
  dayNoticePct: number;
  /** Notices already stored (`budget_notices`); each (period, kind) is sent once. */
  sent: readonly Notice[];
}

/**
 * The notices now due (plan 3.3): `day` once per day when that day's spend is over `dayNoticePct`
 * of the month; `p80` and `p100` once per month. Under concurrency the store's primary key on
 * (period, kind) keeps it to one; this function only says what is due.
 */
export function noticesDue(f: NoticeFacts): Notice[] {
  const due: Notice[] = [];
  const budget = toMicros(f.monthlyBudgetUsd);
  const month = monthPeriod(f.at);
  const level = monthLevel(f.monthSpentMicros, f.monthlyBudgetUsd);
  if (level === 'p80' || level === 'p100') due.push({ period: month, kind: 'p80' });
  if (level === 'p100') due.push({ period: month, kind: 'p100' });
  const pctMicros = BigInt(Math.round(f.dayNoticePct * 1000));
  if (f.daySpentMicros * 100_000n > budget * pctMicros) due.push({ period: dayPeriod(f.at), kind: 'day' });
  return due.filter((n) => !f.sent.some((s) => s.period === n.period && s.kind === n.kind));
}

// ---- the budget queue ----

/** Budget-queued runs are cancelled into the digest after 14 days (cost, ours). */
export const BUDGET_QUEUE_DAYS = 14;

export function budgetQueueExpired(queuedAt: Date, now: Date): boolean {
  return now.getTime() - queuedAt.getTime() >= BUDGET_QUEUE_DAYS * 24 * 60 * 60 * 1000;
}

export interface QueuedRun {
  id: string;
  startClass: StartClass;
  /** When a level-holder accepted the brief; null for runs nobody accepted. */
  acceptedAt: Date | null;
  queuedAt: Date;
}

/**
 * Resume order (plan 3.3): person-accepted runs first, by accept time; then alerts, then the rest, each
 * by queue time; ties by ID so the order is total. Whether each may start is still `mayStart`'s answer.
 */
export function resumeOrder(runs: readonly QueuedRun[]): QueuedRun[] {
  const rank: Record<StartClass, number> = { 'person-accepted': 0, alert: 1, background: 2 };
  const key = (r: QueuedRun) => (r.startClass === 'person-accepted' && r.acceptedAt ? r.acceptedAt : r.queuedAt);
  return [...runs].sort(
    (a, b) =>
      rank[a.startClass] - rank[b.startClass] ||
      key(a).getTime() - key(b).getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// ---- the provider limit and tier (plan 3.4; inv-68) ----

/** A provider check older than this is a "Needs you" line (ours). */
export const PROVIDER_CHECK_MAX_DAYS = 35;

export interface PreflightFacts {
  mode: MeterMode;
  monthlyBudgetUsd: number;
  account: ModelAccount;
  now: Date;
}

/**
 * `budget.preflight` on a key route, at service start and at each run start. Refusals stop starts;
 * `needsYou` lines do not.
 *   - `monthlyBudgetUsd ≤ tierUsd`, else `budget-over-tier`.
 *   - count mode: `spendLimitUsd ≤ monthlyBudgetUsd` (the provider limit is the hard stop, so it sits
 *     at the cap); usage mode: `spendLimitUsd ≥ monthlyBudgetUsd` (the backstop above it); else
 *     `provider-limit-mismatch`.
 *   - `dedicated` false: `provider-key-shared` (a shared key undercounts).
 */
export function preflight(f: PreflightFacts): { refusals: Refusal[]; needsYou: string[] } {
  const refusals: Refusal[] = [];
  const needsYou: string[] = [];
  const a = f.account;
  const month = toMicros(f.monthlyBudgetUsd);
  if (month > toMicros(a.tierUsd)) {
    refusals.push({ rule: 'budget-over-tier', message: 'monthlyBudgetUsd is above the provider tier.' });
  }
  const limit = toMicros(a.spendLimitUsd);
  if (f.mode === 'count' ? limit > month : limit < month) {
    refusals.push({
      rule: 'provider-limit-mismatch',
      message:
        f.mode === 'count'
          ? 'Count mode: the provider spend limit must be at or below monthlyBudgetUsd.'
          : 'Usage mode: the provider spend limit must be at or above monthlyBudgetUsd.',
    });
  }
  if (!a.dedicated) {
    refusals.push({
      rule: 'provider-key-shared',
      message: 'The model key and workspace must be dedicated to the factory.',
    });
  }
  const checked = /^\d{4}-\d{2}-\d{2}$/.test(a.checkedOn) ? Date.parse(`${a.checkedOn}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(checked)) {
    refusals.push({ rule: 'provider-check-date', message: 'modelAccount.checkedOn is not a YYYY-MM-DD date.' });
  } else if (f.now.getTime() - checked > PROVIDER_CHECK_MAX_DAYS * 24 * 60 * 60 * 1000) {
    needsYou.push(`The provider limit and tier were last checked on ${a.checkedOn}: check them again.`);
  }
  return { refusals, needsYou };
}
