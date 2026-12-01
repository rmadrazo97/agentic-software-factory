import { describe, expect, it } from 'vitest';
import { parseCriteria, type Revision } from './criteria.js';
import {
  checkDLine,
  governingWord,
  type JudgeInput,
  judge,
  type NumberVerdict,
  noteTerms,
  standingOf,
  wordFor,
} from './judge.js';
import { DEFAULT_SEED } from './rng.js';
import { renderSeriesCsv } from './series.js';
import { agreedFiles, criteriaText, dateInWeek, type SyntheticSpec, synthetic } from './testing/synthetic.js';
import { REASONS, type WeekRow } from './types.js';
import { weekFromOrdinal, weekOrdinal } from './weeks.js';

const firstRunAt = '2026-03-04T10:00:00Z';
const week0 = '2026-W10';

/** A team with a year of history: 200 merges a week at a 10% fail rate, 20 reviews a week. */
const base: SyntheticSpec = {
  week0,
  baselineWeeks: 52,
  sinceWeeks: 30,
  merged: 200,
  failRate: 0.1,
  reviews: 20,
  waitHours: 10,
  waitNoiseSd: 0.15,
  seed: 7,
};

function setup(spec: Partial<SyntheticSpec>, criteria: Parameters<typeof agreedFiles>[1] = {}) {
  const s = synthetic({ ...base, ...spec });
  return { s, files: agreedFiles(s.baseline, criteria, firstRunAt) };
}

function note(spec: Partial<SyntheticSpec>, judgingWeek: number, extra: Partial<JudgeInput> = {}, criteria = {}) {
  const { s, files } = setup(spec, criteria);
  return judge({ judgingWeek, firstRunAt, ...files, since: s.since, reviewersInWindow: 5, ...extra });
}

const verdict = (n: ReturnType<typeof judge>, number: 3 | 4) =>
  n.verdicts.find((v) => v.number === number) as NumberVerdict;

describe('the rule (docs/value §3 table)', () => {
  it.each([
    // lo, hi, d, forced, guardOk → word
    [0.01, 0.05, 0.03, false, true, 'better', false],
    [0.01, 0.05, 0.03, false, false, 'cannot tell', false], // guard outside its margin blocks "better"
    [0.01, 0.02, 0.03, false, false, 'no better', false], // rules out d, though on the good side
    [-0.01, 0.02, 0.03, false, true, 'no better', false], // rules out an improvement of d
    [-0.05, -0.01, 0.03, false, true, 'no better', true], // wholly on the bad side: "no better: worse"
    [-0.01, 0.04, 0.03, false, true, 'cannot tell', false], // anything else
    [0.0, 0.04, 0.03, false, true, 'cannot tell', false], // touching zero is not "the whole interval"
    [0.01, 0.05, 0.03, true, true, 'cannot tell', false], // forced
    [-0.05, -0.01, 0.03, true, true, 'cannot tell', false], // forced beats "worse"
  ] as const)('lo %s hi %s d %s forced %s guard %s → %s', (lo, hi, d, forced, guardOk, word, worse) => {
    expect(wordFor({ lo, hi, d, forced, guardOk })).toEqual({ word, worse });
  });

  it('week 12 can only count against us: "better" before week 24 is provisional', () => {
    expect(standingOf('better', 12)).toBe('provisional');
    expect(standingOf('better', 24)).toBe('binding');
    expect(standingOf('better', 36)).toBe('binding');
    expect(standingOf('no better', 12)).toBe('binding');
    expect(standingOf('cannot tell', 12)).toBe('binding');
  });

  it('notes come at weeks 12 and 24, then every 12', () => {
    const { s, files } = setup({});
    for (const w of [0, 4, 6, 13, 18, 25.5]) {
      expect(() => judge({ judgingWeek: w, firstRunAt, ...files, since: s.since })).toThrow(RangeError);
    }
  });
});

