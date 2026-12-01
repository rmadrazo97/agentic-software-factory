import { briefSha256 } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { buildBrief, candidateOf, isTestPath, readCandidates } from './candidates.js';
import { briefFor, replayWorld, T0 } from './testing/world.js';

describe('isTestPath (fixed rule)', () => {
  it.each([
    ['test/check.sh', true],
    ['packages/a/tests/x.py', true],
    ['src/__tests__/a.ts', true],
    ['src/a.test.ts', true],
    ['src/a.spec.js', true],
    ['pkg/a_test.go', true],
    ['tests_helper.py', false],
    ['test_api.py', true],
    ['spec/models/user_spec.rb', true],
    ['src/main/java/FooTest.java', true],
    ['src/add.sh', false],
    ['test', false],
    ['latest/notes.md', false],
    ['contest/a.ts', false],
  ])('%s → %s', (p, yes) => {
    expect(isTestPath(p)).toBe(yes);
  });
});

describe('readCandidates', () => {
  it('reads the brief now: a changed body no longer hashes to the accepted snapshot', async () => {
    const w = await replayWorld();
    const [b] = w.addItems(1);
    if (!b) throw new Error('fixture');
    const row = w.store.candidates[0];
    if (!row) throw new Error('fixture');
    expect(candidateOf(row, b).brief?.storedSha256).toBe(b.sha256);
    const changed = { ...b, body: { ...b.body, title: 'other' } };
    expect(candidateOf(row, changed).brief?.storedSha256).toBe(briefSha256(changed.body));
    expect(candidateOf(row, { ...b, redactedAt: T0 }).brief?.storedSha256).toBeNull();
    expect(candidateOf(row, b).mergedTestFiles).toEqual(['test/check.sh']);
    expect(candidateOf(row, b).agent).toBe('implementer');
  });

  it('leaves out apps without a test command and briefs that are no build brief', async () => {
    const w = await replayWorld();
    w.addItems(2);
    const [, second] = w.store.candidates;
    if (!second?.briefId) throw new Error('fixture');
    const b = w.store.briefs.get(second.briefId);
    if (!b) throw new Error('fixture');
    w.store.briefs.set(b.id, { ...b, body: { route: 'onboard' } as unknown as typeof b.body });
    const read = await readCandidates(w.store, w.apps, T0);
    expect(read.candidates.map((c) => c.key)).toEqual(['ASF-1']);
    expect(read.excluded).toEqual([{ key: 'ASF-2', reason: 'no-build-brief' }]);
    const none = await readCandidates(
      w.store,
      { shop: { repo: { owner: 'acme', name: 'shop' }, testCommand: null } },
      T0,
    );
    expect(none.candidates).toEqual([]);
    expect(none.excluded.map((e) => e.reason)).toEqual(['no-test-command', 'no-test-command']);
  });

  it('buildBrief takes only title, intent and acceptance', () => {
    const b = briefFor(1);
    expect(buildBrief(b)).toEqual({
      title: 'Fix add 1',
      intent: 'add returns the sum',
      acceptance: ['sh test/check.sh passes'],
    });
    expect(buildBrief({ ...b, redactedAt: T0 })).toBeNull();
  });
});
