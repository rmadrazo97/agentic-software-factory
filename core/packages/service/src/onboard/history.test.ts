// Onboarding step 3 (onboarding §2; plan-v0.8 3.5): fixed git tools over the mirror, identities
// merged by `.mailmap`, bots left out, people counted and never named, denied paths in no number
// or list (inv-77). FakeForge (real git).
import type { Repo } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aggregate, isBot, type LogCommit, parseLog, readHistory } from './history.js';
import { HistoryAggregatesSchema } from './proposed-contract.js';
import { OWNER } from './testing/fixtures.js';
import { ALICE, ALICE_OLD, BOB, BOT, commitAs } from './testing/history.js';

const NOW = new Date('2026-12-01T00:00:00Z');

describe('readHistory', () => {
  let forge: FakeForge;
  const shop: Repo = { owner: 'owner', name: 'shop' };
  beforeEach(() => {
    forge = new FakeForge({ owner: OWNER });
  });
  afterEach(() => forge.cleanup());

  async function history(deny: string[] = ['secrets/**'], maxCommits?: number) {
    const { gitDir } = await forge.mirror(shop);
    const head = (await forge.defaultBranch(shop)).sha;
    return readHistory({ gitDir, head, now: NOW, mode: 'aggregates', deny, ...(maxCommits ? { maxCommits } : {}) });
  }

  async function seed(): Promise<void> {
    await forge.addRepo(shop, {
      'README.md': '# shop\n',
      '.mailmap': `${ALICE.name} <${ALICE.email}> <${ALICE_OLD.email}>\n`,
    });
    await commitAs(forge, shop, [
      { author: ALICE, at: '2024-01-01T00:00:00Z', files: { 'old.txt': 'too old\n' }, message: 'outside the window' },
      {
        author: ALICE,
        at: '2026-03-01T00:00:00Z',
        files: { 'src/a.ts': '1\n', 'src/b.ts': '1\n' },
        message: 'feat: a and b',
      },
      {
        author: ALICE_OLD,
        at: '2026-03-08T00:00:00Z',
        files: { 'src/a.ts': '2\n', 'src/b.ts': '2\n' },
        message: 'fix: both',
      },
      {
        author: BOB,
        at: '2026-03-15T00:00:00Z',
        files: { 'src/a.ts': '3\n', 'src/b.ts': '3\n', 'docs/x.md': 'x\n' },
        message: 'update docs and code',
      },
      {
        author: BOB,
        at: '2026-03-22T00:00:00Z',
        files: { 'secrets/key.txt': 'k\n', 'weird name.txt': 'w\n' },
        message: 'Revert "x"',
      },
      { author: BOT, at: '2026-03-29T00:00:00Z', files: { 'package.json': '{}\n' }, message: 'chore(deps): bump' },
    ]);
  }

  it('computes aggregates with people counted, never named, and bots left out', async () => {
    await seed();
    const h = await history();
    expect(h).not.toBeNull();
    if (!h) return;
    expect(HistoryAggregatesSchema.parse(h)).toEqual(h);
    // Alice under two emails is one person (.mailmap); the bot is left out.
    expect(h.contributors).toBe(2);
    expect(h.window).toMatchObject({ commits: 4, truncated: false, months: 24 });
    expect(h.window.botCommits).toBeGreaterThanOrEqual(1);
    expect(h.coupling).toEqual([{ a: 'src/a.ts', b: 'src/b.ts', together: 3 }]);
    expect(h.hotspots.slice(0, 2).map((x) => x.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(h.conventions.revertShare).toBe(0.25);
    expect(h.conventions.conventionalShare).toBe(0.5);
    const src = h.areas.find((a) => a.area === 'src');
    expect(src).toMatchObject({ commits: 3, contributors: 2, topShare: 0.667, minor: 0, fullReview: false });
    expect(h.notComputed).toContain('review-wait');
    const text = JSON.stringify(h);
    for (const s of ['Alice', 'alice', 'Bob', 'example.com', 'dependabot', 'Revert', 'docs and code', 'old.txt']) {
      expect(text).not.toContain(s);
    }
  });

  it('inv-77: a denied path, or one outside the safe set, is in no number or list', async () => {
    await seed();
    const h = await history();
    const text = JSON.stringify(h);
    expect(text).not.toContain('secrets');
    expect(text).not.toContain('key.txt');
    expect(text).not.toContain('weird');
    expect(h?.skippedPaths).toBe(2);
    // Without the deny entry the denied file is counted like any other.
    expect(JSON.stringify(await history([]))).toContain('secrets/key.txt');
  });

  it('caps the commits and says so; `history: none` skips the step', async () => {
    await seed();
    const h = await history(['secrets/**'], 2);
    expect(h?.window.truncated).toBe(true);
    const { gitDir } = await forge.mirror(shop);
    const head = (await forge.defaultBranch(shop)).sha;
    expect(await readHistory({ gitDir, head, now: NOW, mode: 'none', deny: [] })).toBeNull();
  });

  it('a new codebase (one commit) gives empty aggregates, not an error', async () => {
    await forge.addRepo(shop, { 'README.md': '# new\n' });
    const h = await history();
    expect(h).toMatchObject({ contributors: 0, hotspots: [], coupling: [], areas: [] });
  });

  it('fails loudly on an unreadable head (the caller refuses)', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const { gitDir } = await forge.mirror(shop);
    await expect(
      readHistory({ gitDir, head: 'c'.repeat(40), now: NOW, mode: 'aggregates', deny: [] }),
    ).rejects.toThrow();
  });
});

describe('aggregate and parseLog', () => {
  const commit = (email: string, files: string[], over: Partial<LogCommit> = {}): LogCommit => ({
    sha: 'a'.repeat(40),
    parents: 1,
    at: 1_750_000_000,
    email,
    name: email,
    subject: 'change',
    files: files.map((path) => ({ path, lines: 10 })),
    ...over,
  });

  it('suggests full-review for an area with many minor contributors, or a large hotspot', () => {
    const commits = [
      ...Array.from({ length: 100 }, () => commit('main@x', ['lib/core.ts'])),
      ...['m1', 'm2', 'm3', 'm4', 'm5'].map((m) => commit(`${m}@x`, ['lib/core.ts'])),
      commit('main@x', ['web/big.ts']),
    ];
    const h = aggregate({
      head: 'b'.repeat(40),
      commits,
      sizes: new Map([
        ['lib/core.ts', 100],
        ['web/big.ts', 60_000],
      ]),
      deny: [],
      truncated: false,
    });
    expect(h.areas.find((a) => a.area === 'lib')).toMatchObject({ minor: 5, fullReview: true });
    expect(h.areas.find((a) => a.area === 'web')).toMatchObject({ fullReview: true });
    expect(h.contributors).toBe(6);
  });

  it('a merge counts for the merge share only; a file deleted since is no hotspot', () => {
    const h = aggregate({
      head: 'b'.repeat(40),
      commits: [commit('a@x', ['gone.ts', 'kept.ts']), commit('a@x', [], { parents: 2 })],
      sizes: new Map([['kept.ts', 5]]),
      deny: [],
      truncated: false,
    });
    expect(h.conventions.mergeShare).toBe(0.5);
    expect(h.hotspots.map((x) => x.path)).toEqual(['kept.ts']);
  });

  it('parses numstat with binary files and non-UTF-8 paths', () => {
    const out = Buffer.concat([
      Buffer.from(`\u001e${'c'.repeat(40)}\u001f${'d'.repeat(40)}\u001f1750000000\u001fa@x\u001fA\u001fa subject\0\n`),
      Buffer.from('1\t2\tsrc/a.ts\0-\t-\tlogo.png\0'),
      Buffer.from([0x33, 0x09, 0x30, 0x09, 0xff, 0xfe, 0x00]),
    ]);
    const [c] = parseLog(out);
    expect(c).toMatchObject({ sha: 'c'.repeat(40), parents: 1, at: 1_750_000_000, subject: 'a subject' });
    expect(c?.files).toEqual([
      { path: 'src/a.ts', lines: 3 },
      { path: 'logo.png', lines: 0 },
      { path: null, lines: 3 },
    ]);
  });

  it('treats bots and the factory identity as bots', () => {
    expect(isBot({ name: 'renovate[bot]', email: 'x@y' })).toBe(true);
    expect(isBot({ name: 'asf', email: 'asf@invalid' })).toBe(true);
    expect(isBot({ name: 'github-actions', email: 'x@y' })).toBe(true);
    expect(isBot({ name: 'Ann', email: 'ann@x' })).toBe(false);
  });
});