describe('inv-76: a synthetic series with a known change gives all three words', () => {
  it('better: the fail rate halves (week 24, binding)', () => {
    const n = note({ failChange: -0.05 }, 24);
    const v = verdict(n, 3);
    expect(v).toMatchObject({ word: 'better', standing: 'binding', forced: [], role: 'primary and guard' });
    expect(v.estimate?.hi).toBeLessThan(0);
    expect(n.governingWord).toBe('better');
  });

  it('no better: nothing changed, and the interval rules out an improvement of d', () => {
    const n = note({}, 24);
    const v = verdict(n, 3);
    expect(v).toMatchObject({ word: 'no better', worse: false, forced: [] });
    expect((v.estimate?.lo ?? 0) < 0 && (v.estimate?.hi ?? 0) > 0).toBe(true);
    expect(-(v.estimate?.lo ?? 0) / 100).toBeLessThan(v.d?.d ?? 0);
  });

  it('no better: worse, when the fail rate rises', () => {
    const v = verdict(note({ failChange: 0.06 }, 24), 3);
    expect(v).toMatchObject({ word: 'no better', worse: true });
    expect(v.estimate?.lo).toBeGreaterThan(0);
  });

  it('cannot tell: an improvement the guard cannot vouch for, and no ruling out of d', () => {
    // Review wait halves, but a 0.5-point margin is tighter than number 3's interval: the guard
    // blocks "better", and an interval far above d rules nothing out.
    const n = note({ waitFactor: 0.5 }, 24, {}, { judgedNumbers: 'primary 4 down; guard 3 margin 0.5 points' });
    const v = verdict(n, 4);
    expect(v.forced).toEqual([]);
    expect(v.word).toBe('cannot tell');
    expect(v.readings[0]?.good?.lo).toBeGreaterThan(0);
    expect(v.readings[0]?.good?.hi).toBeGreaterThan(v.d?.d ?? Number.POSITIVE_INFINITY);
  });
});

describe('scenario (ca), package side', () => {
  it('a week-12 note reads "cannot tell" on a short baseline', () => {
    const n = note({ baselineWeeks: 8, failChange: -0.05 }, 12);
    expect(verdict(n, 3)).toMatchObject({ word: 'cannot tell', forced: [REASONS.shortBaseline] });
    expect(verdict(n, 3).estimate).not.toBeNull(); // the evidence is still printed
    expect(n.dLine?.expected).toBe(
      'number 3: not computable (the baseline is short); number 4: not computable (the baseline is short)',
    );
  });

  it('a week-12 note reads "better" on a fixture with a known change, provisionally', () => {
    const v = verdict(note({ failChange: -0.05 }, 12), 3);
    expect(v).toMatchObject({ word: 'better', standing: 'provisional' });
  });

  it('a criteria edit voids it', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const pinned = files.criteria[0] as Revision;
    const edited: Revision = {
      mergedAt: '2026-04-20T00:00:00Z',
      author: 'p-9',
      text: pinned.text.replace('margin 2 points', 'margin 4 points'),
    };
    const n = judge({ judgingWeek: 12, firstRunAt, ...files, criteria: [pinned, edited], since: s.since });
    expect(n.forced).toEqual([REASONS.criteriaChanged]);
    expect(verdict(n, 3)).toMatchObject({ word: 'cannot tell', forced: [REASONS.criteriaChanged] });
    expect(verdict(n, 3).detail[0]).toBe('Judged numbers edited on 2026-04-20T00:00:00Z by p-9');
    expect(n.criteriaEdits).toHaveLength(1);
  });
});

