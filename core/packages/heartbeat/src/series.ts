// Series mode (plan-v0.8 3.4; value §1). The same rules as week mode, over any range of weeks, one
// row per week, app and number, each with its count. At install it runs once over the pre-install
// history and the service commits the result as `.factory/value/baseline.csv`; the client can rerun
// it in its own CI. Rows carry no person column: only week, app, number, rule and counts.

import { AppNameSchema } from '@asf/api';
import type { HeartbeatInput, HeartbeatNumber, IsoWeek, SeriesRow, SeriesVariant } from './proposed-contract.js';
import { HEARTBEAT_NUMBERS } from './proposed-contract.js';
import { BEFORE_NUMBERS, median, type Phase, type RawNumber, RULE_IDS, RULES } from './rules.js';
import { isIsoWeek, weekRange, windowEnding } from './time.js';

/** Numbers 4 and 7 rest on reviewers; under three in a window they are hidden (delivery). */
export const MIN_REVIEWERS = 3;

export interface SeriesOptions {
  from: IsoWeek;
  to: IsoWeek;
  asOf: Date;
  /** `baseline`: the pre-install history; only 3, 4 and 7 have inputs from before. */
  phase: Phase;
  /** Apps to compute; default every app in the input. */
  apps?: readonly string[];
}

function toRow(week: IsoWeek, app: string, n: HeartbeatNumber, variant: SeriesVariant, raw: RawNumber): SeriesRow {
  return {
    week,
    app,
    n,
    variant,
    rule: RULE_IDS[n],
    value: raw.value,
    count: raw.count,
    numerator: raw.totals?.numerator ?? null,
    denominator: raw.totals?.denominator ?? null,
  };
}

/**
 * The weekly series. A week where 4 or 7 has under three reviewers has no row for that number
 * (hidden, never a per-person figure); 1 and 2 have none without a release step, 8 none without a
 * health job. Number 3 has two rows per week: `all` and `no-auto` (value §2 "Gaming").
 */
export function series(input: HeartbeatInput, o: SeriesOptions): SeriesRow[] {
  const weeks = weekRange(o.from, o.to);
  const numbers: readonly HeartbeatNumber[] = o.phase === 'baseline' ? BEFORE_NUMBERS : HEARTBEAT_NUMBERS;
  const apps = o.apps ?? input.apps.map((a) => a.app);
  const rows: SeriesRow[] = [];
  for (const app of [...apps].sort()) {
    const facts = input.apps.find((a) => a.app === app);
    if (!facts) continue;
    for (const week of weeks) {
      const window = windowEnding(week, 1);
      for (const n of numbers) {
        if ((n === 1 || n === 2) && !facts.releaseStep) continue;
        if (n === 8 && !facts.healthJob) continue;
        const ctx = { input, app, window, asOf: o.asOf, phase: o.phase };
        const raw = RULES[n](ctx);
        if ((n === 4 || n === 7) && (raw.reviewers ?? 0) < MIN_REVIEWERS) continue;
        rows.push(toRow(week, app, n, 'all', raw));
        if (n === 3) rows.push(toRow(week, app, n, 'no-auto', RULES[3]({ ...ctx, variant: 'no-auto' })));
      }
    }
  }
  return rows;
}

/**
 * The "before" for one number from a committed baseline (delivery: only where computed by the same
 * rule). Rows under another rule ID are ignored; none left gives null. Ratios pool numerators and
 * denominators (3 as a percentage, 7 as minutes per change); 4 is the median of the weekly medians.
 */
export function beforeFrom(baseline: readonly SeriesRow[], app: string, n: HeartbeatNumber): number | null {
  if (!BEFORE_NUMBERS.includes(n)) return null;
  const rows = baseline.filter((r) => r.app === app && r.n === n && r.variant === 'all' && r.rule === RULE_IDS[n]);
  if (n === 4) {
    const m = median(rows.map((r) => r.value).filter((v): v is number => v !== null));
    return m === null ? null : Math.round(m * 100) / 100;
  }
  let num = 0;
  let den = 0;
  for (const r of rows) {
    if (r.numerator === null || r.denominator === null) continue;
    num += r.numerator;
    den += r.denominator;
  }
  if (den === 0) return null;
  const v = n === 3 ? (100 * num) / den : num / den;
  return Math.round(v * 100) / 100;
}

