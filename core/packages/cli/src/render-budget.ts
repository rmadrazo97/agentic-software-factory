// v0.7 (plan-v0.7 §1, §5 `actions.ts`, 3.2 to 3.4): the spend fields of `status`, the `config`
// budget block and the digest's month, as the CLI prints them. Codes, dollars and counts only:
// never a key, a fragment of one, or a secret's name. A cap raise is a change to the model map by
// pull request (plan §11), never a door action: the 100% line names the line to change.
// Decision 59: budgets are record-only. The service records calls, tokens and dollars (dollars only
// where a price row is given); a run past its cap and a month past 80% or 100% are reported here,
// never stopped or held. The provider's spend limit is the hard stop.
import {
  type ActionOutput,
  BUDGET_QUEUE_DAYS,
  type ConfigView,
  isKeyRoute,
  terminalLine as line,
  type MeterMode,
  type ModelRouteName,
  PROVIDER_CHECK_MAX_DAYS,
  type RunReason,
  toMicros,
} from '@asf/api';

/** The one line a person changes to move the month's figure (plan 3.3: "the notice names the line"). */
export const MONTHLY_CAP_LINE = 'monthlyBudgetUsd in .factory/models.yaml';

/** `$1.84`: dollars with cents (stored sums are exact micro-dollars; cents are enough to read). */
export function usd(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** A price as written in the model map: at least two decimals, at most six, no trailing zeros. */
export function priceUsd(n: number): string {
  return `$${n.toFixed(6).replace(/(\.\d\d\d*?)0+$/, '$1')}`;
}

/** The v0.7 fields of a `status` row or run; each absent from an older service. */
export interface SpendFields {
  modelRoute?: ModelRouteName | null | undefined;
  meterMode?: MeterMode | null | undefined;
  spendUsd?: number | null | undefined;
  reportedUsd?: number | null | undefined;
  budgetUsd?: number | null | undefined;
  calls?: number | null | undefined;
  callCap?: number | null | undefined;
}

function callsOf(f: SpendFields): string {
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
 * The run's spend line, as plan-v0.7 §1 shows it: `route anthropic-api · usage mode · $1.84 of
 * $6.00 · 12 calls`. Count mode puts the call cap first and the harness-reported dollars as
 * evidence, never as spend. A run past its cap gets `OVER_CAP` (decision 59: reported, never a
 * stop). `seat` is `route seat, uncounted` (until V7-11). '' when no field is set (an older
 * service, or an item with no run).
 */
export function renderSpend(f: SpendFields): string {
  const route = f.modelRoute;
  if (route === null || route === undefined) return '';
  if (!isKeyRoute(route)) return `route ${route}, uncounted`;
  const mode = f.meterMode;
  if (mode === null || mode === undefined) return `route ${route} · not metered yet`;
  if (mode === 'count') {
    return [
      `route ${route}`,
      'count mode',
      callsOf(f),
      f.reportedUsd === null || f.reportedUsd === undefined
        ? ''
        : `reported ${usd(f.reportedUsd)} (evidence, not counted)`,
      overCap(f) ? OVER_CAP : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const spent = usd(f.spendUsd ?? 0);
  return [
    `route ${route}`,
    'usage mode',
    f.budgetUsd === null || f.budgetUsd === undefined ? `${spent} (no run cap)` : `${spent} of ${usd(f.budgetUsd)}`,
    callsOf(f),
    overCap(f) ? OVER_CAP : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** An open-items marker: `[$1.84/$6.00]` in usage mode, `[3/40 calls]` in count mode; '' otherwise. */
export function spendMarker(f: SpendFields): string {
  if (!f.modelRoute || !isKeyRoute(f.modelRoute) || !f.meterMode) return '';
  const over = overCap(f) ? ', over' : '';
  if (f.meterMode === 'count') return ` [${callsOf(f)}${over}]`;
  const cap = f.budgetUsd === null || f.budgetUsd === undefined ? '' : `/${usd(f.budgetUsd)}`;
  return ` [${usd(f.spendUsd ?? 0)}${cap}${over}]`;
}

type Budget = NonNullable<ConfigView['budget']>;

export type MonthLevel = 'under' | 'p80' | 'p100';

/**
 * The month's level for display, by the service's thresholds in exact micro-dollars (plan 3.3):
 * below 80%, from 80%, from 100%. A label only (decision 59: the month holds nothing).
 */
export function monthLevel(spent: number, cap: number | null): MonthLevel {
  if (cap === null) return 'under';
  const s = toMicros(spent);
  const c = toMicros(cap);
  if (s >= c) return 'p100';
  return s * 5n >= c * 4n ? 'p80' : 'under';
}

/** `month $212.00 of $300.00`; count mode labels the figure "reported, not counted" (3.3). */
export function renderMonth(b: Pick<Budget, 'monthSpentUsd' | 'monthlyBudgetUsd' | 'monthCounted'>): string {
  const of = b.monthlyBudgetUsd === null ? ' (no monthly figure set)' : ` of ${usd(b.monthlyBudgetUsd)}`;
  return `month ${usd(b.monthSpentUsd)}${of}${b.monthCounted ? '' : ' (reported, not counted)'}`;
}

/**
 * What the month's level means (decision 59: record-only), fixed text; '' below 80%. Nothing is
 * held or stopped by it: the provider's spend limit is the hard stop.
 */
export function monthRule(level: MonthLevel): string {
  if (level === 'p80') return "80%: reported only; work goes on (the provider's spend limit is the hard stop)";
  if (level === 'p100') {
    return `100%: reported only; work goes on (the provider's spend limit is the hard stop); the figure is ${MONTHLY_CAP_LINE}`;
  }
  return '';
}

/** Decision 59: the `config` line that says what the budget does. */
export const RECORD_ONLY_LINE =
  "record-only: calls, tokens and dollars recorded per run and month (dollars where a price row is given); caps warn, never stop; the provider's spend limit is the hard stop";

function daysBetween(fromIsoDate: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(`${fromIsoDate}T00:00:00.000Z`)) / 86_400_000);
}

