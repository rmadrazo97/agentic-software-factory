// v0.7 (plan-v0.7 §1, §5, 3.2 to 3.4): the spend fields of `status`, the `config` budget block, the
// digest's month and the three month notices (day, 80%, 100%), as fixed templates. Fixed fields
// only: route and mode codes, dollars, counts, a date, kinds. Never a key or a fragment of one,
// never a secret's name, never a model ID or price row (those stay on the CLI). A cap raise is a
// change to the model map by pull request, never a door action: the 100% notice names the line.
// Decision 59: budgets are record-only. Calls, tokens and dollars are recorded (dollars only where
// a price row is given); a cap passed and the month at 80% or 100% are reported here, never a stop
// or a hold. The provider's spend limit is the hard stop.
import {
  BUDGET_NOTICE_KINDS,
  BUDGET_QUEUE_DAYS,
  type BudgetNoticeKind,
  type ConfigView,
  type DigestView,
  isKeyRoute,
  type MeterMode,
  type ModelRouteName,
  PROVIDER_CHECK_MAX_DAYS,
  toMicros,
} from '@asf/api';

/** The one line a person changes to move the month's figure (3.3: "the notice names the line to change"). */
export const MONTHLY_CAP_LINE = '`monthlyBudgetUsd` in `.factory/models.yaml`';

export type Budget = NonNullable<ConfigView['budget']>;
export type MonthLevel = 'under' | 'p80' | 'p100';

function usd(n: number): string {
  return `$${n.toFixed(2)}`;
}

function join(parts: string[]): string {
  return parts.filter((p) => p !== '').join(' · ');
}

/** The v0.7 fields of a `status` row; each absent from an older service. */
export interface SpendFields {
  modelRoute?: ModelRouteName | null | undefined;
  meterMode?: MeterMode | null | undefined;
  spendUsd?: number | null | undefined;
  reportedUsd?: number | null | undefined;
  budgetUsd?: number | null | undefined;
  calls?: number | null | undefined;
  callCap?: number | null | undefined;
}

function callsText(f: SpendFields): string {
  const calls = f.calls ?? 0;
  if (f.callCap !== null && f.callCap !== undefined) return `${calls} of ${f.callCap} calls`;
  return `${calls} call${calls === 1 ? '' : 's'}`;
}

/** Decision 59: the fixed note beside a cap that was passed. */
export const OVER_CAP = 'over the cap: recorded, not enforced';

/** True when the run passed its cap: the call cap in count mode, the dollar cap in usage mode. */
export function overCap(f: SpendFields): boolean {
  if (f.meterMode === 'count') return f.callCap != null && (f.calls ?? 0) > f.callCap;
  if (f.meterMode === 'usage') return f.budgetUsd != null && toMicros(f.spendUsd ?? 0) > toMicros(f.budgetUsd);
  return false;
}

/**
 * `route anthropic-api · usage mode · $1.84 of $6.00 · 12 calls` (plan §1). Count mode: the call cap
 * (the stop there) and the harness-reported dollars as evidence. `seat`: `route seat, uncounted`.
 * '' when no field is set (an older service, an item with no run).
 */
export function spendText(f: SpendFields): string {
  const route = f.modelRoute;
  if (route === null || route === undefined) return '';
  if (!isKeyRoute(route)) return `route ${route}, uncounted`;
  if (f.meterMode === null || f.meterMode === undefined) return `route ${route} · not metered yet`;
  if (f.meterMode === 'count') {
    return join([
      `route ${route}`,
      'count mode',
      callsText(f),
      f.reportedUsd === null || f.reportedUsd === undefined ? '' : `reported ${usd(f.reportedUsd)} (not counted)`,
      overCap(f) ? OVER_CAP : '',
    ]);
  }
  const spent = usd(f.spendUsd ?? 0);
  return join([
    `route ${route}`,
    'usage mode',
    f.budgetUsd === null || f.budgetUsd === undefined ? spent : `${spent} of ${usd(f.budgetUsd)}`,
    callsText(f),
    overCap(f) ? OVER_CAP : '',
  ]);
}

