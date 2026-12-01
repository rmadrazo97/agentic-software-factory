// Seeded synthetic series and criteria files for tests. A series has a known change from week 1,
// so a test can say which word the rule must give.

import { parseCriteria, type Revision } from '../criteria.js';
import { computeDLine } from '../judge.js';
import { mulberry32, type Rng } from '../rng.js';
import { renderSeriesCsv } from '../series.js';
import type { WeekRow } from '../types.js';
import { weekFromOrdinal, weekOrdinal } from '../weeks.js';

export function normal(rng: Rng): number {
  // Box-Muller; 1 - u keeps the logarithm finite.
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function binomial(rng: Rng, n: number, p: number): number {
  const q = Math.min(1, Math.max(0, p));
  let k = 0;
  for (let i = 0; i < n; i += 1) if (rng() < q) k += 1;
  return k;
}

export interface SyntheticSpec {
  week0: string;
  baselineWeeks: number;
  /** Weeks 0 to `sinceWeeks` are produced since install. */
  sinceWeeks: number;
  merged: number;
  failRate: number;
  /** Added to the fail rate from week 1 (a proportion; negative is an improvement). */
  failChange?: number;
  failTrendPerWeek?: number;
  /** Since install, auto-merged changes per week, added on top of `merged`, and their fail rate. */
  autoMerged?: number;
  autoMergedFailRate?: number;
  reviews: number;
  waitHours: number;
  /** Multiplies the wait from week 1 (0.5 halves it). */
  waitFactor?: number;
  /** Standard deviation of the log wait. */
  waitNoiseSd?: number;
  /** AR(1) coefficient of the log-wait noise, to test autocorrelation. */
  waitAr?: number;
  seed: number;
}

export function synthetic(spec: SyntheticSpec): { baseline: WeekRow[]; since: WeekRow[] } {
  const rng = mulberry32(spec.seed);
  const o0 = weekOrdinal(spec.week0);
  const baseline: WeekRow[] = [];
  const since: WeekRow[] = [];
  let ar = 0;
  for (let t = -spec.baselineWeeks; t <= spec.sinceWeeks; t += 1) {
    const after = t >= 1;
    const p = spec.failRate + (spec.failTrendPerWeek ?? 0) * t + (after ? (spec.failChange ?? 0) : 0);
    const merged = spec.merged;
    const fails = binomial(rng, merged, p);
    const auto = after || t === 0 ? (spec.autoMerged ?? 0) : 0;
    const autoFails = binomial(rng, auto, spec.autoMergedFailRate ?? 0);
    ar = (spec.waitAr ?? 0) * ar + normal(rng) * (spec.waitNoiseSd ?? 0.2);
    const wait = spec.waitHours * (after ? (spec.waitFactor ?? 1) : 1) * Math.exp(ar);
    const row: WeekRow = {
      week: weekFromOrdinal(o0 + t),
      merged: merged + auto,
      revertsHotfixes: fails + autoFails,
      autoMerged: auto,
      autoMergedRevertsHotfixes: autoFails,
      reviews: spec.reviews,
      reviewWaitMedianHours: spec.reviews > 0 ? Number(wait.toFixed(4)) : null,
    };
    (t < 0 ? baseline : since).push(row);
  }
  return { baseline, since };
}

export interface CriteriaSpec {
  judgedNumbers?: string;
  dLine?: string;
  excludedWeeks?: string;
  otherChanges?: string[];
  terms?: { ifNoBetter: string; ifCannotTell: string };
  plainFacts?: string[];
  outcome?: string;
}

export function criteriaText(spec: CriteriaSpec): string {
  const terms = spec.terms ?? {
    ifNoBetter: 'The last month is credited and exit is free.',
    ifCannotTell: 'A credit only if an agreed plain fact fails.',
  };
  return [
    '# Value criteria: shop',
    '',
    `Outcome: ${spec.outcome ?? 'Fewer broken releases, so the team ships on Fridays'}`,
    `Judged numbers: ${spec.judgedNumbers ?? 'primary 3 down; guard 3 margin 2 points'}`,
    `Smallest detectable change: ${spec.dLine ?? ''}`,
    `Excluded weeks: ${spec.excludedWeeks ?? 'none'}`,
    'Other changes:',
    ...(spec.otherChanges ?? []).map((c) => `- ${c}`),
    'Terms:',
    `- If no better: ${terms.ifNoBetter}`,
    `- If cannot tell or no history: ${terms.ifCannotTell}`,
    'Plain facts:',
    ...(spec.plainFacts ?? ['reverts at most 40', 'monthly spend at most 120% of reference', 'exit checks done']).map(
      (f) => `- ${f}`,
    ),
    'Constants:',
    '- fee: 1500 USD a month',
    '- seats: 5',
    '- hosts: 1',
    '- telemetry plan: free',
    '- hourly rate: 90 USD',
    '- reference monthly spend: 400 USD',
    '',
  ].join('\n');
}

/**
 * Criteria and baseline as the service would open them, both merged a day before the first run:
 * the d line is the computed one.
 */
export function agreedFiles(
  baseline: readonly WeekRow[],
  spec: CriteriaSpec,
  firstRunAt: string,
  seed?: number,
): { criteria: Revision[]; baseline: Revision[] } {
  const parsedJudged = spec.judgedNumbers ?? 'primary 3 down; guard 3 margin 2 points';
  // Compute the d line through the real parser, so the test files agree with the judge.
  const draft = criteriaText({ ...spec, judgedNumbers: parsedJudged, dLine: 'pending' });
  const dLine = spec.dLine ?? dLineFor(draft, baseline, seed);
  const day = new Date(new Date(firstRunAt).getTime() - 86_400_000).toISOString();
  return {
    criteria: [{ mergedAt: day, author: 'p-1', text: criteriaText({ ...spec, dLine }) }],
    baseline: [{ mergedAt: day, author: 'p-1', text: renderSeriesCsv(baseline) }],
  };
}

function dLineFor(draft: string, baseline: readonly WeekRow[], seed?: number): string {
  const parsed = parseCriteria(draft);
  if (!parsed.ok) throw new Error(`test criteria do not read: ${JSON.stringify(parsed.findings)}`);
  return computeDLine(baseline, parsed.criteria.judged, parsed.criteria.excludedWeeks, seed);
}

/** The Monday of week `t` after week 0, as a date-time inside that week. */
export function dateInWeek(week0: string, t: number): string {
  return `${new Date(Date.UTC(1969, 11, 29) + (weekOrdinal(week0) + t) * 7 * 86_400_000 + 2 * 86_400_000).toISOString().slice(0, 10)}`;
}
