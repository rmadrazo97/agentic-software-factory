// V3-12 (plan-v0.3 §3.2, §3.4, invariant 26): the tiers `program` and `onboarding`, and the merge
// hook. On the real store (dev-pg) and FakeForge, with `Programs` (V3-14) stubbed. Acceptance: no
// merge call for an onboarding pull request; one `spawn` call for a merged Program run.
import { REVIEW_WAIT_EXPIRY_DAYS, type RunLogEntry } from '@asf/api';
import type { Repo } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { ProgramRefused } from '../program/index.js';
import { tryMerge } from './merge.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import {
  effectiveConfig,
  type Harness,
  makeHarness,
  NEW_APP,
  onboardingRun,
  reviewBrief,
  waitingRun,
} from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';
import { startVerify } from './verify.js';

const DAY = 24 * 60 * 60 * 1000;
const d = baseUrl ? describe : describe.skip;

d('merge hook and v0.3 tiers', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  /** The forge's merge, as the owner calls it by hand (not counted as the service's). */
  let handMerge: Harness['forge']['merge'];
  let serviceMerge: MockInstance<Harness['forge']['merge']>;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const named = async (runId: string, event: string): Promise<RunLogEntry[]> =>
    (await h.ctx.store.listLog({ runId })).filter((e) => e.event === event);
  const setControlPr = (runId: string, n: number) =>
    db.sql(`UPDATE runs SET control_pr_number = ${Number(n)} WHERE id = '${runId.replace(/[^0-9a-f-]/g, '')}'`);

  beforeAll(async () => {
    db = await freshDatabase('mergehook');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    handMerge = h.forge.merge.bind(h.forge);
    serviceMerge = vi.spyOn(h.forge, 'merge');
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service');
    }
    vi.restoreAllMocks();
    await h.forge.cleanup();
  });

  /** The owner approves the head and merges it by hand. */
  async function mergeByHand(repo: Repo, n: number): Promise<void> {
    const pr = await h.forge.getPR(repo, n);
    h.forge.addReview(repo, n, { authorId: h.forge.owner.id, state: 'approved', commitSha: pr.headSha });
    await handMerge(repo, n, pr.headSha, 'merged by hand');
  }

  describe('Program runs (§3.2)', () => {
    async function inReview() {
      const r = await waitingRun(h, { route: 'program' });
      h.forge.setCheck(h.repo, r.run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      return r;
    }

    it('are always full review, with reason program, though every check and criterion passes', async () => {
      const { run, item } = await inReview();
      expect(await db.store.getRun(run.id)).toMatchObject({ waitKind: 'review', tier: 'full-review' });
      expect((await named(run.id, 'tier.chosen'))[0]?.data).toEqual({ tier: 'full-review', reasons: ['program'] });
      const comment = h.forge.comments(h.repo, run.prNumber as number).at(-1) ?? '';
      expect(comment).toContain(`Review brief · ${item.key} · run ${run.id}`);
      expect(comment).toContain('tier **full review** (a Program run publishes specs only');
      expect(h.programs.calls).toEqual([]);
    });

    it("a merge on the owner's approval calls spawn exactly once, then the run is done", async () => {
      const { run, item } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      await tick();
      await tick();
      expect(serviceMerge).toHaveBeenCalledTimes(1);
      expect(h.programs.calls).toEqual([run.id]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      const decision = (await named(run.id, 'merge.decision')).at(-1);
      expect(decision?.data).toMatchObject({ merged: true, check: 'merged', tier: 'full-review' });
      expect(decision?.data).toHaveProperty('mergeSha', expect.stringMatching(/^[0-9a-f]{40}$/));
    });

    it('a merge by hand calls spawn exactly once too', async () => {
      const { run } = await inReview();
      const spawn = vi.spyOn(h.programs, 'spawn');
      await mergeByHand(h.repo, run.prNumber as number);
      await tick();
      await tick();
      expect(serviceMerge).not.toHaveBeenCalled();
      // V1 plan, R5: from the merge commit, as when the service merged.
      expect(spawn).toHaveBeenCalledWith(run.id, (await h.forge.defaultBranch(h.repo)).sha);
      expect(h.programs.calls).toEqual([run.id]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('a failed spawn leaves the run waiting on a merged pull request; the next tick spawns and finishes', async () => {
      const { run, item } = await inReview();
      h.programs.fail = 1;
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(serviceMerge).toHaveBeenCalledTimes(1);
      expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('merged');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      expect(h.warnings).toContain('review.spawn_failed');
      expect(await named(run.id, 'merge.decision')).toEqual([]);
      await tick();
      await tick();
      expect(serviceMerge).toHaveBeenCalledTimes(1);
      expect(h.programs.calls).toEqual([run.id, run.id]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      expect((await named(run.id, 'merge.decision')).filter((e) => 'merged' in e.data && e.data.merged)).toHaveLength(
        1,
      );
    });

    it('M4 (fix round): merged by hand after the review wait expired: done with its children, never expired', async () => {
      const { run, item } = await inReview();
      await mergeByHand(h.repo, run.prNumber as number);
      h.clock.advance((REVIEW_WAIT_EXPIRY_DAYS + 1) * DAY);
      await tick();
      expect(h.programs.calls).toEqual([run.id]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
    });

    it('M4 (fix round): passes the merge commit to spawn when the service merged', async () => {
      const { run } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      const spawn = vi.spyOn(h.programs, 'spawn');
      await tick();
      const mergeSha = (await named(run.id, 'merge.decision')).at(-1)?.data as { mergeSha: string };
      expect(spawn).toHaveBeenCalledWith(run.id, mergeSha.mergeSha);
    });

    it('M4 (fix round): a permanent spawn refusal is recorded once and the merge is recorded: no retry forever', async () => {
      const { run, item } = await inReview();
      vi.spyOn(h.programs, 'spawn').mockRejectedValueOnce(new ProgramRefused('no-specs'));
      await mergeByHand(h.repo, run.prNumber as number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      expect((await named(run.id, 'program.spawn_refused')).map((e) => e.data)).toEqual([{ check: 'no-specs' }]);
      await tick();
      expect(await named(run.id, 'program.spawn_refused')).toHaveLength(1);
    });

    it('a merge of any other route calls no spawn', async () => {
      const { run } = await waitingRun(h, { route: 'brief' });
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done', tier: 'approve-merge' });
      expect(h.programs.calls).toEqual([]);
    });
  });

  describe('onboarding runs (§3.4, invariant 26)', () => {
    it('go to full review (onboarding) with no step, and are never merged, though the owner approves both', async () => {
      const { run, item, appRepo, appPr, controlPr } = await onboardingRun(h, setControlPr);
      h.forge.setCheck(appRepo, appPr.headSha, 'ci/test', 'success');
      await tick();
      const after = await db.store.getRun(run.id);
      expect(after).toMatchObject({ state: 'waiting', waitKind: 'review', tier: 'full-review' });
      expect(after?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY);
      expect((await db.store.getWorkItem(item.id))?.state).toBe('in_review');
      expect((await named(run.id, 'tier.chosen')).map((e) => e.data)).toEqual([
        { tier: 'full-review', reasons: ['onboarding'] },
      ]);
      for (const [repo, pr] of [
        [appRepo, appPr],
        [h.repo, controlPr],
      ] as const) {
        h.forge.addReview(repo, pr.number, { authorId: h.forge.owner.id, state: 'approved', commitSha: pr.headSha });
      }
      await tick();
      await tick();
      expect(h.steps.calls).toEqual([]);
      expect(serviceMerge).not.toHaveBeenCalled();
      expect((await h.forge.getPR(appRepo, appPr.number)).state).toBe('open');
      expect((await h.forge.getPR(h.repo, controlPr.number)).state).toBe('open');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      expect(await named(run.id, 'tier.chosen')).toHaveLength(1);
    });

    it('are done only when both pull requests are merged by a person, control first or last', async () => {
      const { run, item, appRepo, appPr, controlPr } = await onboardingRun(h, setControlPr);
      await tick();
      await mergeByHand(h.repo, controlPr.number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting' });
      await mergeByHand(appRepo, appPr.number);
      await tick();
      expect(serviceMerge).not.toHaveBeenCalled();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done', tier: 'full-review' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      const decisions = await named(run.id, 'merge.decision');
      expect(decisions.map((e) => e.data)).toEqual([
        { tier: 'full-review', merged: true, check: 'merged', mergeSha: null },
      ]);
      expect(h.programs.calls).toEqual([]);
    });

    it('both merged while still waiting on CI: done at once, the item through review', async () => {
      const { run, item, appRepo, appPr, controlPr } = await onboardingRun(h, setControlPr);
      await mergeByHand(appRepo, appPr.number);
      await mergeByHand(h.repo, controlPr.number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
    });

    it('either pull request closed cancels the run (closed), even with the other merged', async () => {
      const a = await onboardingRun(h, setControlPr);
      await tick();
      await h.forge.closePr(h.repo, a.controlPr.number);
      await tick();
      expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'closed' });

      const b = await onboardingRun(h, setControlPr);
      await mergeByHand(h.repo, b.controlPr.number);
      await h.forge.closePr(b.appRepo, b.appPr.number);
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'cancelled', reason: 'closed' });
      expect((await db.store.getWorkItem(b.item.id))?.state).toBe('cancelled');
      expect(serviceMerge).not.toHaveBeenCalled();
    });

    it('a review wait expires like any other (cancelled, expired)', async () => {
      const { run } = await onboardingRun(h, setControlPr);
      await tick();
      h.clock.advance(REVIEW_WAIT_EXPIRY_DAYS * DAY + 1);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    });

    it('without control_pr_number: the onboard.published row, else the open control-branch pull request', async () => {
      const noColumn = async () => undefined;
      // Another name: one open onboarding per app (`createOnboardItem`), and `a` stays open.
      const a = await onboardingRun(h, noColumn, `${NEW_APP}-a`);
      await tick();
      expect(await db.store.getRun(a.run.id)).toMatchObject({ waitKind: 'review', tier: 'full-review' });

      const b = await onboardingRun(h, noColumn);
      await db.store.appendLog({
        workItemId: b.item.id,
        runId: b.run.id,
        stepId: null,
        actor: 'service',
        reason: null,
        event: 'onboard.published',
        data: { controlPr: b.controlPr.number, appPr: b.appPr.number, level: 2 },
        decision: 'ok',
      });
      // Merged, so no longer open: only the log row names it.
      await mergeByHand(h.repo, b.controlPr.number);
      await mergeByHand(b.appRepo, b.appPr.number);
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'done' });
      expect(serviceMerge).not.toHaveBeenCalled();
    });

    it('fail closed: a control pull request no record names, or a config that names another repo, moves nothing', async () => {
      const a = await onboardingRun(h, async () => undefined, `${NEW_APP}-a`);
      await mergeByHand(h.repo, a.controlPr.number);
      await mergeByHand(a.appRepo, a.appPr.number);
      await tick();
      expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', tier: null });
      expect(h.warnings).toContain('review.onboarding_unreadable');

      const b = await onboardingRun(h, setControlPr);
      const current = h.config.current;
      if (!current) throw new Error('no config');
      h.config.current = { ...current, apps: { ...current.apps, [NEW_APP]: { repo: h.repo } } };
      await mergeByHand(b.appRepo, b.appPr.number);
      await mergeByHand(h.repo, b.controlPr.number);
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    });

    it('once the control pull request lists the app, the config and the item must agree (they do)', async () => {
      const { run, appRepo, appPr, controlPr } = await onboardingRun(h, setControlPr);
      const current = h.config.current;
      if (!current) throw new Error('no config');
      h.config.current = { ...current, apps: { ...current.apps, [NEW_APP]: { repo: appRepo } } };
      await mergeByHand(h.repo, controlPr.number);
      await mergeByHand(appRepo, appPr.number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('with the app already in the applied config: still no verify, no merge, and one merged pull request is not enough', async () => {
      const { run, appRepo, appPr, controlPr } = await onboardingRun(h, setControlPr);
      const current = h.config.current;
      if (!current) throw new Error('no config');
      h.config.current = { ...current, apps: { ...current.apps, [NEW_APP]: { repo: appRepo } } };
      h.forge.setCheck(appRepo, appPr.headSha, 'ci/test', 'success');
      h.forge.addReview(appRepo, appPr.number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: appPr.headSha,
      });
      await tick();
      await tick();
      expect(h.steps.calls).toEqual([]);
      expect(serviceMerge).not.toHaveBeenCalled();
      await handMerge(appRepo, appPr.number, appPr.headSha, 'merged by hand');
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      await mergeByHand(h.repo, controlPr.number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('tryMerge and startVerify refuse an onboarding run outright (defence in depth)', async () => {
      const { run, item, appRepo, appPr } = await onboardingRun(h, setControlPr);
      h.forge.addReview(appRepo, appPr.number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: appPr.headSha,
      });
      const facts = { run, item, pr: appPr, repo: appRepo, checks: [{ name: 'ci/test', status: 'success' as const }] };
      expect(await tryMerge(h.ctx, facts, () => true)).toBe('waiting');
      const config = effectiveConfig(appRepo, appPr.baseSha);
      expect(await startVerify(h.ctx, { ...facts, config })).toMatchObject({ posted: false, statusSet: null });
      expect(serviceMerge).not.toHaveBeenCalled();
      expect(h.steps.calls).toEqual([]);
    });
  });
});