describe('forced "cannot tell"', () => {
  it('no criteria merged before install: every note says "no baseline agreed before install"', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const late = files.criteria.map((r) => ({ ...r, mergedAt: '2026-03-05T00:00:00Z' }));
    const n = judge({ judgingWeek: 24, firstRunAt, criteria: late, baseline: files.baseline, since: s.since });
    expect(n.forced).toEqual([REASONS.noBaseline]);
    expect(n.verdicts).toEqual([]);
    expect(n.governingWord).toBe('cannot tell');
    const none = judge({ judgingWeek: 24, firstRunAt, criteria: [], baseline: [], since: s.since });
    expect(none.forced).toEqual([REASONS.noBaseline]);
  });

  it('no baseline merged before install: the judged numbers read "cannot tell"', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const n = judge({ judgingWeek: 24, firstRunAt, criteria: files.criteria, baseline: [], since: s.since });
    expect(n.forced).toEqual([REASONS.noBaseline]);
    expect(verdict(n, 3)).toMatchObject({ word: 'cannot tell', forced: [REASONS.noBaseline], estimate: null });
  });

  it('a baseline file that does not read counts as no baseline', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const bad = files.baseline.map((r) => ({ ...r, text: 'week,merged\n' }));
    const n = judge({ judgingWeek: 24, firstRunAt, criteria: files.criteria, baseline: bad, since: s.since });
    expect(n.forced).toEqual([REASONS.noBaseline]);
    expect(n.findings.length).toBeGreaterThan(0);
  });

  it('a typed d line voids: d is computed, never typed', () => {
    const n = note(
      { failChange: -0.05 },
      24,
      {},
      { dLine: 'number 3: 0.10 points at week 12, 0.10 points at week 24' },
    );
    expect(n.forced).toEqual([REASONS.criteriaChanged]);
    expect(verdict(n, 3).word).toBe('cannot tell');
  });

  it('the seed is part of the method: d computed with another seed does not match', () => {
    // 20 baseline weeks leave no fake install date, so d is the simulated one and moves with the seed.
    const { s, files } = setup({ failChange: -0.05, baselineWeeks: 20 });
    const n = judge({ judgingWeek: 24, firstRunAt, ...files, since: s.since, seed: DEFAULT_SEED + 1 });
    expect(n.forced).toEqual([REASONS.criteriaChanged]);
  });

  it('an other change dated inside the judged weeks', () => {
    const inside = note({ failChange: -0.05 }, 24, {}, { otherChanges: [`${dateInWeek(week0, 7)}: two hires`] });
    expect(verdict(inside, 3)).toMatchObject({ word: 'cannot tell', forced: [REASONS.otherChange] });
    expect(verdict(inside, 3).detail).toContain(`${dateInWeek(week0, 7)}: two hires`);
    // In weeks 1 to 4, or before install, it is listed but does not force.
    const early = note({ failChange: -0.05 }, 24, {}, { otherChanges: [`${dateInWeek(week0, 3)}: a re-organisation`] });
    expect(verdict(early, 3).word).toBe('better');
    // After the judged weeks (a change dated in week 30 does not touch the week-24 note).
    const after = note({ failChange: -0.05 }, 24, {}, { otherChanges: [`${dateInWeek(week0, 30)}: a big release`] });
    expect(verdict(after, 3).word).toBe('better');
  });

  it('an other change listed after install still forces later notes (the latest criteria list it)', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const pinned = files.criteria[0] as Revision;
    const listed: Revision = {
      mergedAt: '2026-06-01T00:00:00Z',
      author: 'p-2',
      text: pinned.text.replace('Other changes:', `Other changes:\n- ${dateInWeek(week0, 10)}: a hire`),
    };
    const n = judge({ judgingWeek: 24, firstRunAt, ...files, criteria: [pinned, listed], since: s.since });
    expect(n.forced).toEqual([]);
    expect(verdict(n, 3).forced).toEqual([REASONS.otherChange]);
    // The week-12 note was dated before the listing, so it is unchanged.
    const n12 = judge({
      judgingWeek: 12,
      firstRunAt,
      ...files,
      criteria: [pinned, listed],
      since: s.since,
      asOf: '2026-05-31T00:00:00Z',
    });
    expect(verdict(n12, 3).forced).toEqual([]);
  });

  it('an other change is never removed: deleting the line does not lift the forcing', () => {
    const { s, files } = setup({ failChange: -0.05 }, { otherChanges: [`${dateInWeek(week0, 8)}: a hire`] });
    const pinned = files.criteria[0] as Revision;
    const removed: Revision = {
      mergedAt: '2026-06-01T00:00:00Z',
      author: 'p-3',
      text: pinned.text.replace(`- ${dateInWeek(week0, 8)}: a hire\n`, ''),
    };
    expect(removed.text).not.toBe(pinned.text);
    const n = judge({ judgingWeek: 24, firstRunAt, ...files, criteria: [pinned, removed], since: s.since });
    expect(verdict(n, 3).forced).toEqual([REASONS.otherChange]);
    expect(n.findings.map((f) => f.message)).toContain(
      `an other change was removed and still counts: ${dateInWeek(week0, 8)}: a hire`,
    );
  });

  it('too few judged weeks', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const thin = s.since.map((r, i) => (i >= 5 && i <= 9 ? { ...r, merged: 5, revertsHotfixes: 0 } : r));
    const n = judge({ judgingWeek: 12, firstRunAt, ...files, since: thin });
    expect(verdict(n, 3)).toMatchObject({ word: 'cannot tell', forced: [REASONS.fewJudgedWeeks] });
    expect(verdict(n, 3).counts.judgedWeeks).toBe(3);
  });

  it('d exceeds the whole baseline level', () => {
    const n = note({ merged: 12, failRate: 0.01, baselineWeeks: 20 }, 24);
    expect(verdict(n, 3).forced).toContain(REASONS.dExceedsLevel);
  });

  it('number 4 under three reviewers, or with the count unknown', () => {
    const judged = { judgedNumbers: 'primary 4 down; guard 3 margin 3 points' };
    expect(verdict(note({ waitFactor: 0.5 }, 24, { reviewersInWindow: 2 }, judged), 4).forced).toEqual([
      REASONS.underThreeReviewers,
    ]);
    expect(verdict(note({ waitFactor: 0.5 }, 24, { reviewersInWindow: undefined }, judged), 4).forced).toEqual([
      REASONS.underThreeReviewers,
    ]);
  });
});

