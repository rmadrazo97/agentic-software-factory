// GitHub sign-in, plan item 11 through the poller, on the real store and FakeForge: with
// `access.fromGitHub` on, the approvals GitHub's ruleset counts merge, by persons whose GitHub role
// is write or above, with guard 1 (no approving your own item unless admin); off, only the owner's,
// with the merge row exactly as before and no role ever read.
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const WRITER = 4242;
const WRITER_2 = 4343;
const READER = 5151;

/** The ruleset of this install's console repo: code owner review, no count. */
const CODE_OWNERS: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: true,
  appCanBypass: false,
  requiredChecks: [],
};
/** The ruleset of this install's factory repo: no review required at all. */
const NO_REVIEW: BranchRules = { ...CODE_OWNERS, codeOwnerReview: false };

d('sign-in plan item 11: the poller counts ruleset-valid approvals', { timeout: 15_000 }, () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const named = async (runId: string, event: string) =>
    (await h.ctx.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === event);

  beforeAll(async () => {
    db = await freshDatabase('approvals');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    h.forge.setPermission(h.repo, WRITER, 'write');
    h.forge.setPermission(h.repo, WRITER_2, 'write');
    h.forge.setPermission(h.repo, READER, 'read');
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function switchOn() {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, { access: { fromGitHub: true } });
    // The fake's guard stands for "only the owner's approval merges"; with the switch on others may.
    h.forge.mergeGuard = false;
  }

  async function inReview(rules: BranchRules = NO_REVIEW, opts: { requester?: string } = {}) {
    const w = await waitingRun(h, opts);
    h.forge.setBranchRules(h.repo, 'main', rules);
    h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
    return w;
  }

  const approve = (n: number, authorId: number, commitSha: string) =>
    h.forge.addReview(h.repo, n, { authorId, state: 'approved', commitSha });

  describe('switch off (the default)', () => {
    it("a write collaborator's approval merges nothing, and no role is read", async () => {
      const permission = vi.spyOn(h.forge, 'permission');
      const { run } = await inReview();
      approve(run.prNumber as number, WRITER, run.headSha as string);
      await tick();
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      expect(h.forge.merges).toEqual([]);
      expect(permission).not.toHaveBeenCalled();
    });

    it("the owner's approval merges with the row exactly as before item 11", async () => {
      const permission = vi.spyOn(h.forge, 'permission');
      const { run } = await inReview();
      approve(run.prNumber as number, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await named(run.id, 'merge.decision');
      expect(Object.keys(merge?.data ?? {}).sort()).toEqual(['check', 'mergeSha', 'merged', 'tier']);
      expect(merge?.actor).toBe(`person:${(await db.store.personId(h.forge.owner.id)).id}`);
      expect(permission).not.toHaveBeenCalled();
    });
  });

  describe.each([false, true])('the owner’s latest review is dismissed (switch on: %s)', (on) => {
    it.each(['approved', 'changes_requested'] as const)(
      'an earlier %s review does not count again',
      async (earlier) => {
        if (on) switchOn();
        const permission = vi.spyOn(h.forge, 'permission');
        const { run } = await inReview();
        const n = run.prNumber as number;
        const by = { authorId: h.forge.owner.id, commitSha: run.headSha as string };
        h.forge.addReview(h.repo, n, { ...by, state: earlier });
        const later = earlier === 'approved' ? 'changes_requested' : 'approved';
        h.forge.dismissReview(h.repo, n, h.forge.addReview(h.repo, n, { ...by, state: later }).id);
        for (let i = 0; i < 2; i++) await tick();
        expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
        expect(h.forge.merges).toEqual([]);
        expect(await named(run.id, 'fix.started')).toEqual([]);
        if (!on) expect(permission).not.toHaveBeenCalled();
        approve(n, h.forge.owner.id, run.headSha as string);
        await tick();
        expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      },
    );
  });

  it.each([false, true])(
    'a dismissed review with no commit still ends an earlier approval (switch on: %s)',
    async (on) => {
      if (on) switchOn();
      const { run } = await inReview();
      const n = run.prNumber as number;
      const by = { authorId: h.forge.owner.id, commitSha: run.headSha as string };
      const approved = h.forge.addReview(h.repo, n, { ...by, state: 'approved' });
      const asked = h.forge.addReview(h.repo, n, { ...by, state: 'changes_requested' });
      h.forge.dismissReview(h.repo, n, asked.id);
      asked.commitSha = ''; // as the mapping reads GitHub's null
      for (let i = 0; i < 2; i++) await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      expect(h.forge.merges).toEqual([]);
      expect(await named(run.id, 'fix.started')).toEqual([]);
      // Only the approval has a row, as no longer standing.
      expect((await named(run.id, 'review.received')).map((e) => e.data)).toEqual([
        { reviewId: approved.id, state: 'commented', commitSha: run.headSha, onHead: true },
      ]);
      // With no commit, a review in any other state is still dropped.
      h.forge.addReview(h.repo, n, { ...by, state: 'approved' });
      h.forge.addReview(h.repo, n, { ...by, state: 'changes_requested' }).commitSha = '';
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    },
  );

  describe('switch on', () => {
    beforeEach(() => switchOn());

    it("the owner's approval merges on the approval basis, naming the owner as admin", async () => {
      const { run, item } = await inReview();
      const review = approve(run.prNumber as number, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      const opaque = (await db.store.personId(h.forge.owner.id)).id;
      const [merge] = await named(run.id, 'merge.decision');
      expect(merge).toMatchObject({
        actor: `person:${opaque}`,
        decision: 'ok',
        data: {
          merged: true,
          check: 'merged',
          basis: 'approval',
          approverId: opaque,
          reviewId: review.id,
          approverRole: 'admin',
        },
      });
    });

    it("no review required: one write collaborator's approval of the head merges, naming them", async () => {
      const { run } = await inReview();
      approve(run.prNumber as number, WRITER, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await named(run.id, 'merge.decision');
      expect(merge?.data).toMatchObject({
        basis: 'approval',
        approverId: (await db.store.personId(WRITER)).id,
        approverRole: 'write',
      });
    });

    it('a read person, or a write approval of an older commit, merges nothing', async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      approve(n, READER, run.headSha as string);
      approve(n, WRITER, (await h.forge.defaultBranch(h.repo)).sha);
      await tick();
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it("code owner review required: a non-owner's approval merges nothing; the code owner's does", async () => {
      const { run } = await inReview(CODE_OWNERS);
      const n = run.prNumber as number;
      approve(n, WRITER, run.headSha as string);
      await tick();
      await tick();
      expect(h.forge.merges).toEqual([]);
      approve(n, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await named(run.id, 'merge.decision');
      expect(merge?.data).toMatchObject({ basis: 'approval', approverRole: 'admin' });
    });

    it("the ruleset's count is met by counted approvals only", async () => {
      const { run } = await inReview({ ...NO_REVIEW, approvals: 2 });
      const n = run.prNumber as number;
      approve(n, WRITER, run.headSha as string);
      approve(n, READER, run.headSha as string);
      await tick();
      expect(h.forge.merges).toEqual([]);
      approve(n, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('rules that cannot be read count nothing', async () => {
      const { run } = await inReview();
      vi.spyOn(h.forge, 'branchRules').mockRejectedValue(new Error('down'));
      approve(run.prNumber as number, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(h.forge.merges).toEqual([]);
    });

    it('guard 1: a requester who is not an admin cannot approve their own item; another person can', async () => {
      // The item's requester is the harness owner; here GitHub reads them as write, not admin.
      h.forge.setPermission(h.repo, h.forge.owner.id, 'write');
      const { run } = await inReview();
      const n = run.prNumber as number;
      approve(n, h.forge.owner.id, run.headSha as string);
      await tick();
      await tick();
      expect(h.forge.merges).toEqual([]);
      approve(n, WRITER, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await named(run.id, 'merge.decision');
      expect(merge?.data).toMatchObject({ approverId: (await db.store.personId(WRITER)).id });
    });

    it("guard 1 reads who asked: a door's item names the owner as requesterId, yet its asker's approval merges nothing", async () => {
      // As every door stores an item: `requesterId` the configured owner, `requester` the person who asked.
      const { run, item } = await inReview(NO_REVIEW, { requester: (await db.store.personId(WRITER)).id });
      expect(item.requesterId).toBe(h.forge.owner.id);
      const n = run.prNumber as number;
      approve(n, WRITER, run.headSha as string);
      await tick();
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      // Another person's approval (the owner, admin) merges it.
      approve(n, h.forge.owner.id, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('two requests for changes read in one tick: each gets its own fix', async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      const ask = (authorId: number, body: string) =>
        h.forge.addReview(h.repo, n, { authorId, state: 'changes_requested', commitSha: run.headSha as string, body });
      const first = ask(WRITER, 'Please also handle --pretty.');
      const second = ask(WRITER_2, 'Please add a test.');
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
      // Only the request the fix acted on (the newest) is recorded with it.
      const received = async () =>
        (await named(run.id, 'review.received')).map((e) => (e.data as { reviewId?: number }).reviewId);
      expect(await received()).toEqual([second.id]);
      const cur = await db.store.getRun(run.id);
      h.forge.setCheck(h.repo, cur?.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix', 'verify', 'fix']);
      const fixes = (await named(run.id, 'fix.started')).map((e) => (e.data as { reviewId?: number }).reviewId);
      expect(fixes).toEqual([second.id, first.id]);
    });

    it("a write collaborator's request for changes starts one fix; while it stands nothing merges", async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      h.forge.addReview(h.repo, n, {
        authorId: WRITER,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Please also handle --pretty.',
      });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
      const cur = await db.store.getRun(run.id);
      expect(cur).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
      h.forge.setCheck(h.repo, cur?.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix', 'verify']);
      approve(n, h.forge.owner.id, cur?.headSha as string);
      await tick();
      expect(h.forge.merges).toEqual([]);
      // Withdrawn by the requester of changes' own approval: the merge goes.
      approve(n, WRITER, cur?.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('a request for changes read while GitHub fails is not lost: its fix starts once the role reads', async () => {
      const { run } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: WRITER,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Please also handle --pretty.',
      });
      h.forge.failReads(new Set(['permission']));
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect(await named(run.id, 'review.received')).toEqual([]);
      h.forge.failReads(new Set());
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
    });

    it("a read person's request for changes starts nothing", async () => {
      const { run } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: READER,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'rewrite it all',
      });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    });

    it('a person removed on GitHub stops counting at once (the live read)', async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      // A first scan caches their role (write): their approval is of an older commit.
      approve(n, WRITER, (await h.forge.defaultBranch(h.repo)).sha);
      await tick();
      // Removed on GitHub within the cache's 60 s, then they approve the head: the live read refuses it.
      h.forge.setPermission(h.repo, WRITER, 'none');
      approve(n, WRITER, run.headSha as string);
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });
  });
});
