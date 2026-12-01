// Decision 75, scenario (ce), on both routes: per-repo opt-out of required reviews, with the
// auto-merge switch on (`mode: low-risk`).
// - Not marked (no `apps.my-app.reviews`): a green low-tier `docs/**` change stays report-only.
//   The switch refuses `reviews-required` alone, once per head, under the standard rules and again
//   after the client relaxes them: no merge call, the merge guard never trips (inv-43). `factory
//   status` shows the switch with no review-optional repo; the digest lists the refusal. The
//   owner's approval still merges it, as the owner's act.
// - Marked `reviews: optional`: `status` names the repo. Relaxed rules that let force-pushes through
//   refuse `branch-rules` (§11 still wants the block there); once the block is back, the service
//   merges with no click. The digest lists both rows.
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS, isoWeekOf } from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { BOTH_ROUTES, type FactoryOptions } from './support/repo.js';
import { World } from './support/world.js';

const ON: NonNullable<FactoryOptions['autoMerge']> = {
  paths: ['docs/**'],
  maxLines: 50,
  require: ['ci'],
  mode: 'low-risk',
};
/** The client's relaxed rules: no review; a pull request, checks, force-push and deletion blocks kept. */
const RELAXED: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};

describe.skipIf(!hasDatabase).each(BOTH_ROUTES)('(ce) review-optional repos, route %s', (route) => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  /** A docs change to the review wait with every check green; its key and head. */
  async function reviewed(text: string): Promise<{ key: string; head: string }> {
    w.script('edit:docs/usage.md');
    const { key } = await w.accepted(text);
    await w.tick();
    const head = await w.ci(key, 'success');
    w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, 'success');
    w.forge.setCheck(w.repo, head, CODE_HEALTH_STATUS, 'success');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ waitKind: 'review', tier: 'approve-merge', wouldAutoMerge: true });
    return { key, head };
  }

  const autoRows = async () => (await w.events()).filter((e) => e.event === 'merge.auto').map((e) => e.data);
  const digestRows = async () => (await w.client.digest({ week: isoWeekOf(w.clock.now()) })).mergeAuto;

  it('not marked: report-only under any rules, refused reviews-required; the owner merges', async () => {
    w = await World.create(`ce_off_${route.replace(/\W/g, '_')}`, { route, autoMerge: ON });
    const { key, head } = await reviewed('Document the --json flag');
    const refusal = {
      mode: 'low-risk',
      merged: false,
      headSha: head,
      refusals: ['reviews-required'],
      blockers: [],
      mergeSha: null,
    };
    for (let i = 0; i < 3; i += 1) await w.tick();
    expect(await autoRows()).toEqual([refusal]);
    // The client relaxes the rules, but the repo is not marked: still report-only, nothing new logged.
    w.forge.setBranchRules(w.repo, 'main', { ...RELAXED });
    for (let i = 0; i < 5; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);
    expect(w.forge.mergeGuardTrips).toEqual([]);
    expect((await w.pr(key)).state).toBe('open');
    expect(await autoRows()).toEqual([refusal]);

    const status = await factory(w, ['status']);
    expect(status.code, status.stderr).toBe(0);
    expect(status.stdout).toContain('auto-merge   low-risk');
    expect(status.stdout).toContain('review-optional repos: none');
    const block = await digestRows();
    expect(block?.switch).toEqual({ mode: 'low-risk', apps: [{ app: 'my-app', reviews: 'required' }] });
    expect(block?.rows).toEqual([
      expect.objectContaining({ key, app: 'my-app', merged: false, refusals: ['reviews-required'] }),
    ]);

    // The owner's approval merges it as before (rules back to the standard ones).
    w.forge.setBranchRules(w.repo, 'main', { ...RELAXED, approvals: 1, codeOwnerReview: true });
    w.forge.addReview(w.repo, (await w.pr(key)).number, {
      authorId: w.forge.owner.id,
      state: 'approved',
      commitSha: head,
    });
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect(w.forge.mergeGuardTrips).toEqual([]);
    const merge = (await w.events()).find(
      (e) => e.event === 'merge.decision' && (e.data as { merged: boolean }).merged,
    );
    expect(merge?.actor).toMatch(/^person:/);
  }, 300_000);

  it('marked: a missing guard refuses branch-rules; with every guard back it merges with no click', async () => {
    w = await World.create(`ce_on_${route.replace(/\W/g, '_')}`, { route, autoMerge: ON, reviews: 'optional' });
    const status = await factory(w, ['status']);
    expect(status.stdout).toContain('review-optional repos: my-app');
    const { key, head } = await reviewed('Document the --json flag');

    // Decision 68's merge guard stands for "only the owner's approval merges"; off for the switch.
    w.forge.mergeGuard = false;
    w.forge.setBranchRules(w.repo, 'main', { ...RELAXED, blocksForcePush: false });
    await w.tick();
    expect(w.forge.merges).toEqual([]);
    expect(await autoRows()).toEqual([
      { mode: 'low-risk', merged: false, headSha: head, refusals: ['branch-rules'], blockers: [], mergeSha: null },
    ]);

    w.forge.setBranchRules(w.repo, 'main', { ...RELAXED });
    await w.tick();
    expect(w.forge.merges).toHaveLength(1);
    expect(w.forge.merges[0]?.headSha).toBe(head);
    expect((await w.item(key)).item.state).toBe('merged');
    const rows = await autoRows();
    expect(rows[rows.length - 1]).toMatchObject({ merged: true, headSha: head, refusals: [] });
    const block = await digestRows();
    expect(block?.switch.apps).toEqual([{ app: 'my-app', reviews: 'optional' }]);
    expect(block?.rows.map((r) => [r.key, r.merged, r.refusals])).toEqual([
      [key, false, ['branch-rules']],
      [key, true, []],
    ]);
  }, 300_000);
});