describe('number 4 and the guard', () => {
  const judged = { judgedNumbers: 'primary 4 down; guard 3 margin 3 points' };

  it('review wait halves, the fail rate holds: 4 is better, 3 is the guard', () => {
    const n = note({ waitFactor: 0.5 }, 24, {}, judged);
    expect(verdict(n, 4)).toMatchObject({ word: 'better', role: 'primary', clientControlled: true });
    expect(verdict(n, 4).estimate?.unit).toBe('%');
    expect(verdict(n, 4).estimate?.value).toBeLessThan(-30);
    expect(verdict(n, 3).role).toBe('guard');
    expect(n.governingWord).toBe('better');
  });

  it('the guard blocks "better" when the fail rate rises past its margin', () => {
    const n = note({ waitFactor: 0.5, failChange: 0.05 }, 24, {}, judged);
    expect(verdict(n, 4).word).not.toBe('better');
    expect(verdict(n, 3)).toMatchObject({ word: 'no better', worse: true });
    expect(n.governingWord).toBe('no better');
  });

  it('a forced guard blocks "better" too', () => {
    const n = note({ waitFactor: 0.5 }, 24, {}, { ...judged, otherChanges: [] });
    expect(verdict(n, 4).word).toBe('better');
    const { s, files } = setup({ waitFactor: 0.5 }, judged);
    const thin = s.since.map((r) => ({ ...r, merged: 5, revertsHotfixes: 0 }));
    const blocked = judge({ judgingWeek: 24, firstRunAt, ...files, since: thin, reviewersInWindow: 5 });
    expect(verdict(blocked, 3).forced).toContain(REASONS.fewJudgedWeeks);
    expect(verdict(blocked, 4).word).not.toBe('better');
  });

  it('number 4 "no better" never triggers a term alone', () => {
    const n = note({}, 24, {}, judged);
    expect(verdict(n, 4).word).toBe('no better');
    expect(verdict(n, 3).worse).toBe(false);
    expect(n.governingWord).toBe('cannot tell');
  });
});