/** The open-items short form: `$1.84 of $6.00` (usage) or `3 of 40 calls` (count); '' otherwise. */
export function spendShort(f: SpendFields): string {
  if (!f.modelRoute || !isKeyRoute(f.modelRoute) || !f.meterMode) return '';
  const over = overCap(f) ? ', over' : '';
  if (f.meterMode === 'count') return `${callsText(f)}${over}`;
  const spent = usd(f.spendUsd ?? 0);
  return `${f.budgetUsd === null || f.budgetUsd === undefined ? spent : `${spent} of ${usd(f.budgetUsd)}`}${over}`;
}

/** The level, by the service's thresholds in exact micro-dollars (3.3). A label only (decision 59: nothing is held). */
export function monthLevel(spent: number, cap: number | null): MonthLevel {
  if (cap === null) return 'under';
  const s = toMicros(spent);
  const c = toMicros(cap);
  if (s >= c) return 'p100';
  return s * 5n >= c * 4n ? 'p80' : 'under';
}

/** `month $212.00 of $300.00`; count mode: "(reported, not counted)" (3.3). */
export function monthText(b: Pick<Budget, 'monthSpentUsd' | 'monthlyBudgetUsd' | 'monthCounted'>): string {
  const of = b.monthlyBudgetUsd === null ? ' (no monthly figure set)' : ` of ${usd(b.monthlyBudgetUsd)}`;
  return `month ${usd(b.monthSpentUsd)}${of}${b.monthCounted ? '' : ' (reported, not counted)'}`;
}

/** Whole UTC days since the check, over `PROVIDER_CHECK_MAX_DAYS` (3.4: a "Needs you" line). */
function staleCheck(checkedOn: string, now: Date): boolean {
  const days = Math.floor((now.getTime() - Date.parse(`${checkedOn}T00:00:00.000Z`)) / 86_400_000);
  return days > PROVIDER_CHECK_MAX_DAYS;
}

/**
 * The `config` budget block as fixed fields: route, mode, the month, the provider limit and tier
 * with the check date, and the price rows as a count (their model IDs stay on the CLI). '' from a
 * service before v0.7.
 */
export function budgetConfig(b: ConfigView['budget'], now: Date): string {
  if (b === undefined) return '';
  if (b === null) return 'Model route seat, uncounted.';
  const level = monthLevel(b.monthSpentUsd, b.monthlyBudgetUsd);
  let checked = 'provider limit never checked';
  if (b.checkedOn !== null) {
    checked = join([
      `provider limit ${b.providerLimitUsd === null ? 'not recorded' : usd(b.providerLimitUsd)}`,
      `tier ${b.tierUsd === null ? 'not recorded' : usd(b.tierUsd)}`,
      `checked ${b.checkedOn}${staleCheck(b.checkedOn, now) ? ` (older than ${PROVIDER_CHECK_MAX_DAYS} days)` : ''}`,
    ]);
  }
  return join([
    `Model route ${b.route}, ${b.meterMode} mode`,
    monthText(b),
    level === 'p100' ? 'at 100%' : level === 'p80' ? 'at 80%' : '',
    checked,
    `${b.prices.length} price row${b.prices.length === 1 ? '' : 's'}`,
    'record-only: caps warn, never stop',
  ]);
}

/** The digest's month line: the month, the budget queue, the runs it cancelled, the notices sent. */
export function budgetDigest(b: NonNullable<DigestView['budget']>): string {
  return join([
    `Model budget: ${monthText(b)}`,
    `budget queue ${b.queued}`,
    `cancelled after ${BUDGET_QUEUE_DAYS} days ${b.expired}`,
    `notices ${b.notices.length ? b.notices.join(', ') : 'none'}`,
  ]);
}

/** One notice (3.3), fixed text over the month's numbers. */
export function budgetNotice(
  kind: BudgetNoticeKind,
  b: Pick<Budget, 'monthSpentUsd' | 'monthlyBudgetUsd' | 'monthCounted'>,
): string {
  const month = monthText(b);
  switch (kind) {
    case 'day':
      return `Model budget: today's spend passed its daily share of the month (${month}).`;
    case 'p80':
      return `Model budget at 80% (${month}). Recorded only: work goes on. The provider's spend limit is the hard stop.`;
    case 'p100':
      return `Model budget at 100% (${month}). Recorded only: work goes on; the provider's spend limit is the hard stop. The figure is ${MONTHLY_CAP_LINE}, changed by pull request.`;
  }
}

