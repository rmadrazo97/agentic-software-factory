// Week mode (plan-v0.8 3.4): the digest block for one week, per app, by delivery's rules.
// - Eight is the cap; 4 and 7 are absent under three reviewers, and always at Solo (six numbers).
// - Speed with stability: 1 and 2 are rendered with 3, and 5 beside 3; without 3 none of them shows.
// - Small counts: under 10 events in the week the window is the last four weeks; under 10 there
//   too, counts and totals only. Solo's window is always the rolling four weeks.
// - A "before" only for 3, 4 and 7, only from a baseline computed by the same rule.
// - 1, 2, 5, 6 and 8 read "early weeks" in the app's first weeks; never a baseline.
// - The miss line: 3 or 4 worse than its "before" for two windows, each with at least 10 events.

import type {
  AppFacts,
  AppHeartbeat,
  HeartbeatInput,
  HeartbeatNumber,
  HeartbeatRow,
  IsoWeek,
  MissLine,
  RowNote,
  SeriesRow,
  TeamSize,
} from './proposed-contract.js';
import { LABELS, type RawNumber, RULES, type RuleContext, UNITS } from './rules.js';
import { beforeFrom, MIN_REVIEWERS } from './series.js';
import { addWeeks, weekIndex, windowEnding } from './time.js';

/** Delivery "Small counts": the minimum events behind a shown value. */
export const MIN_EVENTS = 10;

/** The small-count fallback and Solo's rolling window, in weeks. */
export const WIDE_WINDOW_WEEKS = 4;

/** Week indexes 0 to 4 read "early weeks" *(ours: week 0 and the four after it; value never judges 1 to 4)*. */
export const EARLY_WEEKS_LAST_INDEX = 4;

/** Display order: speed beside stability (1, 2 with 3; 5 beside 3), then the rest. */
export const ROW_ORDER: readonly HeartbeatNumber[] = [1, 2, 3, 5, 4, 6, 7, 8];

const SPEED: readonly HeartbeatNumber[] = [1, 2, 5];
const EARLY: readonly HeartbeatNumber[] = [1, 2, 5, 6, 8];
const REVIEWER_BOUND: readonly HeartbeatNumber[] = [4, 7];

/** The lever each miss names *(ours: delivery names both levers; each number gets the one that moves it)*. */
export const MISS_LEVERS = { 3: 'mergeTiers.autoMerge', 4: 'maxOpenPRs' } as const;

export interface WeekOptions {
  week: IsoWeek;
  asOf: Date;
  size: TeamSize;
  /** The committed `baseline.csv`, parsed; absent or empty means no "before". */
  baseline?: readonly SeriesRow[];
}

function rawOver(
  n: HeartbeatNumber,
  input: HeartbeatInput,
  app: string,
  week: IsoWeek,
  weeks: number,
  asOf: Date,
): RawNumber {
  const ctx: RuleContext = { input, app, window: windowEnding(week, weeks), asOf, phase: 'install' };
  return RULES[n](ctx);
}

function rowFor(
  n: HeartbeatNumber,
  facts: AppFacts,
  input: HeartbeatInput,
  o: WeekOptions,
  early: boolean,
): HeartbeatRow | null {
  const base = {
    n,
    label: LABELS[n],
    unit: UNITS[n],
    before: null,
    notes: [] as RowNote[],
  };
  if (REVIEWER_BOUND.includes(n) && o.size === 'solo') return null;
  if ((n === 1 || n === 2) && !facts.releaseStep) {
    return { ...base, state: 'no-release-data', value: null, count: 0, totals: null, window: 'week' };
  }
  if (n === 8 && !facts.healthJob) {
    return { ...base, state: 'not-measured', value: null, count: 0, totals: null, window: 'week' };
  }

  let weeks = o.size === 'solo' ? WIDE_WINDOW_WEEKS : 1;
  let raw = rawOver(n, input, facts.app, o.week, weeks, o.asOf);
  if (raw.count < MIN_EVENTS && weeks === 1) {
    weeks = WIDE_WINDOW_WEEKS;
    raw = rawOver(n, input, facts.app, o.week, weeks, o.asOf);
  }
  if (REVIEWER_BOUND.includes(n) && (raw.reviewers ?? 0) < MIN_REVIEWERS) return null;

  const notes: RowNote[] = [];
  if (early && EARLY.includes(n)) notes.push('early weeks');
  if (n === 3) notes.push('reverts and hotfixes, plus reopened items');
  if (n === 5 && raw.pending > 0) notes.push('still inside 30 days');
  if (n === 6 && facts.harnessReportedCost) notes.push('harness-reported');
  if (n === 6 && facts.flatRate) notes.push('at list price, not a bill');
  if (n === 7) notes.push('forge-visible minutes, a floor');

  const small = raw.count < MIN_EVENTS;
  const state = small ? 'counts-only' : raw.value === null ? 'no-data' : 'value';
  return {
    ...base,
    state,
    value: state === 'value' ? raw.value : null,
    count: raw.count,
    totals: raw.totals,
    window: weeks === 1 ? 'week' : '4 weeks',
    before: o.baseline ? beforeFrom(o.baseline, facts.app, n) : null,
    notes,
  };
}

/** The miss lines for one app: 3 or 4 worse than its "before" in this window and the one before. */
export function missLines(
  input: HeartbeatInput,
  app: string,
  o: WeekOptions,
  rows: readonly HeartbeatRow[],
): MissLine[] {
  const weeks = o.size === 'solo' ? WIDE_WINDOW_WEEKS : 1;
  const out: MissLine[] = [];
  for (const n of [3, 4] as const) {
    const row = rows.find((r) => r.n === n);
    if (!row || row.before === null) continue;
    const reference = row.before;
    const windowsWorse = [o.week, addWeeks(o.week, -weeks)].every((wk) => {
      const raw = rawOver(n, input, app, wk, weeks, o.asOf);
      if (n === 4 && (raw.reviewers ?? 0) < MIN_REVIEWERS) return false;
      return raw.count >= MIN_EVENTS && raw.value !== null && raw.value > reference;
    });
    if (windowsWorse) out.push({ n, lever: MISS_LEVERS[n] });
  }
  return out;
}

/** One app's block for the week. Unknown apps give null. */
export function appHeartbeat(input: HeartbeatInput, app: string, o: WeekOptions): AppHeartbeat | null {
  const facts = input.apps.find((a) => a.app === app);
  if (!facts) return null;
  const idx = weekIndex(o.week, facts.firstRunAt);
  const early = idx === null || idx <= EARLY_WEEKS_LAST_INDEX;
  let rows = ROW_ORDER.map((n) => rowFor(n, facts, input, o, early)).filter((r): r is HeartbeatRow => r !== null);
  // Speed is never shown without stability.
  if (!rows.some((r) => r.n === 3)) rows = rows.filter((r) => !SPEED.includes(r.n));
  return { app, week: o.week, rows, miss: missLines(input, app, o, rows) };
}

/** Every app's block, in name order. The caller passes only apps the reader can read (render filters again). */
export function weekHeartbeat(input: HeartbeatInput, o: WeekOptions): AppHeartbeat[] {
  return input.apps
    .map((a) => a.app)
    .sort()
    .map((app) => appHeartbeat(input, app, o))
    .filter((b): b is AppHeartbeat => b !== null);
}
