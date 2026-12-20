// v1.x CUR scenario E-CUR-a (plan-v1.x §4 "CUR"; context "How context learns"; decision 40; wave 2
// wiring): a context file whose paths are gone gets a removal proposal that waits for a person. The
// three switches are merged (X-3): a `schedule` lane naming `core:context-review` in `factory.yaml`,
// `schedule` in the app's triggers, and the lane's cron in `DeployConfig.schedules`. The clock (TRG)
// queues one `schedule` run; the service's curator run reads the context at the run's commit, counts
// (commits behind), plans with `@asf/curator`, checks the proposal through the guard again, and opens
// one pull request on `factory/context-review/<id>` that deletes the orphan file. The run ends `done`;
// the pull request stays open (no auto-merge, the service never merges it).
// CUR-2: one open curator pull request per repo (the next firing proposes nothing while it is open);
// empty counts propose nothing. Off (inv-X-1): no curator lane, no run. Runs on key, seat and local.
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World, type WorldOptions } from './support/world.js';

const ORPHAN = 'services/legacy/AGENTS.md';
const CURATED: WorldOptions = {
  appTriggers: ['request', 'schedule'],
  scanLanes: { context: { trigger: 'schedule', agent: 'core:context-review' } },
  deployExtra: { schedules: { context: '17 * * * *' } },
  files: {
    [ORPHAN]: '# Legacy service\n\nRun `npm test` in `services/legacy/handler.ts` before you finish.\n',
    'services/legacy/handler.ts': 'export const legacy = true;\n',
  },
};

/** The code under the orphan's folder is deleted on the default branch (as a person's merge would). */
async function deleteLegacyCode(w: World): Promise<void> {
  const main = (await w.forge.defaultBranch(w.repo)).name;
  await w.forge.pushAs(w.repo, main, {
    authorId: OWNER.id,
    deletes: ['services/legacy/handler.ts'],
    message: 'remove the legacy service',
  });
}

/** Decision 75: the rules a review-optional repo keeps; GitHub lets the App merge with no review. */
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};

/** The next due time fires one more curator run; the worker runs it. */
async function fireAgain(w: World): Promise<void> {
  w.clock.advance(61 * 60_000);
  expect((await w.svc.schedules?.tick())?.fired).toBe(1);
  await w.tick();
}

