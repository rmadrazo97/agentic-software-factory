// The judgement (docs/value §3): the fixed rule and table, unchanged, over the pinned criteria
// and baseline and the series since install. Pure: the same files, series and seed give the same
// note, whether the service or the client's CI computes it. No run, store, model or network.

import {
  type Criteria,
  criteriaVoided,
  type Edit,
  type JudgedNumbers,
  type OtherChange,
  type PinnedFile,
  parseCriteria,
  pinFile,
  type Revision,
} from './criteria.js';
import { checkPlainFacts, type FactCheck, type ObservedFacts, type TermOutcome, termOutcome } from './facts.js';
import { buildSeries, goodSign, type ModelResult, runModel, toGood } from './model.js';
import { renderDLine } from './render.js';
import { DEFAULT_SEED } from './rng.js';
import { parseSeriesCsv } from './series.js';
import { type DOutcome, type DResult, dExceedsLevel, smallestDetectableChange } from './simulate.js';
import {
  BETTER_STANDS_FROM_WEEK,
  type Direction,
  FIRST_JUDGED_WEEK,
  type Finding,
  type JudgedNumber,
  MIN_JUDGED_WEEKS,
  MIN_REVIEWERS,
  NOTE_EVERY_WEEKS,
  NUMBER_NAMES,
  REASONS,
  type Reading,
  type Reason,
  SINCE_INSTALL,
  type WeekRow,
  type Word,
} from './types.js';
import { isoWeekOf, parseInstant, weekIndex } from './weeks.js';

// ---------------------------------------------------------------------------------------------
// The rule

export interface RuleInput {
  /** The interval, turned so that positive is an improvement. */
  lo: number;
  hi: number;
  /** The smallest detectable change, as an improvement size. */
  d: number;
  /** A forced "cannot tell" (short baseline, criteria changed, ...). */
  forced: boolean;
  /** The guard's interval lies inside its margin. */
  guardOk: boolean;
}

/**
 * The table of docs/value §3, in its order:
 * - better: the whole interval is on the good side of zero, and the guard's interval lies inside its margin;
 * - no better: the interval rules out an improvement of d, or lies wholly on the bad side ("worse");
 * - cannot tell: anything else, and always when forced.
 */
export function wordFor(r: RuleInput): { word: Word; worse: boolean } {
  if (r.forced) return { word: 'cannot tell', worse: false };
  if (r.lo > 0 && r.guardOk) return { word: 'better', worse: false };
  if (r.hi < 0) return { word: 'no better', worse: true };
  if (r.hi < r.d) return { word: 'no better', worse: false };
  return { word: 'cannot tell', worse: false };
}

/** Week 12 can only count against us: a "better" before week 24 is provisional. */
export function standingOf(word: Word, judgingWeek: number): 'binding' | 'provisional' {
  return word === 'better' && judgingWeek < BETTER_STANDS_FROM_WEEK ? 'provisional' : 'binding';
}

export function assertJudgingWeek(week: number): void {
  if (!Number.isInteger(week) || week < NOTE_EVERY_WEEKS || week % NOTE_EVERY_WEEKS !== 0) {
    throw new RangeError(`a note is written at weeks 12 and 24, then every 12: not at week ${week}`);
  }
}

// ---------------------------------------------------------------------------------------------
// d for the criteria line and the note

export const D_LINE_HORIZONS = [12, 24] as const;

function directionOf(judged: JudgedNumbers, number: JudgedNumber): Direction {
  return judged.primary?.number === number ? judged.primary.direction : 'down';
}

/**
 * d for both numbers with a "before", at weeks 12 and 24: the content of the criteria's
 * "Smallest detectable change" line. A function of the baseline file, the judged numbers' directions,
 * the excluded weeks and the seed only, so the service prints it at install and the judge checks it.
 */
export function computeDOutcomes(
  baseline: readonly WeekRow[],
  judged: JudgedNumbers,
  excludedWeeks: readonly string[],
  seed: number = DEFAULT_SEED,
): DOutcome[] {
  const excluded = new Set(excludedWeeks);
  const out: DOutcome[] = [];
  for (const number of [3, 4] as const) {
    for (const horizon of D_LINE_HORIZONS) {
      out.push(smallestDetectableChange(baseline, number, directionOf(judged, number), horizon, excluded, seed));
    }
  }
  return out;
}

