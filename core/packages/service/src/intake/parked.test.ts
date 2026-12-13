// The parked-question texts (plan-v0.3 §3.1, invariant 21): pure parsing and answer resolution.
import { MASK_RULES, mask, SpecInputSchema, STEP_LIMITS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  maskCapped,
  NO_ANSWER,
  parseParkedQuestions,
  resolveAnswers,
  suggestedAnswer,
  suggestedAnswers,
} from './parked.js';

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

describe('suggestedAnswer (the trailing [...] of a question)', () => {
  it('splits as the console does (its cases)', () => {
    const q = "Should this wait until GH-92 is merged, or can it be built on GH-92's branch?";
    const a = 'Wait for GH-92 to merge, then build on main';
    expect(suggestedAnswer(`${q} [${a}]`)).toBe(a);
    expect(suggestedAnswer('Dark theme?')).toBeNull();
    expect(suggestedAnswer('Use [x] or [y]? [y]')).toBe('y');
  });

  it('empty brackets, nested brackets, brackets alone or not at the end suggest nothing', () => {
    for (const q of ['Which? []', 'Which? [ ]', 'Which? [a [b]]', '[JSON]', 'Which [one] then?']) {
      expect([q, suggestedAnswer(q)]).toEqual([q, null]);
    }
  });

  it('a value that was masked away is no suggestion', () => {
    for (const value of ['ops@example.com', '4111 1111 1111 1111', '+1 415 555 0100', SECRET]) {
      const q = mask(`Who gets it? ${value}`);
      expect([q, q.endsWith(']'), suggestedAnswer(q)]).toEqual([q, true, null]);
      expect(suggestedAnswer(mask(`Who gets it? [${value}]`))).toBeNull();
    }
    expect(suggestedAnswer('Who gets it? [masked]')).toBeNull();
    expect(suggestedAnswer('How to tell them? [by email]')).toBe('by email');
  });

  it('knows the token of every mask rule that replaces by a function', () => {
    // The set reads the other rules' tokens from the table. A new rule here needs a sample, and its token in the set.
    const samples: Record<string, string> = {
      'authorization-header': 'authorization: abcdef123456',
      'bearer-value': 'bearer abcdef123456',
      'card-number': '4111 1111 1111 1111',
    };
    const rules = MASK_RULES.filter((r) => typeof r.replace === 'function').map((r) => r.name);
    expect(rules.sort()).toEqual(Object.keys(samples).sort());
    for (const [name, sample] of Object.entries(samples)) {
      const q = mask(`Which one? ${sample}`);
      expect([name, q.endsWith(']'), suggestedAnswer(q)]).toEqual([name, true, null]);
    }
  });
});

describe('suggestedAnswers (a plain accept)', () => {
  it('answers every question in the shape of an adjust: the suggestion, else no answer given', () => {
    const a = suggestedAnswers(['Which format? [JSON]', 'Keep the header?'], mask);
    expect(JSON.parse(a?.maskedAnswersJson ?? '')).toEqual([
      { n: 1, question: 'Which format? [JSON]', answer: 'JSON' },
      { n: 2, question: 'Keep the header?', answer: NO_ANSWER },
    ]);
    expect(parseParkedQuestions(a?.maskedQuestionsJson ?? null)).toHaveLength(2);
    expect(a?.count).toBe(2);
    expect(NO_ANSWER).toBe('No answer given: use your judgement.');
  });

  it('no question: nothing to store', () => {
    expect(suggestedAnswers([], mask)).toBeNull();
  });
});
