// The day and month notices now due (plan-v0.7 3.3; inv-60), pure. The store's primary key on
// `budget_notices (period, kind)` keeps each to one under concurrency (`putNotice`). Moved from
// route-anthropic `caps.ts` by V7-0.
import { type BudgetNoticeKind, toMicros } from '@asf/api';
import { dayPeriod, monthLevel, monthPeriod } from './month.js';

export type NoticeKind = BudgetNoticeKind;
export interface Notice {
  /** `YYYY-MM-01` for the month's notices; the day itself (`YYYY-MM-DD`) for `day`. */
  period: string;
  kind: NoticeKind;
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