export function computeDLine(
  baseline: readonly WeekRow[],
  judged: JudgedNumbers,
  excludedWeeks: readonly string[],
  seed: number = DEFAULT_SEED,
): string {
  return renderDLine(computeDOutcomes(baseline, judged, excludedWeeks, seed));
}

/**
 * The check a criteria pull request runs before merge (and the judge after): the d line must be
 * the computed one. Returns the expected line, or null when it matches.
 */
export function checkDLine(
  criteria: Criteria,
  baseline: readonly WeekRow[],
  seed: number = DEFAULT_SEED,
): string | null {
  const expected = computeDLine(baseline, criteria.judged, criteria.excludedWeeks, seed);
  return criteria.dLine === expected ? null : expected;
}

// ---------------------------------------------------------------------------------------------
// The note's verdicts

export interface JudgeInput {
  /** 12, 24, then every 12. */
  judgingWeek: number;
  /** The app's first run row: its week is week 0, and files merged before it are pinned. */
  firstRunAt: string;
  /** The forge history of `.factory/value/criteria.md`. */
  criteria: readonly Revision[];
  /** The forge history of `.factory/value/baseline.csv`. */
  baseline: readonly Revision[];
  /** The series since install (series mode), any range covering weeks 5 to the judging week. */
  since: readonly WeekRow[];
  /** Distinct reviewers in the judged weeks; number 4 needs three. Unknown counts as under three. */
  reviewersInWindow?: number;
  /** The note's date: revisions merged after it are ignored. */
  asOf?: string;
  seed?: number;
}

export interface ReadingResult {
  reading: Reading;
  word: Word;
  worse: boolean;
  /** Turned so that positive is an improvement; null without a model. */
  good: { g: number; lo: number; hi: number } | null;
  model: ModelResult | null;
  judgedWeeks: number;
  judgedEvents: number;
}

export interface NumberVerdict {
  number: JudgedNumber;
  name: string;
  role: 'primary' | 'guard' | 'primary and guard';
  direction: Direction;
  word: Word;
  /** "no better: worse": the whole interval on the bad side. */
  worse: boolean;
  standing: 'binding' | 'provisional';
  /** Reasons a "cannot tell" was forced; empty when the rule decided. */
  forced: Reason[];
  detail: string[];
  /** The reading judged: number 3's worse reading, else "all changes". */
  reading: Reading;
  readings: ReadingResult[];
  /** The change in the number's own units: points (3) or percent of the wait (4); null without a model. */
  estimate: { value: number; lo: number; hi: number; unit: 'points' | '%' } | null;
  d: DResult | null;
  counts: { baselineWeeks: number; baselineEvents: number; judgedWeeks: number; judgedEvents: number };
  /** Number 4: the client sets review speed; it never triggers a term alone. */
  clientControlled: boolean;
}

export interface ValueNote {
  judgingWeek: number;
  week0: string;
  judgedWeeks: { from: number; to: number };
  /** Reasons that force every word: no baseline agreed, criteria changed. */
  forced: Reason[];
  verdicts: NumberVerdict[];
  /** The word the terms read (see governingWord). */
  governingWord: Word;
  termsAgreed: boolean;
  /** The criteria in force for terms, plain facts and other changes (the latest merged), if any. */
  criteria: Criteria | null;
  criteriaEdits: Edit[];
  baselineEdits: Edit[];
  /** The d line as pinned, and as recomputed. */
  dLine: { pinned: string; expected: string } | null;
  /** Twelve baseline weeks cannot show a season: true below 52 baseline weeks. */
  seasonCaveat: boolean;
  wording: typeof SINCE_INSTALL;
  findings: Finding[];
}

function rank(r: { word: Word; worse: boolean }): number {
  if (r.word === 'no better') return r.worse ? 0 : 1;
  return r.word === 'cannot tell' ? 2 : 3;
}

/** The less favourable of two readings: the worse word, then the smaller improvement. */
function worseReading(a: ReadingResult, b: ReadingResult): ReadingResult {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra < rb ? a : b;
  const ga = a.good?.g ?? Number.NEGATIVE_INFINITY;
  const gb = b.good?.g ?? Number.NEGATIVE_INFINITY;
  return gb < ga ? b : a;
}

