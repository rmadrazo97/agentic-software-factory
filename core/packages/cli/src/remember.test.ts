// What `factory status <key>` says of the notes: one line for what the plan was made with, one for what
// is remembered, and nothing from an older service.
import { describe, expect, it } from 'vitest';
import { renderItemHeader } from './render.js';
import { itemStatus } from './testing/fixtures.js';

const NOW = new Date('2026-12-13T12:00:00Z');
const COMMIT = 'a'.repeat(40);

describe('status of one item: the notes', () => {
  it('says what the plan knew, in one line', () => {
    const s = { ...itemStatus({}), knew: { commit: COMMIT, notes: 1, recent: 2, leftOut: { 'no-room': 3 } } };
    expect(renderItemHeader(s, NOW)).toContain(
      '\nknew: 1 note and 2 recent ones at aaaaaaaaaaaa (left out: 3 no-room)',
    );
  });

  it.each([
    [1, 'when-merged', 'will remember: 1 answer, when the change is merged'],
    [2, 'remembered', 'remembered: 2 answers'],
    [2, 'not-merged', 'not remembered: 2 answers'],
  ] as const)('%s %s', (count, state, text) => {
    expect(renderItemHeader({ ...itemStatus({}), remembers: { count, state } }, NOW)).toContain(`\n${text}`);
  });

  it('says when a step’s changes to the factory’s own notes were taken back', () => {
    const says = (n: number) => renderItemHeader({ ...itemStatus({}), notesPutBack: n }, NOW);
    expect(says(1)).toContain("\nnotes: 1 change to the factory's own notes");
    expect(says(2)).toContain("\nnotes: 2 changes to the factory's own notes");
  });

  it('says nothing of either when there is nothing to say', () => {
    expect(renderItemHeader(itemStatus({}), NOW)).not.toMatch(/knew|remember/);
  });
});
