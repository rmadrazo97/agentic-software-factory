import { describe, expect, it } from 'vitest';
import { checkPlainFacts, type PlainFact, parsePlainFact, termOutcome } from './facts.js';

const facts = ['reverts at most 3', 'monthly spend at most 120% of reference', 'exit checks done'].map(
  (l) => parsePlainFact(l) as PlainFact,
);

describe('plain facts (P8: at "cannot tell", a credit only if an agreed plain fact fails)', () => {
  it('parses the three kinds and nothing else', () => {
    expect(facts.map((f) => f.kind)).toEqual(['reverts', 'spend', 'exit-checks']);
    expect(parsePlainFact('Reverts  at most 3')).toMatchObject({ kind: 'reverts', atMost: 3 });
    expect(parsePlainFact('monthly spend at most 99.5% of reference')).toMatchObject({
      atMostPercentOfReference: 99.5,
    });
    expect(parsePlainFact('reverts at most a few')).toBeNull();
    expect(parsePlainFact('the team is happy')).toBeNull();
  });

  it('every fact holds', () => {
    const r = checkPlainFacts(facts, {
      revertsInJudgedWeeks: 3,
      referenceMonthlySpend: 400,
      monthlySpend: [
        { month: '2026-04', amount: 300 },
        { month: '2026-05', amount: 480 },
      ],
      exitChecks: { done: 4, total: 4 },
    });
    expect(r.map((c) => c.result)).toEqual(['holds', 'holds', 'holds']);
    expect(r[1]?.observed).toBe('highest month 2026-05: 480 against a limit of 480');
  });

  it('each fact can fail', () => {
    const r = checkPlainFacts(facts, {
      revertsInJudgedWeeks: 4,
      referenceMonthlySpend: 400,
      monthlySpend: [{ month: '2026-04', amount: 481 }],
      exitChecks: { done: 3, total: 4 },
    });
    expect(r.map((c) => c.result)).toEqual(['fails', 'fails', 'fails']);
  });

  it('a fact we cannot measure is not measured, and counts as failed', () => {
    const r = checkPlainFacts(facts, {});
    expect(r.map((c) => c.result)).toEqual(['not measured', 'not measured', 'not measured']);
    const t = termOutcome({ word: 'cannot tell', termsAgreed: true, facts: r });
    expect(t.kind).toBe('credit');
  });
});

describe('the terms', () => {
  const holds = checkPlainFacts(facts.slice(0, 1), { revertsInJudgedWeeks: 0 });
  const fails = checkPlainFacts(facts.slice(0, 1), { revertsInJudgedWeeks: 9 });

  it.each([
    ['better', true, holds, 'nothing'],
    ['no better', true, holds, 'credit last month, free exit'],
    ['cannot tell', true, holds, 'no credit'],
    ['cannot tell', true, fails, 'credit'],
    ['cannot tell', true, [], 'no credit'],
    ['no better', false, holds, 'no term agreed'],
    ['cannot tell', false, fails, 'no term agreed'],
  ] as const)('%s, terms agreed %s → %s', (word, termsAgreed, f, kind) => {
    expect(termOutcome({ word, termsAgreed, facts: f }).kind).toBe(kind as string);
  });
});
