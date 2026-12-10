// Issue #63: the re-triage after an answer gets every answered round as settled decisions, and the
// core triage skill names the fixed headings the service writes.
import { corePack } from '@asf/pack-core';
import { describe, expect, it } from 'vitest';
import { answersTail, QUESTION_ROUNDS_MAX, roundsUsedLine, SETTLED_HEADING } from '../intake/triage.js';
import { answerRounds } from './answers.js';

const at = (m: number) => new Date(Date.UTC(2026, 11, 10, 12, m));

describe('answerRounds (issue #63)', () => {
  it('pairs each draft with questions with the answers posted before the next draft, oldest first', () => {
    const rounds = answerRounds(
      [
        { at: at(10), questions: ['Keep the credit?'] },
        { at: at(0), questions: ['Draft the AGENTS.md text?', 'Old slugs?'] },
      ],
      [
        { createdAt: at(5), text: '1. Yes 2. Redirect them' },
        { createdAt: at(12), text: 'Remove the credit' },
        { createdAt: at(1), text: 'And keep the release URLs' },
      ],
    );
    expect(rounds).toEqual([
      {
        questions: ['Draft the AGENTS.md text?', 'Old slugs?'],
        answer: 'And keep the release URLs\n\n1. Yes 2. Redirect them',
      },
      { questions: ['Keep the credit?'], answer: 'Remove the credit' },
    ]);
  });

  it('leaves out a draft with no questions and one nobody answered', () => {
    expect(
      answerRounds(
        [
          { at: at(0), questions: [] },
          { at: at(5), questions: ['Which pages?'] },
          { at: at(9), questions: ['Colour?'] },
        ],
        [{ createdAt: at(2), text: 'Said before any question' }],
      ),
    ).toEqual([]);
  });
});

describe('answersTail (issue #63)', () => {
  const r1 = { questions: ['Draft the rule text?', 'Old slugs?'], answer: '1. Yes\n2. Redirect map only' };
  const r2 = { questions: ['Is that still the plan?'], answer: 'Yes, final.' };

  it('lists every round, numbered, under the settled heading, with the rounds used', () => {
    const t = answersTail([r1, r2], 8000);
    expect(t).toBe(
      `\n\n---\n${SETTLED_HEADING}\n` +
        'Round 1 questions:\n1. Draft the rule text?\n2. Old slugs?\nRound 1 answer:\n1. Yes\n2. Redirect map only\n\n' +
        'Round 2 questions:\n1. Is that still the plan?\nRound 2 answer:\nYes, final.' +
        `\n---\n${roundsUsedLine(2)}`,
    );
    expect(roundsUsedLine(2)).toBe(`Question rounds used: 2 of ${QUESTION_ROUNDS_MAX}.`);
    expect(QUESTION_ROUNDS_MAX).toBe(2);
  });

  it('too long: drops the oldest rounds first, then cuts the newest answer, never past the limit', () => {
    const long = { questions: ['Q?'], answer: 'a'.repeat(500) };
    const three = [long, long, { questions: ['Last?'], answer: 'newest' }];
    const t = answersTail(three, 400);
    expect(t.length).toBeLessThanOrEqual(400);
    expect(t).toContain('(Rounds 1 to 2 left out for length.)');
    expect(t).toContain('Round 3 answer:\nnewest');
    expect(t).toContain(roundsUsedLine(3));
    const cut = answersTail([{ questions: ['Q?'], answer: 'b'.repeat(1000) }], 300);
    expect(cut.length).toBe(300);
    expect(cut).toContain('Round 1 answer:\nbbb');
    expect(cut.endsWith(roundsUsedLine(1))).toBe(true);
  });
});

describe('the core triage skill names what the service writes (issue #63)', () => {
  const kit = corePack.kitText.triage;
  it('the heading, the rounds line and the cap', () => {
    expect(kit).toContain(SETTLED_HEADING);
    expect(kit).toContain('Question rounds used: N of 2.');
    expect(QUESTION_ROUNDS_MAX).toBe(2);
    expect(kit).toContain('When the line says 2 or more rounds are used ("2 of 2", "3 of 2")');
    expect(kit).toMatch(/Do not ask it again, ask to confirm it, or ask whether it is still the plan/);
    expect(kit).toMatch(/as an assumption in the intent/);
  });
});