// ---- CSV (baseline.csv) ----

export const SERIES_CSV_HEADER = 'week,app,n,variant,rule,value,count,numerator,denominator';

function num(x: number | null): string {
  if (x === null) return '';
  if (!Number.isFinite(x)) throw new RangeError('series values are finite');
  return String(Math.round(x * 10_000) / 10_000);
}

/** Deterministic: rows sorted by app, week, number, variant; LF line ends; a trailing newline. */
export function seriesToCsv(rows: readonly SeriesRow[]): string {
  const sorted = [...rows].sort(
    (a, b) =>
      a.app.localeCompare(b.app) || a.week.localeCompare(b.week) || a.n - b.n || a.variant.localeCompare(b.variant),
  );
  const lines = [SERIES_CSV_HEADER];
  for (const r of sorted) {
    if (!AppNameSchema.safeParse(r.app).success) throw new RangeError('bad app name in series');
    lines.push(
      [r.week, r.app, r.n, r.variant, r.rule, num(r.value), r.count, num(r.numerator), num(r.denominator)].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export class SeriesCsvError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(`baseline.csv line ${line}: ${message}`);
    this.name = 'SeriesCsvError';
  }
}

const RULE_RE = /^[a-z0-9-]{1,40}\.v[0-9]{1,4}$/;
const NUM_RE = /^-?(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?$/;

function parseNum(cell: string, line: number, nullable: boolean): number | null {
  if (cell === '') {
    if (nullable) return null;
    throw new SeriesCsvError(line, 'empty number');
  }
  if (!NUM_RE.test(cell)) throw new SeriesCsvError(line, 'not a number');
  return Number(cell);
}

/**
 * Parses a committed series, strictly: the fixed header, nine cells per row, known numbers and
 * variants, a rule ID, and no free text (an edited file that adds a column or a name is refused).
 */
export function seriesFromCsv(text: string): SeriesRow[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== SERIES_CSV_HEADER) throw new SeriesCsvError(1, 'unexpected header');
  const rows: SeriesRow[] = [];
  lines.slice(1).forEach((l, i) => {
    const line = i + 2;
    const cells = l.split(',');
    if (cells.length !== 9) throw new SeriesCsvError(line, 'expected 9 cells');
    const [week, app, n, variant, rule, value, count, numerator, denominator] = cells as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (!isIsoWeek(week)) throw new SeriesCsvError(line, 'bad week');
    if (!AppNameSchema.safeParse(app).success) throw new SeriesCsvError(line, 'bad app');
    if (!/^[1-8]$/.test(n)) throw new SeriesCsvError(line, 'bad number');
    if (variant !== 'all' && variant !== 'no-auto') throw new SeriesCsvError(line, 'bad variant');
    if (!RULE_RE.test(rule)) throw new SeriesCsvError(line, 'bad rule');
    if (!/^(?:0|[1-9][0-9]{0,9})$/.test(count)) throw new SeriesCsvError(line, 'bad count');
    rows.push({
      week,
      app,
      n: Number(n) as HeartbeatNumber,
      variant,
      rule,
      value: parseNum(value, line, true),
      count: Number(count),
      numerator: parseNum(numerator, line, true),
      denominator: parseNum(denominator, line, true),
    });
  });
  return rows;
}

/** How many weeks a fresh recompute differs from the committed series (value §1). */
export function weeksDiffering(committed: readonly SeriesRow[], fresh: readonly SeriesRow[]): number {
  const key = (r: SeriesRow): string => `${r.app}|${r.week}`;
  const cell = (r: SeriesRow): string => `${r.n}|${r.variant}|${r.rule}|${num(r.value)}|${r.count}`;
  const group = (rows: readonly SeriesRow[]): Map<string, string> => {
    const m = new Map<string, string[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), cell(r)]);
    return new Map([...m].map(([k, v]) => [k, v.sort().join(';')]));
  };
  const a = group(committed);
  const b = group(fresh);
  let differ = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) differ += 1;
  return differ;
}
