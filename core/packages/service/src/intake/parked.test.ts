// The parked-question texts (plan-v0.3 §3.1, invariant 21): pure parsing and answer resolution.
import { mask, SpecInputSchema, STEP_LIMITS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { maskCapped, parseParkedQuestions, resolveAnswers } from './parked.js';

const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const QUESTIONS = [
  { text: 'Which format?', recommended: 'JSON' },
  { text: 'Keep the old flag?', recommended: 'Yes, as an alias' },
  { text: 'Where do docs go?', recommended: 'docs/export.md' },
];

describe('parseParkedQuestions', () => {
  it('reads the array form and the object form', () => {
    expect(parseParkedQuestions(JSON.stringify(QUESTIONS))).toEqual(QUESTIONS);
    expect(parseParkedQuestions(JSON.stringify({ questions: QUESTIONS }))).toEqual(QUESTIONS);
  });

  it('fails closed on anything else: absent, not JSON, empty, six questions, extra fields', () => {
    expect(parseParkedQuestions(null)).toBeNull();
    expect(parseParkedQuestions('not json')).toBeNull();
    expect(parseParkedQuestions('[]')).toBeNull();
    const six = Array.from({ length: STEP_LIMITS.questionsMax + 1 }, () => QUESTIONS[0]);
    expect(parseParkedQuestions(JSON.stringify(six))).toBeNull();
    expect(parseParkedQuestions(JSON.stringify([{ ...QUESTIONS[0], extra: 1 }]))).toBeNull();
    expect(parseParkedQuestions(JSON.stringify({ questions: QUESTIONS, more: true }))).toBeNull();
  });
});

describe('resolveAnswers (every open question, exactly once)', () => {
  it('resolves texts and recommended answers into the spec step input shape, masked', () => {
    const out = resolveAnswers(
      QUESTIONS,
      [
        { n: 3, recommended: true },
        { n: 1, text: `CSV, key ${SECRET}` },
        { n: 2, recommended: true },
      ],
      mask,
    );
    expect(out).toEqual([
      { n: 1, question: 'Which format?', answer: expect.stringContaining('CSV') },
      { n: 2, question: 'Keep the old flag?', answer: 'Yes, as an alias' },
      { n: 3, question: 'Where do docs go?', answer: 'docs/export.md' },
    ]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(SpecInputSchema.shape.answers.parse(out)).toEqual(out);
  });

  it('refuses a missing, repeated or out-of-range question', () => {
    const r = { recommended: true } as const;
    expect(
      resolveAnswers(
        QUESTIONS,
        [
          { n: 1, ...r },
          { n: 2, ...r },
        ],
        mask,
      ),
    ).toBeNull();
    expect(
      resolveAnswers(
        QUESTIONS,
        [
          { n: 1, ...r },
          { n: 1, ...r },
          { n: 2, ...r },
        ],
        mask,
      ),
    ).toBeNull();
    expect(
      resolveAnswers(
        QUESTIONS,
        [
          { n: 1, ...r },
          { n: 2, ...r },
          { n: 4, ...r },
        ],
        mask,
      ),
    ).toBeNull();
    expect(
      resolveAnswers(
        QUESTIONS,
        [
          { n: 1, ...r },
          { n: 2, ...r },
          { n: 3, ...r },
          { n: 4, ...r },
        ],
        mask,
      ),
    ).toBeNull();
  });
});

describe('maskCapped', () => {
  it('caps at the limit in UTF-16 units and is never empty', () => {
    const long = '😀'.repeat(STEP_LIMITS.answer);
    const out = maskCapped(mask, long, STEP_LIMITS.answer);
    expect(out.length).toBeLessThanOrEqual(STEP_LIMITS.answer);
    expect(out.endsWith('…')).toBe(true);
    expect(maskCapped(() => '', 'x', 10)).toBe('-');
    expect(maskCapped(mask, 'short', 10)).toBe('short');
  });
});
