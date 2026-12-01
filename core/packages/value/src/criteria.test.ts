import { describe, expect, it } from 'vitest';
import {
  criteriaVoided,
  parseCriteria,
  parseExcludedWeeks,
  parseJudgedNumbers,
  pinFile,
  pinnedLines,
  type Revision,
} from './criteria.js';
import { renderCriteriaTemplate } from './render.js';
import { criteriaText } from './testing/synthetic.js';

describe('criteria.md loader', () => {
  it('reads a filled file', () => {
    const r = parseCriteria(
      criteriaText({
        judgedNumbers: 'primary 4 down; guard 3 margin 1.5 points',
        dLine: 'number 3: 4.10 points at week 12',
        excludedWeeks: '2026-W52 to 2027-W01, 2026-W30',
        otherChanges: ['2026-10-12: two   hires'],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.findings).toEqual([]);
    expect(r.criteria).toMatchObject({
      outcome: 'Fewer broken releases, so the team ships on Fridays',
      judged: { primary: { number: 4, direction: 'down' }, guard: { number: 3, marginPoints: 1.5 } },
      dLine: 'number 3: 4.10 points at week 12',
      excludedWeeks: ['2026-W30', '2026-W52', '2026-W53', '2027-W01'],
      otherChanges: [{ date: '2026-10-12', text: 'two hires' }],
      terms: {
        ifNoBetter: 'The last month is credited and exit is free.',
        ifCannotTell: 'A credit only if an agreed plain fact fails.',
      },
    });
    expect(r.criteria.plainFacts.map((f) => f.kind)).toEqual(['reverts', 'spend', 'exit-checks']);
    expect(r.criteria.constants['reference monthly spend']).toBe('400 USD');
  });

  it('reads the onboarding template, with warnings for its blanks', () => {
    const r = parseCriteria(
      renderCriteriaTemplate({ app: 'shop', judgedNumbers: 'primary 3 down; guard 3 margin 2 points', dLine: 'x' }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const messages = r.findings.map((f) => `${f.severity}: ${f.message}`);
    expect(messages).toContain('warning: a term line is blank: every note prints "no term agreed"');
    expect(messages).toContain('warning: no plain fact agreed: at "cannot tell" no credit can be due');
    expect(messages).toContain('warning: constant "hourly rate" is not entered');
    expect(r.criteria.terms).toEqual({ ifNoBetter: '', ifCannotTell: '' });
  });

  it.each([
    [
      'primary 3 down; guard 3 margin 2 points',
      { primary: { number: 3, direction: 'down' }, guard: { number: 3, marginPoints: 2 } },
    ],
    [
      'Primary 4 DOWN ;  guard 3 margin 0.5 point',
      { primary: { number: 4, direction: 'down' }, guard: { number: 3, marginPoints: 0.5 } },
    ],
    ['guard 3 margin 2 points', { primary: null, guard: { number: 3, marginPoints: 2 } }],
    ['none', { primary: null, guard: null }],
  ])('judged numbers: "%s"', (text, expected) => {
    expect(parseJudgedNumbers(text)).toEqual(expected);
  });

  it.each([
    ['primary 4 down', /always the guard/],
    ['primary 7 down; guard 3 margin 2 points', /cannot read/],
    ['primary 3 down; primary 4 down; guard 3 margin 2 points', /two primaries/],
    ['primary 3 down; guard 4 margin 2 points', /cannot read/],
    ['primary 3 down; guard 3 margin 0 points', /above zero/],
    ['primary 3 sideways; guard 3 margin 2 points', /cannot read/],
  ])('judged numbers refuse "%s"', (text, message) => {
    expect(parseJudgedNumbers(text)).toMatch(message);
  });

  it('excluded weeks: lists, ranges and refusals', () => {
    expect(parseExcludedWeeks('none')).toEqual([]);
    expect(parseExcludedWeeks('2026-W01, 2026-W01')).toEqual(['2026-W01']);
    expect(parseExcludedWeeks('2026-W02 to 2026-W01')).toMatch(/backwards/);
    expect(parseExcludedWeeks('christmas')).toMatch(/not an ISO week/);
    expect(parseExcludedWeeks('2020-W01 to 2026-W01')).toMatch(/two years/);
  });

  it.each([
    ['an unknown line', (t: string) => `${t}\nSpeed: much faster\n`, /unknown line/],
    ['a missing Outcome', (t: string) => t.replace(/^Outcome:.*$/m, ''), /missing "Outcome:"/],
    ['a blank Outcome', (t: string) => t.replace(/^Outcome:.*$/m, 'Outcome:'), /"Outcome" is blank/],
    ['a repeated line', (t: string) => `${t}\nOutcome: again\n`, /appears twice/],
    [
      'a bad other change',
      (t: string) => t.replace('Other changes:', 'Other changes:\n- last spring: a hire'),
      /YYYY-MM-DD/,
    ],
    [
      'an unknown plain fact',
      (t: string) => t.replace('Plain facts:', 'Plain facts:\n- it feels faster'),
      /a plain fact reads/,
    ],
    ['an unknown term', (t: string) => t.replace('Terms:', 'Terms:\n- If better: a bonus'), /a term reads/],
    ['a list item outside a list', (t: string) => `- stray\n${t}`, /outside a list/],
  ])('refuses %s', (_name, edit, message) => {
    const r = parseCriteria(edit(criteriaText({})));
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.message).join('\n')).toMatch(message);
  });
});

describe('pinning at install and the void rule', () => {
  const firstRunAt = '2026-03-04T10:00:00Z';
  const v1 = criteriaText({ dLine: 'number 3: 4.10 points at week 12' });
  const rev = (mergedAt: string, text: string, author = 'p-1'): Revision => ({ mergedAt, author, text });

  it('the version merged before the first run row is pinned', () => {
    const pin = pinFile([rev('2026-03-01T00:00:00Z', 'old'), rev('2026-03-03T00:00:00Z', v1)], firstRunAt);
    expect(pin.status).toBe('agreed');
    if (pin.status === 'agreed') expect(pin.pinned.text).toBe(v1);
  });

  it('never merged before install: not agreed', () => {
    expect(pinFile([], firstRunAt)).toEqual({ status: 'not agreed' });
    expect(pinFile([rev('2026-03-04T10:00:00Z', v1)], firstRunAt)).toEqual({ status: 'not agreed' });
  });

  it('edits to constants, terms, facts and other changes are printed and do not void', () => {
    const later = v1
      .replace('- seats: 5', '- seats: 6')
      .replace('Other changes:', 'Other changes:\n- 2026-05-01: re-organisation')
      .replace('reverts at most 40', 'reverts at most 30');
    const pin = pinFile([rev('2026-03-03T00:00:00Z', v1), rev('2026-04-01T00:00:00Z', later, 'p-2')], firstRunAt);
    expect(pin.status === 'agreed' && pin.edits).toEqual([
      { mergedAt: '2026-04-01T00:00:00Z', author: 'p-2', changedPinnedLines: [], voids: false },
    ]);
    expect(criteriaVoided(pin)).toBe(false);
    expect(pin.status === 'agreed' && pin.current.text).toBe(later);
  });

  it.each([
    ['Outcome', v1.replace('ships on Fridays', 'ships faster')],
    ['Judged numbers', v1.replace('margin 2 points', 'margin 5 points')],
    ['Smallest detectable change', v1.replace('4.10 points', '2.00 points')],
  ])('an edit to %s voids the verdict', (key, edited) => {
    const pin = pinFile([rev('2026-03-03T00:00:00Z', v1), rev('2026-04-01T00:00:00Z', edited, 'p-2')], firstRunAt);
    expect(criteriaVoided(pin)).toBe(true);
    expect(pin.status === 'agreed' && pin.edits[0]?.changedPinnedLines).toEqual([key]);
  });

  it('whitespace alone is not an edit', () => {
    const pin = pinFile(
      [
        rev('2026-03-03T00:00:00Z', v1),
        rev('2026-04-01T00:00:00Z', v1.replace('Outcome: Fewer', 'Outcome:   Fewer  ')),
      ],
      firstRunAt,
    );
    expect(criteriaVoided(pin)).toBe(false);
  });

  it('voiding is for good: putting the line back does not restore the verdict', () => {
    const edited = v1.replace('ships on Fridays', 'ships faster');
    const pin = pinFile(
      [rev('2026-03-03T00:00:00Z', v1), rev('2026-04-01T00:00:00Z', edited), rev('2026-04-02T00:00:00Z', v1)],
      firstRunAt,
    );
    expect(criteriaVoided(pin)).toBe(true);
  });

  it('an edit merged after the note date does not alter that note', () => {
    const edited = v1.replace('ships on Fridays', 'ships faster');
    const revs = [rev('2026-03-03T00:00:00Z', v1), rev('2026-06-01T00:00:00Z', edited)];
    expect(criteriaVoided(pinFile(revs, firstRunAt, '2026-05-31T00:00:00Z'))).toBe(false);
    expect(criteriaVoided(pinFile(revs, firstRunAt, '2026-06-02T00:00:00Z'))).toBe(true);
  });

  it('reads the pinned lines by key, not position', () => {
    expect(pinnedLines('Judged numbers: none\nOutcome:  a  b ')).toEqual({
      Outcome: 'a b',
      'Judged numbers': 'none',
      'Smallest detectable change': null,
    });
  });
});