describe('number 3: the worse reading is judged', () => {
  it('auto-merged small changes that never fail cannot make the rate look better', () => {
    // Since install 300 auto-merged changes a week that never fail: "all changes" halves the rate,
    // "without auto-merged" is flat. The flat reading is judged.
    const n = note({ autoMerged: 300, autoMergedFailRate: 0 }, 24);
    const v = verdict(n, 3);
    const all = v.readings.find((r) => r.reading === 'all changes');
    expect(all?.good?.lo).toBeGreaterThan(0); // alone, it would read as an improvement
    expect(v.reading).toBe('without auto-merged');
    expect(v.word).toBe('no better');
    expect(n.governingWord).toBe('no better');
  });

  it('a real improvement shows in both readings', () => {
    const v = verdict(note({ failChange: -0.05, autoMerged: 50, autoMergedFailRate: 0.05 }, 24), 3);
    expect(v.readings.map((r) => r.word)).toEqual(['better', 'better']);
    expect(v.word).toBe('better');
  });
});

describe('what the judgement ignores', () => {
  it('weeks 1 to 4 are never judged', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const a = judge({ judgingWeek: 24, firstRunAt, ...files, since: s.since });
    const spiky = s.since.map((r, i) => (i >= 1 && i <= 4 ? { ...r, revertsHotfixes: r.merged } : r));
    const b = judge({ judgingWeek: 24, firstRunAt, ...files, since: spiky });
    expect(b.verdicts).toEqual(a.verdicts);
  });

  it('an excluded week is dropped on both sides', () => {
    const excludedOrdinal = weekOrdinal(week0) + 9;
    const excluded = weekFromOrdinal(excludedOrdinal);
    const { s, files } = setup({ failChange: -0.05 }, { excludedWeeks: excluded });
    const a = judge({ judgingWeek: 24, firstRunAt, ...files, since: s.since });
    const outlier = s.since.map((r) => (r.week === excluded ? { ...r, revertsHotfixes: r.merged } : r));
    const b = judge({ judgingWeek: 24, firstRunAt, ...files, since: outlier });
    expect(b.verdicts).toEqual(a.verdicts);
    expect(verdict(a, 3).counts.judgedWeeks).toBe(19);
  });

  it('weeks after the judging week are not read', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const a = judge({ judgingWeek: 24, firstRunAt, ...files, since: s.since });
    const later = s.since.map((r, i) => (i > 24 ? { ...r, revertsHotfixes: r.merged } : r));
    expect(judge({ judgingWeek: 24, firstRunAt, ...files, since: later }).verdicts).toEqual(a.verdicts);
  });

  it('baseline rows dated after week 0 are not read as baseline', () => {
    const { s, files } = setup({ failChange: -0.05 });
    const a = judge({ judgingWeek: 24, firstRunAt, ...files, since: s.since });
    const rows: WeekRow[] = [...s.baseline];
    const extra = { ...(s.since[2] as WeekRow), revertsHotfixes: 0 };
    const baseline = files.baseline.map((r) => ({ ...r, text: renderSeriesCsv([...rows, extra]) }));
    // The d line now differs (d reads the whole file), so the criteria are recomputed for it.
    const criteria = agreedFiles([...rows, extra], {}, firstRunAt).criteria;
    const b = judge({ judgingWeek: 24, firstRunAt, criteria, baseline, since: s.since });
    expect(verdict(b, 3).counts).toEqual(verdict(a, 3).counts);
  });
});

