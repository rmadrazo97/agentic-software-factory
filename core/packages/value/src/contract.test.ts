// The package imports no workspace package at run time (the client's CI reruns it alone), so the
// shared words are pinned here against `@asf/api` (a dev dependency): the `value.note` event and
// `DigestView.valueNote` carry `VALUE_VERDICTS`, which must be this package's `WORDS`.
import { DigestValueNoteSchema, VALUE_NOTE_EVERY_WEEKS, VALUE_VERDICTS, ValueNoteDataSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { NOTE_EVERY_WEEKS, WORDS } from './types.js';

describe('the value contract in @asf/api', () => {
  it('has the same three words, in the table order', () => {
    expect([...VALUE_VERDICTS]).toEqual([...WORDS]);
    expect(VALUE_NOTE_EVERY_WEEKS).toBe(NOTE_EVERY_WEEKS);
  });

  it('the value.note data: counts and words only, weeks 12, 24, then every 12', () => {
    const note = {
      app: 'shop',
      week: 24,
      path: '.factory/value/week-24.md',
      prUrl: 'https://github.com/acme/shop/pull/7',
      governing: 'better',
      words: [{ number: 3, word: 'better', standing: 'binding' }],
    };
    expect(ValueNoteDataSchema.safeParse(note).success).toBe(true);
    expect(ValueNoteDataSchema.safeParse({ ...note, week: 18 }).success).toBe(false);
    expect(ValueNoteDataSchema.safeParse({ ...note, author: 'alice' }).success).toBe(false);
    expect(
      DigestValueNoteSchema.safeParse({ app: 'shop', week: 12, governing: 'cannot tell', prUrl: note.prUrl }).success,
    ).toBe(true);
  });
});