function displayEstimate(number: JudgedNumber, model: ModelResult): NumberVerdict['estimate'] {
  const { delta } = model.fit;
  const { lo, hi } = model.interval;
  if (number === 3) return { value: delta * 100, lo: lo * 100, hi: hi * 100, unit: 'points' };
  const pct = (x: number) => (Math.exp(x) - 1) * 100;
  return { value: pct(delta), lo: pct(lo), hi: pct(hi), unit: '%' };
}

/**
 * The word the terms read (P8), ours where docs/value leaves it open:
 * - primary 3: number 3's word;
 * - primary 4: "better" if 4 is better (which already needs the guard inside its margin); otherwise
 *   number 4 never triggers a term alone, so "no better" only if the guard itself reads
 *   "no better: worse", else "cannot tell" (the terms then rest on plain facts);
 * - the guard alone: "no better" only if it reads "no better: worse", else "cannot tell";
 * - nothing judged, or no baseline: "cannot tell".
 */
export function governingWord(judged: JudgedNumbers | null, verdicts: readonly NumberVerdict[]): Word {
  const three = verdicts.find((v) => v.number === 3);
  const four = verdicts.find((v) => v.number === 4);
  if (!judged) return 'cannot tell';
  if (judged.primary?.number === 3 && three) return three.word;
  if (judged.primary?.number === 4 && four?.word === 'better') return 'better';
  if (three?.word === 'no better' && three.worse) return 'no better';
  return 'cannot tell';
}

function judgedNumbersOf(judged: JudgedNumbers): { number: JudgedNumber; role: NumberVerdict['role'] }[] {
  const out: { number: JudgedNumber; role: NumberVerdict['role'] }[] = [];
  if (judged.guard) out.push({ number: 3, role: judged.primary?.number === 3 ? 'primary and guard' : 'guard' });
  if (judged.primary?.number === 4) out.push({ number: 4, role: 'primary' });
  return out;
}

const EMPTY_COUNTS = { baselineWeeks: 0, baselineEvents: 0, judgedWeeks: 0, judgedEvents: 0 };

function forcedOnly(judged: JudgedNumbers, reasons: Reason[], detail: string[], judgingWeek: number): NumberVerdict[] {
  return judgedNumbersOf(judged).map(({ number, role }) => ({
    number,
    name: NUMBER_NAMES[number],
    role,
    direction: directionOf(judged, number),
    word: 'cannot tell',
    worse: false,
    standing: standingOf('cannot tell', judgingWeek),
    forced: [...reasons],
    detail: [...detail],
    reading: 'all changes',
    readings: [],
    estimate: null,
    d: null,
    counts: { ...EMPTY_COUNTS },
    clientControlled: number === 4,
  }));
}

function edits(pin: PinnedFile): Edit[] {
  return pin.status === 'agreed' ? pin.edits : [];
}

