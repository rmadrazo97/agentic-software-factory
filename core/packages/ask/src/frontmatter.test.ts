import { describe, expect, it } from 'vitest';
import { isOverdue, parseInstant, readFrontmatter } from './frontmatter.js';

const NOW = new Date('2026-12-01T12:00:00Z');
const fm = (body: string) => readFrontmatter(`---\n${body}\n---\n# T\n`);

describe('parseInstant', () => {
  it.each([
    ['2026-03-01', '2026-03-01T00:00:00.000Z'],
    ['"2026-03-01"', '2026-03-01T00:00:00.000Z'],
    ['2026-03-01T10:00:00Z', '2026-03-01T10:00:00.000Z'],
    ['2026-03-01T10:00:00+02:00', '2026-03-01T08:00:00.000Z'],
    ['2026-03-01 10:00Z', '2026-03-01T10:00:00.000Z'],
  ])('%s', (raw, iso) => {
    expect(parseInstant(raw)?.toISOString()).toBe(iso);
  });

  it.each(['2026-02-30', '2026-03-01T10:00:00', 'next year', '2026-13-01', '', '2026-03-01T25:00Z', '1 March 2026'])(
    'unreadable: %s',
    (raw) => {
      expect(parseInstant(raw)).toBeNull();
    },
  );
});

describe('readFrontmatter and overdue', () => {
  it('no block: neither key, not overdue', () => {
    const f = readFrontmatter('# Title\nstale_after: 2020-01-01\n');
    expect(f).toEqual({ source: null, staleAfter: { kind: 'absent' } });
    expect(isOverdue(f, NOW)).toBe(false);
  });

  it('a past stale_after is overdue; a future one is not', () => {
    expect(isOverdue(fm('stale_after: 2026-03-01'), NOW)).toBe(true);
    expect(isOverdue(fm('stale_after: 2027-01-01'), NOW)).toBe(false);
    expect(isOverdue(fm('stale_after: 2026-12-01T12:00:00Z'), NOW)).toBe(true);
  });

  it('an unreadable or repeated stale_after is overdue (design)', () => {
    expect(isOverdue(fm('stale_after: soon'), NOW)).toBe(true);
    expect(isOverdue(fm('stale_after: 2027-01-01\nstale_after: 2028-01-01'), NOW)).toBe(true);
    expect(isOverdue(fm('stale_after:'), NOW)).toBe(true);
  });

  it('source is a full lower-case SHA or nothing', () => {
    expect(fm(`source: ${'A'.repeat(40)}`).source).toBe('a'.repeat(40));
    expect(fm('source: abc123').source).toBeNull();
    expect(fm(`source: "${'b'.repeat(64)}"`).source).toBe('b'.repeat(64));
  });

  it('an unclosed block reads as no block', () => {
    expect(readFrontmatter('---\nstale_after: 2020-01-01\n# Title\n').staleAfter).toEqual({ kind: 'absent' });
  });
});
