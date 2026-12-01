// Decision 68, scenario (cd), on both routes: the auto-merge switch.
// - Off (the v0.5 `docs/**` block, no `mode`): a green docs change reports "would auto-merge: yes"
//   and nothing merges for 10 ticks, under branch rules that would let the App merge, with the
//   merge guard on (inv-43 as before): report-only exactly as before.
// - On (`mode: low-risk`, the owner's merged policy line) on a repo marked
//   `apps.my-app.reviews: optional` (decision 75): the same change waits while the branch's rules
//   want the owner's review (`merge.auto` refused `reviews-required`); once the client relaxes
//   them (status checks, force-push and deletion blocks kept), the service merges it with no
//   person's click (`merge.auto` merged, the merge row the service's). A change outside `docs/**`
//   beside it (approve-merge, `path-outside`) stays report-only: open, no `merge.auto` row.
//   An unmarked repo under the same switch: scenario (ce).
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS } from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { BOTH_ROUTES, type FactoryOptions } from './support/repo.js';
import { World } from './support/world.js';

const DOCS: NonNullable<FactoryOptions['autoMerge']> = { paths: ['docs/**'], maxLines: 50, require: ['ci'] };
/**
 * Rules under which GitHub lets the App merge with no review (the App still cannot bypass them), as
 * a review-optional repo keeps them (decision 75): required checks, force-push and deletion blocked.
 */
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};

describe.skipIf(!hasDatabase).each(BOTH_ROUTES)('(cd) the auto-merge switch, route %s', (route) => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  /** A run whose build edits `path`, to the review wait with every check green. */
  async function reviewed(path: string, text: string): Promise<string> {
    w.script(`edit:${path}`);
    const { key } = await w.accepted(text);
    await w.tick();
    const head = await w.ci(key, 'success');
    w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, 'success');
    w.forge.setCheck(w.repo, head, CODE_HEALTH_STATUS, 'success');
    await w.tick();
    expect((await w.item(key)).run?.waitKind).toBe('review');
    return key;
  }

  /** Every `merge.auto` row's data, oldest first (each names its head). */
  const autoRows = async () => (await w.events()).filter((e) => e.event === 'merge.auto').map((e) => e.data);

  it('off: report-only exactly as before, even where the App could merge', async () => {
    w = await World.create(`cd_off_${route.replace(/\W/g, '_')}`, { route, autoMerge: DOCS });
    const key = await reviewed('docs/usage.md', 'Document the --json flag');
    expect((await w.item(key)).run).toMatchObject({
      tier: 'approve-merge',
      wouldAutoMerge: true,
      autoMergeBlockers: [],
    });
    w.forge.setBranchRules(w.repo, 'main', { ...NO_REVIEW });
    for (let i = 0; i < 10; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);
    expect(w.forge.mergeGuardTrips).toEqual([]);
    expect((await w.pr(key)).state).toBe('open');
    expect(await autoRows()).toEqual([]);
  }, 240_000);

  it('on: the low tier merges with no click once the rules allow it; a higher tier stays report-only', async () => {
    w = await World.create(`cd_on_${route.replace(/\W/g, '_')}`, {
      route,
      autoMerge: { ...DOCS, mode: 'low-risk' },
      reviews: 'optional',
      maxOpenPRs: 3,
    });
    const docs = await reviewed('docs/usage.md', 'Document the --json flag');
    const code = await reviewed('src/extra.ts', 'Add an extra export');
    expect((await w.item(docs)).run).toMatchObject({ tier: 'approve-merge', wouldAutoMerge: true });
    expect((await w.item(code)).run).toMatchObject({ wouldAutoMerge: false, autoMergeBlockers: ['path-outside'] });
    const docsHead = (await w.pr(docs)).headSha;

    // The default rules want the owner's review: the switch refuses, once, and nothing merges.
    for (let i = 0; i < 3; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);
    expect(w.forge.mergeGuardTrips).toEqual([]);
    expect(await autoRows()).toEqual([
      {
        mode: 'low-risk',
        merged: false,
        headSha: docsHead,
        refusals: ['reviews-required'],
        blockers: [],
        mergeSha: null,
      },
    ]);

    // The owner relaxes the ruleset for this repo. The merge guard is inv-43's double for "only the
    // owner's approval merges"; decision 68 adds the switch's basis, so it is off from here.
    w.forge.setBranchRules(w.repo, 'main', { ...NO_REVIEW });
    w.forge.mergeGuard = false;
    await w.tick();
    expect(w.forge.merges).toHaveLength(1);
    expect(w.forge.merges[0]?.headSha).toBe(docsHead);
    expect((await w.item(docs)).item.state).toBe('merged');
    const rows = await autoRows();
    expect(rows[rows.length - 1]).toMatchObject({ mode: 'low-risk', merged: true, headSha: docsHead, refusals: [] });
    const merge = (await w.events()).find(
      (e) => e.event === 'merge.decision' && (e.data as { merged: boolean }).merged,
    );
    expect(merge?.actor).toBe('service');

    // The higher tier: open after more ticks, never a candidate.
    for (let i = 0; i < 5; i += 1) await w.tick();
    expect(w.forge.merges).toHaveLength(1);
    expect((await w.pr(code)).state).toBe('open');
    expect((await autoRows()).filter((r) => (r as { headSha: string }).headSha !== docsHead)).toEqual([]);
    const status = await factory(w, ['status', code]);
    expect(status.stdout).toMatch(/would auto-merge: no/);
  }, 300_000);
});