/** Judges one note. Throws only on a judging week that is not 12, 24, 36, ... */
export function judge(input: JudgeInput): ValueNote {
  assertJudgingWeek(input.judgingWeek);
  const N = input.judgingWeek;
  const seed = input.seed ?? DEFAULT_SEED;
  const week0 = isoWeekOf(input.firstRunAt);
  const findings: Finding[] = [];
  const pinC = pinFile(input.criteria, input.firstRunAt, input.asOf);
  const pinB = pinFile(input.baseline, input.firstRunAt, input.asOf);

  const note = (part: Partial<ValueNote> & Pick<ValueNote, 'forced' | 'verdicts'>): ValueNote => {
    const criteria = part.criteria ?? null;
    return {
      judgingWeek: N,
      week0,
      judgedWeeks: { from: FIRST_JUDGED_WEEK, to: N },
      governingWord: 'cannot tell',
      termsAgreed: criteria !== null && criteria.terms.ifNoBetter !== '' && criteria.terms.ifCannotTell !== '',
      criteria,
      criteriaEdits: edits(pinC),
      baselineEdits: edits(pinB),
      dLine: null,
      seasonCaveat: true,
      wording: SINCE_INSTALL,
      findings,
      ...part,
    };
  };

  // No criteria merged before install, or criteria that do not read: no baseline agreed.
  if (pinC.status !== 'agreed') return note({ forced: [REASONS.noBaseline], verdicts: [] });
  const pinnedParsed = parseCriteria(pinC.pinned.text);
  if (!pinnedParsed.ok) {
    findings.push(...pinnedParsed.findings, {
      severity: 'error',
      message: 'the criteria merged before install do not read',
    });
    return note({ forced: [REASONS.noBaseline], verdicts: [] });
  }
  const pinned = pinnedParsed.criteria;
  const currentParsed = parseCriteria(pinC.current.text);
  let current = pinned;
  if (currentParsed.ok) current = currentParsed.criteria;
  else
    findings.push(...currentParsed.findings, {
      severity: 'error',
      message: 'the latest criteria do not read: the pinned version is used',
    });
  const judged = pinned.judged;

  if (pinB.status !== 'agreed') {
    return note({
      forced: [REASONS.noBaseline],
      verdicts: forcedOnly(judged, [REASONS.noBaseline], ['baseline.csv was not merged before install'], N),
      criteria: current,
    });
  }
  const baselineParsed = parseSeriesCsv(pinB.pinned.text);
  if (!baselineParsed.ok) {
    findings.push(...baselineParsed.findings);
    return note({
      forced: [REASONS.noBaseline],
      verdicts: forcedOnly(judged, [REASONS.noBaseline], ['baseline.csv as merged before install does not read'], N),
      criteria: current,
    });
  }
  const rows = baselineParsed.rows;

  // Note-wide forcing: an edit to the first three lines, or a d line that is not the computed one.
  const noteForced: Reason[] = [];
  const noteDetail: string[] = [];
  if (criteriaVoided(pinC)) {
    noteForced.push(REASONS.criteriaChanged);
    for (const e of edits(pinC).filter((x) => x.voids)) {
      noteDetail.push(`${e.changedPinnedLines.join(', ')} edited on ${e.mergedAt} by ${e.author}`);
    }
  }
  const expectedDLine = computeDLine(rows, judged, pinned.excludedWeeks, seed);
  if (pinned.dLine !== expectedDLine) {
    if (!noteForced.includes(REASONS.criteriaChanged)) noteForced.push(REASONS.criteriaChanged);
    noteDetail.push('the smallest detectable change line is not the one computed from the pinned baseline');
  }

  // Other changes dated inside the judged weeks force "cannot tell" for every number. They are
  // never removed: one listed in any merged version still counts, and its removal is printed.
  const listed = new Map<string, OtherChange>();
  for (const r of input.criteria) {
    if (input.asOf !== undefined && parseInstant(r.mergedAt).getTime() > parseInstant(input.asOf).getTime()) continue;
    const parsed = parseCriteria(r.text);
    if (parsed.ok) for (const c of parsed.criteria.otherChanges) listed.set(`${c.date} ${c.text}`, c);
  }
  for (const [key, c] of listed) {
    if (!current.otherChanges.some((x) => `${x.date} ${x.text}` === key)) {
      findings.push({
        severity: 'warning',
        message: `an other change was removed and still counts: ${c.date}: ${c.text}`,
      });
    }
  }
  const otherInside = [...listed.values()].filter((c) => {
    const i = weekIndex(isoWeekOf(c.date), week0);
    return i >= FIRST_JUDGED_WEEK && i <= N;
  });

  const excluded = new Set(pinned.excludedWeeks);
  const seriesInput = { baseline: rows, since: input.since, week0, judgingWeek: N, excludedWeeks: excluded };

  // First pass: models, d and forcing for each judged number.
  interface Work {
    number: JudgedNumber;
    role: NumberVerdict['role'];
    direction: Direction;
    forced: Reason[];
    detail: string[];
    d: DResult | null;
    models: {
      reading: Reading;
      model: ModelResult | null;
      judgedWeeks: number;
      judgedEvents: number;
      baselineWeeks: number;
      baselineEvents: number;
    }[];
  }
  const work: Work[] = judgedNumbersOf(judged).map(({ number, role }) => {
    const direction = directionOf(judged, number);
    const forced: Reason[] = [...noteForced];
    const detail: string[] = [...noteDetail];
    const add = (r: Reason, why?: string) => {
      if (!forced.includes(r)) forced.push(r);
      if (why) detail.push(why);
    };
    for (const c of otherInside) add(REASONS.otherChange, `${c.date}: ${c.text}`);
    const dOut = smallestDetectableChange(rows, number, direction, N, excluded, seed);
    let d: DResult | null = null;
    if ('short' in dOut)
      add(REASONS.shortBaseline, `${dOut.baselineWeeks} baseline weeks with 10 events or more; 12 needed`);
    else {
      d = dOut;
      if (dExceedsLevel(dOut)) add(REASONS.dExceedsLevel);
    }
    if (number === 4 && !((input.reviewersInWindow ?? 0) >= MIN_REVIEWERS)) add(REASONS.underThreeReviewers);
    const readings: Reading[] = number === 3 ? ['all changes', 'without auto-merged'] : ['all changes'];
    const models = readings.map((reading) => {
      const series = buildSeries(seriesInput, number, reading);
      if (series.judged.length < MIN_JUDGED_WEEKS) {
        add(
          REASONS.fewJudgedWeeks,
          `${series.judged.length} judged weeks with 10 events or more (${reading}); ${MIN_JUDGED_WEEKS} needed`,
        );
      }
      return {
        reading,
        model: runModel(series, seed, `${number}:${reading}:${N}`),
        judgedWeeks: series.judged.length,
        judgedEvents: series.judged.reduce((a, p) => a + p.count, 0),
        baselineWeeks: series.baseline.length,
        baselineEvents: series.baseline.reduce((a, p) => a + p.count, 0),
      };
    });
    return { number, role, direction, forced, detail, d, models };
  });

  // The guard: number 3's interval, in every reading, lies inside the margin (in points).
  const three = work.find((w) => w.number === 3);
  const guardOk =
    judged.guard !== null &&
    three !== undefined &&
    three.forced.length === 0 &&
    three.models.every((m) => m.model !== null && m.model.interval.hi * 100 < (judged.guard?.marginPoints ?? 0));

  const verdicts = work.map((w): NumberVerdict => {
    const sign = goodSign(w.direction);
    const readings = w.models.map((m): ReadingResult => {
      const good = m.model ? toGood(sign, m.model.fit.delta, m.model.interval) : null;
      const r = good
        ? wordFor({
            lo: good.lo,
            hi: good.hi,
            d: w.d?.d ?? Number.POSITIVE_INFINITY,
            forced: w.forced.length > 0,
            guardOk,
          })
        : { word: 'cannot tell' as const, worse: false };
      return {
        reading: m.reading,
        ...r,
        good,
        model: m.model,
        judgedWeeks: m.judgedWeeks,
        judgedEvents: m.judgedEvents,
      };
    });
    // biome-ignore lint/style/noNonNullAssertion: every number has at least one reading
    const chosen = readings.reduce(worseReading, readings[0]!);
    // biome-ignore lint/style/noNonNullAssertion: the chosen reading is one of the models
    const counts = w.models.find((m) => m.reading === chosen.reading)!;
    return {
      number: w.number,
      name: NUMBER_NAMES[w.number],
      role: w.role,
      direction: w.direction,
      word: chosen.word,
      worse: chosen.worse,
      standing: standingOf(chosen.word, N),
      forced: w.forced,
      detail: w.detail,
      reading: chosen.reading,
      readings,
      estimate: chosen.model ? displayEstimate(w.number, chosen.model) : null,
      d: w.d,
      counts: {
        baselineWeeks: counts.baselineWeeks,
        baselineEvents: counts.baselineEvents,
        judgedWeeks: counts.judgedWeeks,
        judgedEvents: counts.judgedEvents,
      },
      clientControlled: w.number === 4,
    };
  });

  return note({
    forced: noteForced,
    verdicts,
    governingWord: governingWord(judged, verdicts),
    criteria: current,
    dLine: { pinned: pinned.dLine, expected: expectedDLine },
    seasonCaveat: rows.length < 52,
  });
}

/** The terms (P8) for a note: at "cannot tell", the agreed plain facts decide a credit. */
export function noteTerms(note: ValueNote, observed: ObservedFacts): { outcome: TermOutcome; facts: FactCheck[] } {
  const fromConstants = Number.parseFloat(note.criteria?.constants['reference monthly spend'] ?? '');
  const withReference: ObservedFacts = {
    ...observed,
    referenceMonthlySpend:
      observed.referenceMonthlySpend ?? (Number.isFinite(fromConstants) ? fromConstants : undefined),
  };
  const facts = note.criteria ? checkPlainFacts(note.criteria.plainFacts, withReference) : [];
  return { outcome: termOutcome({ word: note.governingWord, termsAgreed: note.termsAgreed, facts }), facts };
}
