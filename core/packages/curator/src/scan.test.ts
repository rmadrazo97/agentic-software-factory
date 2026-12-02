import { describe, expect, it } from 'vitest';
import { parseDefinition, pathRefs, scan } from './scan.js';
import { loadFixture, withFile } from './testing/fixture.js';

describe('scan on fixture trees', () => {
  it('control repo: orphan lines, a conflict decided by the later merge, overdue files, a rule hint', () => {
    const fx = loadFixture('control');
    expect(scan(fx.snapshot, fx.counts, [], Date.parse(fx.now))).toEqual([
      {
        code: 'orphan-line',
        path: 'AGENTS.md',
        lines: [6, 8],
        gonePaths: ['apps/legacy/README.md', 'docs/runbook-v1.md'],
      },
      { code: 'needs-rule', path: 'AGENTS.md', fromPaths: ['src/billing/invoice.ts'] },
      {
        code: 'conflict-loser',
        path: 'context/glossary.md',
        lines: [3],
        winners: [{ path: 'context/system-map.md', line: 3 }],
        rule: 'later-merge',
      },
      { code: 'overdue', path: 'context/pricing.md', staleAfter: '2026-10-01T00:00:00.000Z' },
      { code: 'overdue', path: 'context/vendors.md', staleAfter: null },
    ]);
  });

  it('never reads decisions, CLAUDE.md, harness folders or skills, even with gone paths in them', () => {
    const fx = loadFixture('control');
    const paths = scan(fx.snapshot, fx.counts, [], Date.parse(fx.now)).map((f) => ('path' in f ? f.path : ''));
    for (const p of ['CLAUDE.md', '.claude/AGENTS.md', 'skills/deploy/AGENTS.md', 'context/decisions/0001-ledger.md']) {
      expect(paths).not.toContain(p);
    }
  });

  it('app repo: the narrower file wins inside the app; siblings with no merge order stay undecided', () => {
    const fx = loadFixture('app');
    expect(scan(fx.snapshot, fx.counts, [], Date.parse(fx.now))).toEqual([
      {
        code: 'conflict-loser',
        path: 'AGENTS.md',
        lines: [4],
        winners: [{ path: 'services/api/AGENTS.md', line: 3 }],
        rule: 'narrower',
      },
      {
        code: 'conflict-undecided',
        sides: [
          { path: 'services/api/AGENTS.md', line: 4 },
          { path: 'services/web/AGENTS.md', line: 3 },
        ],
      },
      { code: 'needs-rule', path: 'services/api/AGENTS.md', fromPaths: ['services/api/src/handlers/orders.ts'] },
      { code: 'orphan-file', path: 'services/big/AGENTS.md', reason: 'scope-gone', lineCount: 32 },
      { code: 'orphan-file', path: 'services/old/AGENTS.md', reason: 'scope-gone', lineCount: 4 },
      { code: 'orphan-line', path: 'services/old/AGENTS.md', lines: [3], gonePaths: ['jobs'] },
    ]);
  });

  it('the narrower rule beats a later merge only inside one app; across apps the later merge wins', () => {
    const fx = loadFixture('app');
    const control = {
      ...fx.snapshot,
      appRoots: ['services/api'],
      files: fx.snapshot.files.map((f) =>
        f.path === 'services/web/AGENTS.md' ? { ...f, mergedAt: '2026-09-01T00:00:00Z' } : f,
      ),
    };
    const findings = scan(control, fx.counts, [], Date.parse(fx.now));
    // Root AGENTS.md is outside every app now: its Deploy line (merged later) wins over the API's.
    expect(findings).toContainEqual({
      code: 'conflict-loser',
      path: 'services/api/AGENTS.md',
      lines: [3, 4],
      winners: [
        { path: 'AGENTS.md', line: 4 },
        { path: 'services/web/AGENTS.md', line: 3 },
      ],
      rule: 'later-merge',
    });
  });

  it('an all-orphan file is an orphan file; a fenced or partly-live file is not', () => {
    const fx = loadFixture('prune-caps');
    const s = withFile(fx.snapshot, { path: 'context/dead.md', content: '# Dead\n\n- `lib/x.ts` did it.\n' });
    expect(scan(s, fx.counts, [], 0)).toContainEqual({
      code: 'orphan-file',
      path: 'context/dead.md',
      reason: 'all-lines-orphan',
      lineCount: 3,
    });
    const fenced = withFile(fx.snapshot, {
      path: 'context/dead.md',
      content: '# Dead\n\n- `lib/x.ts` did it.\n```\nmake\n```\n',
    });
    expect(scan(fenced, fx.counts, [], 0).some((f) => f.code === 'orphan-file')).toBe(false);
  });

  it('a zero citation count is shown, never acted on alone', () => {
    const fx = loadFixture('prune-caps');
    const s = withFile(fx.snapshot, { path: 'context/quiet.md', content: '# Quiet\n\n- A live fact.\n' });
    const counts = { ...fx.counts, 'context/quiet.md': { ...zero(), commitsBehind: 400 } };
    expect(scan(s, counts, [], 0).filter((f) => 'path' in f && f.path === 'context/quiet.md')).toEqual([]);
  });

  it('a denied file is not scanned', () => {
    const fx = loadFixture('control');
    const findings = scan(fx.snapshot, fx.counts, ['context/pricing.md'], Date.parse(fx.now));
    expect(findings.some((f) => 'path' in f && f.path === 'context/pricing.md')).toBe(false);
  });

  it('is deterministic whatever the input order', () => {
    const fx = loadFixture('app');
    const reversed = {
      ...fx.snapshot,
      files: [...fx.snapshot.files].reverse(),
      trackedPaths: [...fx.snapshot.trackedPaths].reverse(),
    };
    expect(scan(reversed, fx.counts, [], Date.parse(fx.now))).toEqual(
      scan(fx.snapshot, fx.counts, [], Date.parse(fx.now)),
    );
  });
});

function zero() {
  return { merged: 0, rejected: 0, reverted: 0, rounds: 0, failedChecks: {}, commitsBehind: 0, citations: 0 };
}

describe('pathRefs', () => {
  it('reads code spans with a folder and an extension or a trailing slash, and relative links', () => {
    const refs = pathRefs(
      'See `src/a.ts`, `lib/`, `pnpm test`, `package.json`, `and/or`, `@asf/api`, [r](../docs/x.md#top), [w](https://e.com/a.md)',
      'area/AGENTS.md',
      'area',
    );
    expect(refs.map((r) => r.candidates)).toEqual([['src/a.ts', 'area/src/a.ts'], ['lib', 'area/lib'], ['docs/x.md']]);
  });

  it('ignores links that leave the repo', () => {
    expect(pathRefs('[x](../../out.md)', 'AGENTS.md', '')).toEqual([]);
  });
});

describe('parseDefinition', () => {
  it.each([
    ['- **Lead**: a person who asked.', { term: 'lead', def: 'a person who asked' }],
    ['**Lead:** a person who asked', { term: 'lead', def: 'a person who asked' }],
    ['* **Lead** — A person  who asked.', { term: 'lead', def: 'a person who asked' }],
    ['- **Lead** - a person', { term: 'lead', def: 'a person' }],
  ])('reads %s', (line, want) => {
    expect(parseDefinition(line)).toEqual(want);
  });

  it.each(['**Code wins.** If context and code disagree', '- plain line', '**Lead**', '**Lead**:'])(
    'ignores %s',
    (line) => {
      expect(parseDefinition(line)).toBeNull();
    },
  );
});