describe('determinism', () => {
  it('the same files, series and seed give the same note', () => {
    const { s, files } = setup(
      { failChange: -0.03, waitFactor: 0.7 },
      { judgedNumbers: 'primary 4 down; guard 3 margin 3 points' },
    );
    const input = { judgingWeek: 24, firstRunAt, ...files, since: s.since, reviewersInWindow: 4 };
    expect(judge(input)).toEqual(judge(input));
    expect(JSON.stringify(judge(input))).toBe(JSON.stringify(judge(structuredClone(input))));
  });
});

describe('the criteria check before merge', () => {
  it('passes for the computed d line and names the expected one otherwise', () => {
    const { s, files } = setup({});
    const parsed = parseCriteria((files.criteria[0] as Revision).text);
    if (!parsed.ok) throw new Error('fixture');
    expect(checkDLine(parsed.criteria, s.baseline)).toBeNull();
    const typed = parseCriteria(criteriaText({ dLine: 'number 3: 1 point' }));
    if (!typed.ok) throw new Error('fixture');
    expect(checkDLine(typed.criteria, s.baseline)).toBe(parsed.criteria.dLine);
  });
});

describe('the terms of a note (P8)', () => {
  it('"no better" credits the last month', () => {
    const n = note({ failChange: 0.06 }, 12);
    expect(n.governingWord).toBe('no better');
    expect(noteTerms(n, {}).outcome.kind).toBe('credit last month, free exit');
  });

  it('"cannot tell" credits only when an agreed plain fact fails; the reference comes from the constants', () => {
    const n = note({ baselineWeeks: 8 }, 12);
    expect(n.governingWord).toBe('cannot tell');
    const good = {
      revertsInJudgedWeeks: 10,
      monthlySpend: [{ month: '2026-04', amount: 470 }],
      exitChecks: { done: 4, total: 4 },
    };
    expect(noteTerms(n, good).outcome.kind).toBe('no credit');
    expect(noteTerms(n, { ...good, monthlySpend: [{ month: '2026-04', amount: 490 }] }).outcome.kind).toBe('credit');
  });

  it('a blank term: "no term agreed"', () => {
    const n = note({ failChange: 0.06 }, 12, {}, { terms: { ifNoBetter: '', ifCannotTell: 'x' } });
    expect(n.termsAgreed).toBe(false);
    expect(noteTerms(n, {}).outcome.kind).toBe('no term agreed');
  });

  it('governing word table', () => {
    const v = (number: 3 | 4, word: NumberVerdict['word'], worse = false) => ({ number, word, worse }) as NumberVerdict;
    const p3 = {
      primary: { number: 3 as const, direction: 'down' as const },
      guard: { number: 3 as const, marginPoints: 2 },
    };
    const p4 = {
      primary: { number: 4 as const, direction: 'down' as const },
      guard: { number: 3 as const, marginPoints: 2 },
    };
    const g = { primary: null, guard: { number: 3 as const, marginPoints: 2 } };
    expect(governingWord(p3, [v(3, 'no better')])).toBe('no better');
    expect(governingWord(p3, [v(3, 'better')])).toBe('better');
    expect(governingWord(p4, [v(3, 'no better'), v(4, 'better')])).toBe('better');
    expect(governingWord(p4, [v(3, 'no better'), v(4, 'no better')])).toBe('cannot tell');
    expect(governingWord(p4, [v(3, 'no better', true), v(4, 'cannot tell')])).toBe('no better');
    expect(governingWord(g, [v(3, 'better')])).toBe('cannot tell');
    expect(governingWord(g, [v(3, 'no better', true)])).toBe('no better');
    expect(governingWord({ primary: null, guard: null }, [])).toBe('cannot tell');
    expect(governingWord(null, [])).toBe('cannot tell');
  });

  it('the season caveat holds below a year of baseline', () => {
    expect(note({ baselineWeeks: 30 }, 12).seasonCaveat).toBe(true);
    expect(note({ baselineWeeks: 52 }, 12).seasonCaveat).toBe(false);
  });
});