const curatorPrs = async (w: World) =>
  (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/'));

/** First sight records the due time; the next due time fires one curator run; the worker runs it. */
async function fireOnce(w: World): Promise<string> {
  expect(await w.svc.schedules?.tick()).toMatchObject({ fired: 0, baseline: 1 });
  w.clock.advance(61 * 60_000);
  expect(await w.svc.schedules?.tick()).toMatchObject({ fired: 1 });
  await w.tick();
  const run = (await w.store.listRuns({ limit: 20 })).find((r) => r.trigger === 'schedule');
  if (!run) throw new Error('no curator run');
  return run.id;
}

describe.skipIf(!hasDatabase)(
  '(cz) E-CUR-a: an orphan context file gets a removal proposal that waits for a person',
  () => {
    let w: World;
    afterEach(async () => w?.close());
    afterAll(dropTemplates);

    it('one run, one pull request deleting the orphan; it stays open; the next firing proposes nothing (CUR-2)', async () => {
      w = await World.create('cz', CURATED);
      await deleteLegacyCode(w);
      const runId = await fireOnce(w);
      const run = await w.store.getRun(runId);
      expect(run).toMatchObject({ agent: 'core:context-review', state: 'done', startClass: 'background' });
      // The service's own run: no step, no model call, no item.
      expect(await w.store.listSteps({ runId })).toEqual([]);
      const prs = (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/'));
      expect(prs).toHaveLength(1);
      const pr = prs[0];
      expect(pr?.files).toEqual([ORPHAN]);
      expect(pr?.title).toContain(`remove ${ORPHAN}`);
      expect(pr?.state).toBe('open');
      const text = w.forge.prText(w.repo, pr?.number ?? 0);
      expect(text.body).toContain('A person merges it; it never auto-merges.');
      expect(text.body).toContain('orphan file (scope-gone)');
      // The file is still on the default branch: nothing merged.
      const main = await w.forge.readProtected(w.repo, [ORPHAN]);
      expect(main.files.get(ORPHAN)).not.toBeNull();

      // CUR-2: while that pull request is open, the next firing opens nothing more.
      w.clock.advance(61 * 60_000);
      expect((await w.svc.schedules?.tick())?.fired).toBe(1);
      await w.tick();
      const runs = (await w.store.listRuns({ limit: 20 })).filter((r) => r.trigger === 'schedule');
      expect(runs.every((r) => r.state === 'done')).toBe(true);
      expect(
        (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/')),
      ).toHaveLength(1);

      // Fix round (correctness review w23 finding 2): a person closes it; the next firing does not
      // open it again (nor a copy from a new branch): the "no" is kept while the file is unchanged.
      await w.forge.closePr(w.repo, pr?.number ?? 0);
      const branches = (await w.forge.listBranches(w.repo)).map((b) => b.name).sort();
      w.clock.advance(61 * 60_000);
      expect((await w.svc.schedules?.tick())?.fired).toBe(1);
      await w.tick();
      expect(
        (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/')),
      ).toEqual([]);
      expect((await w.forge.listBranches(w.repo)).map((b) => b.name).sort()).toEqual(branches);
      const all = (await w.store.listRuns({ limit: 20 })).filter((r) => r.trigger === 'schedule');
      expect(all).toHaveLength(3);
      expect(all.every((r) => r.state === 'done')).toBe(true);
    }, 90_000);

    it('CUR-2: empty counts propose nothing (the orphan has no commit behind it and no item touched it)', async () => {
      w = await World.create('czempty', CURATED);
      // The code is still there and nothing moved: no finding, no count, no pull request.
      await fireOnce(w);
      expect(
        (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/')),
      ).toEqual([]);
    }, 90_000);

    it('local mode (decision 80): the curator run on the seat route', async () => {
      w = await World.create('czlocal', { ...CURATED, local: true, route: 'seat' });
      await deleteLegacyCode(w);
      await fireOnce(w);
      expect(
        (await w.forge.listOpenPRs(w.repo)).filter((p) => p.headRef.startsWith('factory/context-review/')),
      ).toHaveLength(1);
    }, 90_000);

    it('off (inv-X-1, X-3): without the curator lane, or without the deployment cron, no run and no pull request', async () => {
      const { scanLanes: _lanes, ...noLane } = CURATED;
      w = await World.create('czoff', noLane);
      await deleteLegacyCode(w);
      w.clock.advance(61 * 60_000);
      expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
      await w.close();

      w = await World.create('czoff2', { ...CURATED, deployExtra: {} });
      await deleteLegacyCode(w);
      w.clock.advance(61 * 60_000);
      expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
      await w.tick();
      expect((await w.store.listRuns({ limit: 10 })).filter((r) => r.trigger === 'schedule')).toEqual([]);
      expect(await w.forge.listOpenPRs(w.repo)).toEqual([]);
    }, 90_000);
  },
);

// Context auto-merge (owner's request 2026-12-19): with `context.autoMerge: true` in the local
// policy, on a review-optional repo (decision 75), the proposal above merges with no person at the
// next firing once its checks are green; a head someone else pushed never merges; off, nothing does.
describe.skipIf(!hasDatabase)('(cz) context auto-merge: the curator’s pull request merges with no person', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  const relaxed = (o: WorldOptions = {}): WorldOptions => ({ ...CURATED, reviews: 'optional', ...o });
  async function opened(name: string, o: WorldOptions) {
    w = await World.create(name, o);
    w.forge.setBranchRules(w.repo, 'main', { ...NO_REVIEW });
    // inv-43's test double for "only the owner's approval merges": the service's own basis is under test.
    w.forge.mergeGuard = false;
    await deleteLegacyCode(w);
    const runId = await fireOnce(w);
    const [pr] = await curatorPrs(w);
    if (!pr) throw new Error('no curator pull request');
    return { runId, pr };
  }

  it('on: recorded at publish, merged at the next firing once green, with the merge.auto row', async () => {
    const { runId, pr } = await opened('czam', relaxed({ contextAutoMerge: true }));
    // The run row holds the branch and head it pushed (the "published" record), after it ended.
    expect(await w.store.getRun(runId)).toMatchObject({ state: 'done', branch: pr.headRef, headSha: pr.headSha });
    expect(w.forge.prText(w.repo, pr.number).body).toContain('With `context.autoMerge` on, the factory merges it');

    // Checks not finished: the next firing waits (and opens nothing new).
    await fireAgain(w);
    expect(w.forge.merges).toEqual([]);
    expect(await curatorPrs(w)).toHaveLength(1);

    w.forge.setCheck(w.repo, pr.headSha, 'ci', 'success');
    await fireAgain(w);
    expect(w.forge.merges).toEqual([{ repo: w.repo, prNumber: pr.number, headSha: pr.headSha }]);
    expect(await curatorPrs(w)).toEqual([]);
    const main = await w.forge.readProtected(w.repo, [ORPHAN]);
    expect(main.files.get(ORPHAN) ?? null).toBeNull();
    const rows = (await w.store.listLog({ runId })).filter((e) => e.event === 'merge.auto');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: 'service',
      decision: 'ok',
      runId,
      workItemId: null,
      data: {
        mode: 'context',
        merged: true,
        headSha: pr.headSha,
        agent: 'core:context-review',
        setting: 'context.autoMerge',
        pr: pr.number,
      },
    });
  }, 120_000);

  it('on: a head someone else pushed (a code file added) never merges', async () => {
    const { pr } = await opened('czampush', relaxed({ contextAutoMerge: true }));
    const head = await w.forge.pushAs(w.repo, pr.headRef, { authorId: 4242, files: { 'src/steal.ts': 'steal();\n' } });
    w.forge.setCheck(w.repo, head, 'ci', 'success');
    await fireAgain(w);
    await fireAgain(w);
    expect(w.forge.merges).toEqual([]);
    expect(await curatorPrs(w)).toHaveLength(1);
    expect((await w.events()).filter((e) => e.event === 'merge.auto')).toEqual([]);
  }, 120_000);

  it('off: green, mergeable and review-optional, the pull request still waits for a person', async () => {
    const { runId, pr } = await opened('czamoff', relaxed());
    // Nothing recorded on the run row (today's behaviour).
    expect((await w.store.getRun(runId))?.headSha).toBeNull();
    w.forge.setCheck(w.repo, pr.headSha, 'ci', 'success');
    await fireAgain(w);
    await fireAgain(w);
    expect(w.forge.merges).toEqual([]);
    expect(await curatorPrs(w)).toHaveLength(1);
    expect(w.forge.prText(w.repo, pr.number).body).toContain('A person merges it; it never auto-merges.');
  }, 120_000);
});