/** The provider limit and tier as read in the console (3.4), with the check's age. */
export function renderProvider(b: Budget, now: Date): string {
  const limit = b.providerLimitUsd === null ? 'not recorded' : usd(b.providerLimitUsd);
  const tier = b.tierUsd === null ? 'not recorded' : usd(b.tierUsd);
  let checked = 'never checked: record deploy.modelAccount';
  if (b.checkedOn !== null) {
    const stale = daysBetween(b.checkedOn, now) > PROVIDER_CHECK_MAX_DAYS;
    checked = `checked ${b.checkedOn}${stale ? `, older than ${PROVIDER_CHECK_MAX_DAYS} days: read the console again` : ''}`;
  }
  return `provider limit ${limit} (${checked}) · tier ${tier}`;
}

/** The `config` view's budget lines; [] from a service before v0.7 (absent). */
export function renderBudgetConfig(b: ConfigView['budget'], now: Date): string[] {
  if (b === undefined) return [];
  if (b === null) return ['model route    seat, uncounted (no run or month cap)'];
  const level = monthLevel(b.monthSpentUsd, b.monthlyBudgetUsd);
  const pct = b.monthlyBudgetUsd ? ` (${Math.floor((b.monthSpentUsd / b.monthlyBudgetUsd) * 100)}%)` : '';
  const out = [
    `model route    ${b.route}, ${b.meterMode} mode`,
    `month          ${renderMonth(b).slice('month '.length)}${pct}`,
  ];
  const rule = monthRule(level);
  if (rule) out.push(`               ${rule}`);
  out.push(`provider       ${renderProvider(b, now)}`);
  out.push(
    `prices         ${b.prices.length} row${b.prices.length === 1 ? '' : 's'} (per million tokens)${b.prices.length === 0 ? ': calls recorded without dollars' : ''}`,
  );
  for (const p of b.prices) {
    out.push(
      `  ${line(p.model)}  in ${priceUsd(p.input)} · out ${priceUsd(p.output)} · cache read ${priceUsd(p.cacheRead)} · cache write ${priceUsd(p.cacheWrite)} · largest call ${priceUsd(p.maxCallUsd)}`,
    );
  }
  out.push(`budget         ${RECORD_ONLY_LINE}`);
  return out;
}

type DigestBudget = NonNullable<ActionOutput<'digest'>['budget']>;

/** The digest's month line: the month, the budget queue, the runs it expired, the notices sent. */
export function renderBudgetDigest(b: DigestBudget): string {
  return [
    `Month: ${renderMonth(b).slice('month '.length)}`,
    `budget queue ${b.queued}`,
    `cancelled after ${BUDGET_QUEUE_DAYS} days ${b.expired}`,
    `notices ${b.notices.length ? b.notices.join(', ') : 'none'}`,
  ].join(' · ');
}

/**
 * v0.7: what the two new reasons mean (fixed text): a run cancelled from the budget queue, and a
 * run whose route the model map no longer selects.
 */
export const BUDGET_REASON_NOTES: Partial<Record<RunReason, string>> = {
  budget: `cancelled after waiting in the budget queue (the provider refused for its spend limit); raise the limit in the provider console, then factory retry <key>`,
  'route-changed': 'the model route changed before it started; nothing ran: factory retry <key>',
};
