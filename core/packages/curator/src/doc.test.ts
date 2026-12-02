import { describe, expect, it } from 'vitest';
import { bodyLineNumbers, isOverdue, parseDoc, parseInstant } from './doc.js';
import { applyEdits, changedLineCount } from './edits.js';

const NOW = Date.parse('2026-12-01T09:00:00Z');

describe('stale_after', () => {
  it.each([
    ['2026-10-01', Date.UTC(2026, 9, 1)],
    ['"2027-01-31"', Date.UTC(2027, 0, 31)],
    ["'2027-01-31'", Date.UTC(2027, 0, 31)],
    ['2027-01-31 # owners re-check', Date.UTC(2027, 0, 31)],
    ['2027-01-31T10:00:00Z', Date.UTC(2027, 0, 31, 10)],
    ['2027-01-31T10:00:00+02:00', Date.UTC(2027, 0, 31, 8)],
    ['2027-01-31 10:00Z', Date.UTC(2027, 0, 31, 10)],
  ])('reads %s', (raw, at) => {
    expect(parseInstant(raw)).toBe(at);
  });

  it.each([
    'next spring',
    '',
    '2026-02-30',
    '2026-13-01',
    '2027-01-31T25:00:00Z',
    '2027-01-31T10:00:00',
    '31/01/2027',
    '1767225600',
  ])('refuses %j', (raw) => {
    expect(parseInstant(raw)).toBeNull();
  });

  it('is overdue at or after the instant, unreadable counts as overdue, absent never is', () => {
    const doc = (v: string) => parseDoc(`---\nstale_after: ${v}\n---\n# T\n- fact\n`);
    expect(isOverdue(doc('2026-12-01T09:00:00Z'), NOW)).toBe(true);
    expect(isOverdue(doc('2026-12-01T09:00:01Z'), NOW)).toBe(false);
    expect(isOverdue(doc('soon'), NOW)).toBe(true);
    expect(isOverdue(parseDoc('# T\n- fact\n'), NOW)).toBe(false);
  });

  it('a key given twice is unreadable; a nested key or one outside the frontmatter is not read', () => {
    expect(parseDoc('---\nstale_after: 2030-01-01\nstale_after: 2030-01-02\n---\nx\n').staleAfter).toEqual({
      kind: 'unreadable',
    });
    expect(parseDoc('---\nmeta:\n  stale_after: 2000-01-01\n---\nx\n').staleAfter).toEqual({ kind: 'absent' });
    expect(parseDoc('# T\nstale_after: 2000-01-01\n').staleAfter).toEqual({ kind: 'absent' });
    // An unclosed block is not frontmatter.
    expect(parseDoc('---\nstale_after: 2000-01-01\nx\n').frontmatterEnd).toBe(0);
  });
});

describe('parseDoc', () => {
  it('finds the frontmatter end, fenced lines and body lines', () => {
    const d = parseDoc('---\na: 1\n---\n# T\n\n```sh\nrun `x/y.ts`\n```\n- fact\n');
    expect(d.frontmatterEnd).toBe(3);
    expect([...d.fenced]).toEqual([6, 7, 8]);
    expect(bodyLineNumbers(d)).toEqual([4, 6, 7, 8, 9]);
    expect(d.trailingNewline).toBe(true);
  });

  it('a longer or different fence does not close early', () => {
    const d = parseDoc('````\n```\nx\n````\nafter\n');
    expect([...d.fenced]).toEqual([1, 2, 3, 4]);
  });
});

describe('applyEdits', () => {
  const content = 'a\nb\nc\n';

  it('removes, replaces and inserts by line, keeping the trailing newline', () => {
    const r = applyEdits(content, [
      { op: 'remove', line: 2, expect: 'b' },
      { op: 'replace', line: 3, expect: 'c', text: 'C' },
      { op: 'insert', after: 0, text: ['top'] },
      { op: 'insert', after: 3, text: ['end'] },
    ]);
    expect(r).toEqual({ ok: true, content: 'top\na\nC\nend\n', lines: ['top', 'a', 'C', 'end'] });
  });

  it('refuses a moved line, an out-of-range line and two edits on one line', () => {
    expect(applyEdits(content, [{ op: 'remove', line: 2, expect: 'B' }])).toEqual({
      ok: false,
      error: { code: 'expect-mismatch', line: 2 },
    });
    expect(applyEdits(content, [{ op: 'remove', line: 4, expect: '' }])).toEqual({
      ok: false,
      error: { code: 'line-out-of-range', line: 4 },
    });
    expect(
      applyEdits(content, [
        { op: 'remove', line: 1, expect: 'a' },
        { op: 'replace', line: 1, expect: 'a', text: 'x' },
      ]),
    ).toEqual({ ok: false, error: { code: 'overlapping-edits', line: 1 } });
  });

  it('counts changed lines as git does: a replace is two, a delete is the file', () => {
    expect(
      changedLineCount(
        {
          type: 'edit',
          edits: [
            { op: 'remove', line: 1, expect: 'a' },
            { op: 'replace', line: 2, expect: 'b', text: 'x' },
            { op: 'insert', after: 3, text: ['p', 'q'] },
          ],
        },
        3,
      ),
    ).toBe(5);
    expect(changedLineCount({ type: 'delete' }, 7)).toBe(7);
  });
});
