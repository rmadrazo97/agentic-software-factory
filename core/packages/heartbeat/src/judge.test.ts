// inv-76's table half: the three words follow value §3's table, given the model's outputs.

import { describe, expect, it } from 'vitest';
import {
  BASELINE_MIN_WEEKS,
  baselineShort,
  type JudgeInput,
  noteSchedule,
  verdict,
  verdictText,
  worseOf,
} from './judge.js';
import type { SeriesRow } from './proposed-contract.js';
import { RULE_IDS } from './rules.js';
import { addWeeks } from './time.js';

const base: JudgeInput = {
  primary: 4,
  primaryInterval: { lo: -5, hi: -2 },
  d: 1,
  baselineLevel: 20,
  guardInterval: { lo: -1, hi: 0.5 },
  guardMargin: 1,
  baselineAgreed: true,
  baselineShort: false,
  criteriaChanged: false,
  otherChangeInJudgedWeeks: false,
};

describe('verdict: value §3 table', () => {
  it.each<[string, Partial<JudgeInput>, string, string]>([
    ['whole interval good, guard inside margin', {}, 'better', 'better'],
    ['guard exactly at its margin', { guardInterval: { lo: -1, hi: 1 } }, 'better', 'better'],
    ['interval touches zero', { primaryInterval: { lo: -5, hi: 0 } }, 'cannot tell', 'interval too wide'],
    ['wholly bad side', { primaryInterval: { lo: 0.1, hi: 3 } }, 'no better', 'worse'],
    ['rules out an improvement of d', { primaryInterval: { lo: -0.5, hi: 0.4 } }, 'no better', 'rules out d'],
    ['wide: neither', { primaryInterval: { lo: -4, hi: 2 } }, 'cannot tell', 'interval too wide'],
    [
      'good but the guard is outside its margin',
      { guardInterval: { lo: 0, hi: 2 } },
      'cannot tell',
      'guard outside margin',
    ],
    [
      'good but small, guard outside margin: rules out d',
      { primaryInterval: { lo: -0.8, hi: -0.2 }, guardInterval: { lo: 0, hi: 2 } },
      'no better',
      'rules out d',
    ],
  ])('%s', (_what, patch, word, reason) => {
    expect(verdict({ ...base, ...patch })).toEqual({ word, reason });
  });

  it.each<[string, Partial<JudgeInput>, string]>([
    ['no baseline agreed', { baselineAgreed: false }, 'no baseline agreed before install'],
    ['criteria changed', { criteriaChanged: true }, 'criteria changed'],
    ['short baseline', { baselineShort: true }, 'baseline short'],
    ['d above the whole baseline level', { d: 25 }, 'd exceeds baseline level'],
    ['another change inside the judged weeks', { otherChangeInJudgedWeeks: true }, 'other change in judged weeks'],
  ])('forces "cannot tell" on %s, even with a clear result', (_what, patch, reason) => {
    expect(verdict({ ...base, ...patch })).toEqual({ word: 'cannot tell', reason });
    expect(verdict({ ...base, primaryInterval: { lo: 1, hi: 2 }, ...patch }).word).toBe('cannot tell');
  });

  it('prints "no better: worse" for the bad side', () => {
    expect(verdictText(verdict({ ...base, primaryInterval: { lo: 1, hi: 2 } }))).toBe('no better: worse');
    expect(verdictText(verdict(base))).toBe('better');
  });

  it('refuses malformed model outputs', () => {
    expect(() => verdict({ ...base, primaryInterval: { lo: 2, hi: 1 } })).toThrow(RangeError);
    expect(() => verdict({ ...base, d: 0 })).toThrow(RangeError);
    expect(() => verdict({ ...base, guardInterval: { lo: Number.NaN, hi: 1 } })).toThrow(RangeError);
    expect(() => verdict({ ...base, guardMargin: -1 })).toThrow(RangeError);
  });

  it('judges the worse of the two guard readings (with and without auto-merged)', () => {
    expect(worseOf({ lo: -1, hi: 0.5 }, { lo: -2, hi: 1.5 })).toEqual({ lo: -2, hi: 1.5 });
    expect(worseOf({ lo: 0, hi: 1 }, { lo: -1, hi: 1 })).toEqual({ lo: 0, hi: 1 });
    // the worse guard flips a "better" to "cannot tell"
    const guard = worseOf({ lo: -1, hi: 0.5 }, { lo: 0, hi: 2 });
    expect(verdict({ ...base, guardInterval: guard }).word).toBe('cannot tell');
  });
});

describe('baseline minimum and the note schedule', () => {
  const row = (i: number, count: number, rule = RULE_IDS[3]): SeriesRow => ({
    week: addWeeks('2026-W01', i),
    app: 'web',
    n: 3,
    variant: 'all',
    rule,
    value: 10,
    count,
    numerator: 1,
    denominator: count,
  });

  it('needs 12 weeks with 10 events each, under the current rule', () => {
    const twelve = Array.from({ length: BASELINE_MIN_WEEKS }, (_, i) => row(i, 10));
    expect(baselineShort(twelve, 'web', 3)).toBe(false);
    expect(baselineShort(twelve.slice(1), 'web', 3)).toBe(true);
    expect(baselineShort([...twelve.slice(1), row(20, 9)], 'web', 3)).toBe(true);
    expect(
      baselineShort(
        twelve.map((r) => ({ ...r, rule: 'change-fail.v0' })),
        'web',
        3,
      ),
    ).toBe(true);
    expect(baselineShort(twelve, 'other', 3)).toBe(true);
  });

  it('notes fall due at 12, 24, 36; judge weeks 5 on; 24 and later govern', () => {
    expect(noteSchedule(4)).toEqual({ due: false, judged: [], governs: false });
    expect(noteSchedule(11).due).toBe(false);
    const n12 = noteSchedule(12);
    expect(n12.judged).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(n12.governs).toBe(false);
    expect(noteSchedule(24)).toMatchObject({ due: true, governs: true });
    expect(noteSchedule(24).judged[0]).toBe(5);
    expect(noteSchedule(30).due).toBe(false);
    expect(noteSchedule(36).due).toBe(true);
    expect(() => noteSchedule(1.5)).toThrow(RangeError);
  });
});
