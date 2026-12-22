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
    [1, 'waiting', 'will remember: 1 answer, when its notes pull request is merged'],
  ] as const)('%s %s', (count, state, text) => {
    expect(renderItemHeader({ ...itemStatus({}), remembers: { count, state } }, NOW)).toContain(`\n${text}`);
  });

  it('says when a step’s changes to the factory’s own notes were taken back', () => {
    const says = (n: number) => renderItemHeader({ ...itemStatus({}), notesPutBack: n }, NOW);
    expect(says(1)).toContain("\nnotes: 1 change to the factory's own notes");
    expect(says(2)).toContain("\nnotes: 2 changes to the factory's own notes");
  });

  const row = (data: Record<string, unknown>, id = 1) => ({
    id,
    at: '2026-12-13T11:00:00.000Z',
    event: 'notes.given' as const,
    decision: 'info' as const,
    reason: null,
    actor: 'service',
    runId: null,
    stepId: null,
    data,
  });

  it.each([
    [
      { commit: COMMIT, given: 3, recent: 1, summarised: 2, characters: 7900 },
      'notes: 4 given (1 recent), 2 summarised at aaaaaaaaaaaa',
    ],
    [
      { commit: COMMIT, given: 2, recent: 0, characters: 90, leftOut: { denied: 1 } },
      'notes: 2 given (0 recent) at aaaaaaaaaaaa (left out: 1 denied)',
    ],
    [{ commit: COMMIT, given: 0, recent: 0, characters: 0 }, 'notes: none in this app yet'],
    [
      { commit: COMMIT, given: 0, recent: 0, characters: 0, leftOut: { denied: 2 } },
      'notes: none given at aaaaaaaaaaaa (left out: 2 denied)',
    ],
    [
      {
        commit: COMMIT,
        given: 1,
        recent: 0,
        characters: 900,
        related: [
          { app: 'api', commit: COMMIT, given: 1, summarised: 1, characters: 500 },
          { app: 'site', commit: COMMIT, given: 0, characters: 0 },
        ],
      },
      'notes: 1 given (0 recent) + 2 from linked apps at aaaaaaaaaaaa',
    ],
    [
      {
        commit: COMMIT,
        given: 0,
        recent: 0,
        characters: 300,
        related: [
          { app: 'api', commit: COMMIT, given: 2, characters: 300 },
          { app: 'site', off: 'withheld' },
        ],
      },
      "notes: none of this app's + 2 from linked apps (linked: site withheld) at aaaaaaaaaaaa",
    ],
    [{ off: 'withheld' }, 'notes: withheld (public issue repo)'],
    [{ off: 'no-place' }, 'notes: off (the pinned pack has no place for them)'],
    [{ off: 'unreadable' }, 'notes: unreadable'],
  ])('says per request what the notes did: %j', (data, text) => {
    const knew = 'commit' in data ? { commit: COMMIT, notes: data.given, recent: data.recent } : undefined;
    const s = { ...itemStatus({}), ...(knew ? { knew } : {}), events: [row(data)] };
    const out = renderItemHeader(s, NOW);
    expect(out).toContain(`\n${text}`);
    expect(out.match(/\nnotes: /gu)).toHaveLength(1);
  });

  it('only the newest plan’s row: a stale one, or one it cannot read, leaves `knew` to say it', () => {
    const knew = { commit: COMMIT, notes: 1, recent: 0 };
    const two = { ...itemStatus({}), events: [row({ off: 'unreadable' }, 1), row({ off: 'withheld' }, 2)] };
    expect(renderItemHeader(two, NOW)).toContain('\nnotes: withheld (public issue repo)');
    // A newer plan knew notes: an `off` row on this page is an older plan's.
    const stale = renderItemHeader({ ...two, knew }, NOW);
    expect(stale).toContain('\nknew: 1 note and 0 recent ones');
    expect(stale).not.toContain('notes:');
    const older = { commit: 'b'.repeat(40), given: 4, recent: 0, characters: 9 };
    expect(renderItemHeader({ ...itemStatus({}), knew, events: [row(older)] }, NOW)).not.toContain('notes:');
    const odd = { ...itemStatus({}), knew, events: [row({ off: 'later' })] };
    expect(renderItemHeader(odd, NOW)).toContain('\nknew: 1 note and 0 recent ones');
    expect(renderItemHeader(odd, NOW)).not.toContain('notes:');
  });

  it('says nothing of either when there is nothing to say', () => {
    expect(renderItemHeader(itemStatus({}), NOW)).not.toMatch(/knew|remember/);
  });
});