/** The month left 100% (a merged higher figure, or a new month). Decision 59: nothing was held for it. */
export function budgetResumed(b: Pick<Budget, 'monthSpentUsd' | 'monthlyBudgetUsd' | 'monthCounted'>): string {
  return `Model budget under the monthly figure again (${monthText(b)}).`;
}

// ---- the notices, diffed by the notifier ----

/** A notice the service sent (`budget_notices`): `period` `YYYY-MM-01`, or the day for `day`. */
export interface SentNotice {
  period: string;
  kind: BudgetNoticeKind;
}

/** What the notifier keeps of one `config` answer's budget block. */
export interface BudgetSnapshot {
  /** The UTC month, `YYYY-MM`. */
  month: string;
  level: MonthLevel;
  budget: Pick<Budget, 'monthSpentUsd' | 'monthlyBudgetUsd' | 'monthCounted'>;
  /** The notices the service lists as sent (request V7-8); null when the answer has no list. */
  sent: SentNotice[] | null;
}

const PERIOD_RE = /^\d{4}-\d{2}-\d{2}$/;

function isSentNotice(v: unknown): v is SentNotice {
  if (typeof v !== 'object' || v === null) return false;
  const n = v as { period?: unknown; kind?: unknown };
  return (
    typeof n.period === 'string' &&
    PERIOD_RE.test(n.period) &&
    (BUDGET_NOTICE_KINDS as readonly unknown[]).includes(n.kind)
  );
}

/**
 * Request V7-8 asks for `ConfigView.budget.notices` (the notices the service sent this UTC month),
 * so every door posts exactly what the service sent, the day notice included. Until it is in the
 * contract the answer carries no such field and this is null: the 80% and 100% notices are then
 * read from the level change, as the notifier reads every other change.
 */
export function sentNoticesOf(b: Budget): SentNotice[] | null {
  const list = (b as { notices?: unknown }).notices;
  return Array.isArray(list) ? list.filter(isSentNotice) : null;
}

export function budgetSnapshot(b: Budget, now: Date): BudgetSnapshot {
  return {
    month: now.toISOString().slice(0, 7),
    level: monthLevel(b.monthSpentUsd, b.monthlyBudgetUsd),
    budget: { monthSpentUsd: b.monthSpentUsd, monthlyBudgetUsd: b.monthlyBudgetUsd, monthCounted: b.monthCounted },
    sent: sentNoticesOf(b),
  };
}

const RANK: Readonly<Record<MonthLevel, number>> = { under: 0, p80: 1, p100: 2 };

/**
 * The posts between two answers. With the service's list: each notice not in the last list. Without
 * it: 80% and 100% when the level rose within the same month. Either way: the resume line when the
 * month left 100% (a merged higher cap, or a new month). The first answer is the baseline.
 */
export function budgetPosts(prev: BudgetSnapshot | null, next: BudgetSnapshot | null): string[] {
  if (prev === null || next === null) return [];
  const posts: string[] = [];
  if (next.sent !== null) {
    // A first list (the service was upgraded) is a baseline too.
    const seen = new Set((prev.sent ?? next.sent).map((n) => `${n.period}|${n.kind}`));
    for (const n of next.sent) if (!seen.has(`${n.period}|${n.kind}`)) posts.push(budgetNotice(n.kind, next.budget));
  } else if (prev.month === next.month) {
    if (RANK[prev.level] < RANK.p80 && RANK[next.level] >= RANK.p80) posts.push(budgetNotice('p80', next.budget));
    if (RANK[prev.level] < RANK.p100 && next.level === 'p100') posts.push(budgetNotice('p100', next.budget));
  }
  if (prev.level === 'p100' && next.level !== 'p100') posts.push(budgetResumed(next.budget));
  return posts;
}
