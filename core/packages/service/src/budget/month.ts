// Where the month stands and whether a start may go (plan-v0.7 3.3; cost invariant 2; inv-60,
// inv-61), the UTC month and day, and the budget queue's order and expiry. Pure: the budget (V7-5)
// passes sums read from `model_calls`. Moved from route-anthropic `caps.ts` by V7-0.
import { BUDGET_QUEUE_DAYS, type StartClass, toMicros } from '@asf/api';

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
  // v0.8 agentic defence: `security` first (VS-3 owns the store's claim order and old `alert` rows).
  const rank: Record<StartClass, number> = { security: 0, 'person-accepted': 1, alert: 2, background: 3 };
  const key = (r: QueuedRun) => (r.startClass === 'person-accepted' && r.acceptedAt ? r.acceptedAt : r.queuedAt);
  return [...runs].sort(
    (a, b) =>
      rank[a.startClass] - rank[b.startClass] ||
      key(a).getTime() - key(b).getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
