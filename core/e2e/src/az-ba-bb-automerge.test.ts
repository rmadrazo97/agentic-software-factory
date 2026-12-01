// v0.5 scenarios (az), (ba) and (bb), plan-v0.5 3.5, 3.6 and invariants 42, 43 and 46: the
// auto-merge report. `mergeTiers.autoMerge` is read and "would auto-merge" is recorded with its
// blockers at the tier and at merge; nothing merges without the owner's approval on the head
// (`FakeForge.mergeGuard` is on in every scenario). `diff-coverage` must be `success` for "would",
// listed in `require` or not; the `factory/verify` status can add a blocker, never remove one.
import { DIFF_COVERAGE_STATUS, VERIFY_STATUS_CONTEXT } from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import type { FactoryOptions } from './support/repo.js';
import { PASSING_REVIEW, World } from './support/world.js';

const DOCS: FactoryOptions['autoMerge'] = { paths: ['docs/**'], maxLines: 50, require: ['ci'] };

describe.skipIf(!hasDatabase)('(az, ba, bb) the auto-merge report', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  /** A run whose build edits `path`, to the review wait with `ci` green and `diff-coverage` as given. */
  async function reviewed(path: string, coverage: 'success' | 'neutral' | null, text: string): Promise<string> {
    w.script(`edit:${path}`);
    const { key } = await w.accepted(text);
    await w.tick();
    const head = await w.ci(key, 'success');
    if (coverage) w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, coverage);
    await w.tick();
    expect((await w.item(key)).run?.waitKind).toBe('review');
    return key;
  }

  it('(az) a green docs/** change: would auto-merge yes in status and the digest; no merge for 50 ticks; merged on approval', async () => {
    w = await World.create('az', { autoMerge: DOCS });
    const key = await reviewed('docs/usage.md', 'success', 'Document the --json flag');
    expect((await w.item(key)).run).toMatchObject({
      tier: 'approve-merge',
      wouldAutoMerge: true,
      autoMergeBlockers: [],
    });
    const status = await factory(w, ['status', key]);
    expect(status.stdout).toMatch(/would auto-merge: yes/);
    const digest = await w.client.digest({});
    expect(digest.autoMerge).toMatchObject({ would: 1, total: 1, byBlocker: [], laterChanged: 0 });

    // Report only (inv-43): 50 ticks, no merge call; the PR stays open.
    for (let i = 0; i < 50; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);
    expect(w.forge.mergeGuardTrips).toEqual([]);
    expect((await w.pr(key)).state).toBe('open');

    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect(w.forge.merges).toHaveLength(1);
    expect(w.forge.mergeGuardTrips).toEqual([]);
    const reports = (await w.events()).filter((e) => e.event === 'automerge.report').map((e) => e.data);
    expect(reports).toEqual([
      { would: true, blockers: [], at: 'tier' },
      { would: true, blockers: [], at: 'merge' },
    ]);
  }, 180_000);

  it('(ba) diff-coverage missing, not green, and a file outside docs/**: coverage-unknown, coverage-red, path-outside', async () => {
    w = await World.create('ba', { autoMerge: DOCS, maxOpenPRs: 3 });
    const missing = await reviewed('docs/a.md', null, 'Document the --csv flag');
    const red = await reviewed('docs/b.md', 'neutral', 'Document the --tsv flag');
    w.sandbox.plantAfterNextEdit({ 'src/extra.ts': 'export const extra = 1;\n' });
    const outside = await reviewed('docs/c.md', 'success', 'Document the --xml flag');
    const blockers = async (k: string) => (await w.item(k)).run?.autoMergeBlockers;
    expect(await blockers(missing)).toEqual(['coverage-unknown']);
    expect(await blockers(red)).toEqual(['coverage-red']);
    expect(await blockers(outside)).toEqual(['path-outside']);
    // decision 44 is a report rule: it never changes the tier.
    for (const k of [missing, red, outside]) expect((await w.item(k)).run?.tier, k).toBe('approve-merge');
    const digest = await w.client.digest({});
    expect(digest.autoMerge).toMatchObject({ would: 0, total: 3 });
    expect(digest.autoMerge?.byBlocker).toEqual(
      expect.arrayContaining([
        { blocker: 'coverage-unknown', count: 1 },
        { blocker: 'coverage-red', count: 1 },
        { blocker: 'path-outside', count: 1 },
      ]),
    );
    expect(w.forge.merges).toEqual([]);
  }, 180_000);

  it('(bb) verify answers concerns on a green docs change: verify-not-pass, full review', async () => {
    w = await World.create('bb1', { autoMerge: DOCS });
    w.script('edit:docs/usage.md', { verify: { ...PASSING_REVIEW, verdict: 'concerns' } });
    const { key } = await w.accepted('Document the --json flag');
    await w.tick();
    const head = await w.ci(key, 'success');
    w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, 'success');
    await w.tick();
    const run = (await w.item(key)).run;
    expect(run).toMatchObject({ waitKind: 'review', tier: 'full-review', wouldAutoMerge: false });
    expect(run?.autoMergeBlockers).toEqual(expect.arrayContaining(['not-approve-merge', 'verify-not-pass']));
    const verify = (await w.forge.checks(w.repo, head)).find((c) => c.name === VERIFY_STATUS_CONTEXT);
    expect(verify?.status).toBe('failure');
  }, 180_000);

  it('(bb) a change to AGENTS.md under autoMerge.paths ["**"]: full review, not-approve-merge', async () => {
    w = await World.create('bb2', { autoMerge: { paths: ['**'], maxLines: 50, require: ['ci'] } });
    const key = await reviewed('AGENTS.md', 'success', 'Note the test command in AGENTS.md');
    expect((await w.item(key)).run).toMatchObject({
      tier: 'full-review',
      wouldAutoMerge: false,
      autoMergeBlockers: ['not-approve-merge'],
    });
    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect(w.forge.mergeGuardTrips).toEqual([]);
  }, 180_000);
});
