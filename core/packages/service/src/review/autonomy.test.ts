// Autonomy AU-3, AU-4 and AU-6 through the poller, on the real store and FakeForge.
// - AU-3: absent switches keep v0.1's shared budget of two and the failure reason `checks`; with
//   `fixSteps` red CI and change requests get a budget each; past the review budget the run fails
//   `review`, or with `followUpOnExhausted` hands over to a follow-up item (cancelled `review`).
// - AU-4: with `reviewAgent` the review agent reviews each head once, posts a COMMENT review as the
//   App, and starts a fix for a request with a finding of a `fixOn` severity, within the budget.
// - V1 item 4 (R2): the criteria verify left open go into that one fix; one such round per run.
// - AU-6: a change that may weaken a check is full review with tier reason `check-weakening`, and
//   the review brief lists the flags. Always on; the owner's approval still merges it (S-M5).
import type { EffectiveConfig, Run } from '@asf/api';
import type { Review } from '@asf/seams';
import { FakeTracker } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFollowUp } from '../items/follow-up.js';
import { trackerUpdatesOf } from '../items/updates.js';
import { retry } from '../run/actions.js';
import { agentFixText, agentHoldsMerge, parseReviewAgent, renderAgentReview, roundFacts } from './agent.js';
import { type FixNotStarted, startFix } from './fix.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { allCriteriaMet } from './rules.js';
import { runRow } from './steps.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';
import { openCriteria } from './verify.js';

const d = baseUrl ? describe : describe.skip;

const APPROVE = { verdict: 'approve', summary: 'Adds the flag cleanly.', findings: [] };
const HIGH = {
  verdict: 'request-changes',
  summary: 'The flag is ignored on one path.',
  findings: [
    { severity: 'high', file: 'src/export.ts', line: 2, title: 'json flag ignored', detail: 'Read it in run().' },
    { severity: 'low', file: 'src/export.ts', line: null, title: 'naming', detail: '' },
  ],
};
const LOW_ONLY = {
  verdict: 'request-changes',
  summary: 'Nits only.',
  findings: [{ severity: 'low', file: 'src/export.ts', line: 1, title: 'naming', detail: 'Rename x.' }],
};

d('autonomy AU-3, AU-4, AU-6', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const events = (runId: string) => db.store.listLog({ runId, limit: 1000 });
  const named = async (runId: string, event: string) => (await events(runId)).filter((e) => e.event === event);

  beforeAll(async () => {
    db = await freshDatabase('autonomy_review');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function setPolicy(over: Partial<EffectiveConfig['policy']>) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, over);
  }
  const config = () => h.config.current as EffectiveConfig;

  async function inReview(files?: Record<string, string>) {
    const w = await waitingRun(h, files ? { files } : {});
    h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    const run = await db.store.getRun(w.run.id);
    expect(run?.waitKind).toBe('review');
    return { ...w, run: run ?? w.run };
  }

  /** The run's fix steps as `startFix` records them, written straight to the log. */
  async function usedFixes(runId: string, causes: readonly ('checks' | 'review')[]) {
    const run = await db.store.getRun(runId);
    if (!run) throw new Error('no run');
    let n = 0;
    for (const cause of causes) {
      n += 1;
      await db.store.appendLog({
        workItemId: run.workItemId,
        runId,
        stepId: null,
        reason: null,
        actor: 'service',
        event: 'fix.started',
        data: { cause, fixSteps: n },
        decision: 'ok',
      });
    }
    await db.store.updateRun(runId, { fixSteps: n });
    return (await db.store.getRun(runId)) ?? run;
  }

  async function fixRequest(
    runId: string,
    cause: 'checks' | 'review',
    extra: { agentText?: string; review?: Review; onNotStarted?: (why: FixNotStarted) => void } = {},
  ) {
    const run = await db.store.getRun(runId);
    const item = run ? await db.store.getWorkItem(run.workItemId) : null;
    if (!run || !item || run.prNumber === null) throw new Error('no run');
    const pr = await h.forge.getPR(h.repo, run.prNumber);
    return startFix(h.ctx, {
      run,
      item,
      pr,
      repo: h.repo,
      config: config(),
      cause,
      failedChecks: cause === 'checks' ? [{ name: 'ci/test', status: 'failure' }] : [],
      ...(cause === 'review' && extra.agentText === undefined && extra.review === undefined
        ? {
            review: h.forge.addReview(h.repo, pr.number, {
              authorId: h.forge.owner.id,
              state: 'changes_requested',
              commitSha: pr.headSha,
              body: 'Make the button blue.',
            }),
          }
        : {}),
      ...extra,
    });
  }

  function withTracker(keyPrefix = 'FU', idBase?: number): FakeTracker {
    // Its own key prefix: the harness's door items already hold `GH-<n>` keys in this database.
    const tracker = new FakeTracker({ keyPrefix, ...(idBase !== undefined ? { idBase } : {}) });
    (h.ctx as { tracker: unknown }).tracker = tracker;
    (h.ctx.config as { deploy?: unknown }).deploy = {
      tracker: { adapter: 'github-issues', repo: h.repo, label: 'factory', keyPrefix },
    };
    return tracker;
  }

  describe('AU-3: the fix budget', () => {
    it('absent switches: one shared budget of two, then a change request fails the run `checks` (v0.1)', async () => {
      const { run } = await inReview();
      await usedFixes(run.id, ['checks', 'review']);
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    });

    it('absent switches: two red-CI fixes use the change request’s budget too (shared)', async () => {
      const { run } = await inReview();
      await usedFixes(run.id, ['checks', 'checks']);
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    });

    it('fixSteps: red CI and change requests each get the budget; red CI past its own fails `checks`', async () => {
      setPolicy({ fixSteps: 1 });
      const { run } = await inReview();
      await usedFixes(run.id, ['checks']);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await fixRequest(run.id, 'review');
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 2 });
      await fixRequest(run.id, 'checks');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    });

    it('fixSteps: a change request past its budget fails the run `review`, not `checks`', async () => {
      setPolicy({ fixSteps: 2 });
      const { run } = await inReview();
      await usedFixes(run.id, ['review', 'review']);
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'review' });
    });

    it('fixSteps 0: no fix step for either cause', async () => {
      setPolicy({ fixSteps: 0 });
      const { run } = await inReview();
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'review' });
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    });

    it('followUpOnExhausted: hands over to a follow-up item and cancels the run `review`', async () => {
      setPolicy({ fixSteps: 1, followUpOnExhausted: true });
      const tracker = withTracker();
      const { run, item, pr } = await inReview();
      await usedFixes(run.id, ['review']);
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'review' });
      expect(await db.store.getWorkItem(item.id)).toMatchObject({ state: 'cancelled', reason: 'review' });
      const [row] = await named(run.id, 'followup.created');
      expect(row?.data).toEqual({ key: expect.stringMatching(/^FU-\d+$/), prNumber: pr.number, headSha: run.headSha });
      const created = tracker.written.filter((w) => w.op === 'create');
      expect(created).toHaveLength(1);
      // Fixed text naming the parent and the head; the owner's words follow as data.
      expect(created[0]?.text).toContain(`Follow-up to ${item.key}`);
      expect(created[0]?.text).toContain(run.headSha as string);
      expect(created[0]?.text).toContain('Make the button blue.');
      expect((await h.forge.ownComments(h.repo, pr.number)).some((c) => c.includes('Handed over'))).toBe(true);
      // The change request is recorded as seen, so it is not acted on again.
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      // AU-2's link (source `review`, the review's ID): its run starts from the pull request's head.
      const review = (await h.forge.reviews(h.repo, pr.number)).at(-1);
      const link = await trackerUpdatesOf(db.store)?.followUpBySource('review', review?.id ?? -1);
      expect(link).toMatchObject({ source: 'review', parentWorkItemId: item.id, workItemId: expect.any(String) });
    });

    // Autonomy review fixes (C-L1): a hand-over that made the follow-up but stopped before the run
    // moved (a crash, a store conflict) is finished on the next attempt, not failed `claimed`.
    it('followUpOnExhausted: a review whose follow-up already exists is handed over, not failed', async () => {
      setPolicy({ fixSteps: 1, followUpOnExhausted: true });
      // Its own key prefix too: the first hand-over test's follow-up holds `FU-1` in this database.
      withTracker('FV', 300_000);
      const { run, item, pr } = await inReview();
      await usedFixes(run.id, ['review']);
      // An ID of its own: the fake's review IDs restart with each harness, the claims stay in the database.
      const review = {
        ...h.forge.addReview(h.repo, pr.number, {
          authorId: h.forge.owner.id,
          state: 'changes_requested',
          commitSha: pr.headSha,
          body: 'Make the button blue.',
        }),
        id: 770_001,
      };
      const first = await createFollowUp(h.ctx, {
        parentWorkItemId: item.id,
        source: 'review',
        sourceId: review.id,
        text: 'Make the button blue.',
      });
      if (!first.made) throw new Error(`no follow-up: ${first.why}`);
      await fixRequest(run.id, 'review', { review });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'review' });
      const [row] = await named(run.id, 'followup.created');
      expect(row?.data).toMatchObject({ key: first.key, prNumber: pr.number });
      expect(
        (await h.forge.ownComments(h.repo, pr.number)).some((c) => c.includes(`handed over to ${first.key}`)),
      ).toBe(true);
    });

    it('followUpOnExhausted with no tracker to file it in: fails the run `review`', async () => {
      setPolicy({ fixSteps: 1, followUpOnExhausted: true });
      const { run } = await inReview();
      await usedFixes(run.id, ['review']);
      await fixRequest(run.id, 'review');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'review' });
      expect(await named(run.id, 'followup.created')).toEqual([]);
    });

    // V1 plan, item 7: nothing is used, and still no agent writes code on an undo's pull request.
    it('an undo has no budget: a change request ends as one past the budget, the review agent starts nothing', async () => {
      const undoInReview = async () => {
        const { run } = await inReview();
        const ids = { runId: run.id, workItemId: run.workItemId };
        const step = await db.store.startStep({ ...ids, kind: 'undo', mcpTokenHash: null, actor: 'service' });
        const end = { exitCode: null, timedOut: false, turns: null, reportedCostUsd: null, permissionDenials: 0 };
        await db.store.finishStep(step.id, { ...end, state: 'ok', errorCode: null, wallMs: 1 }, 'service');
        return run;
      };
      const asked = await undoInReview();
      const why: FixNotStarted[] = [];
      await fixRequest(asked.id, 'review', { agentText: 'Rename it.', onNotStarted: (w) => why.push(w) });
      expect(why).toEqual(['budget']);
      expect(await db.store.getRun(asked.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      await fixRequest(asked.id, 'review');
      expect(await db.store.getRun(asked.id)).toMatchObject({ state: 'failed', reason: 'checks' });

      setPolicy({ fixSteps: 2 });
      const split = await undoInReview();
      await fixRequest(split.id, 'review');
      expect(await db.store.getRun(split.id)).toMatchObject({ state: 'failed', reason: 'review' });

      setPolicy({ fixSteps: 2, followUpOnExhausted: true });
      withTracker('FW', 400_000);
      const handed = await undoInReview();
      const n = handed.prNumber as number;
      const request = { authorId: h.forge.owner.id, state: 'changes_requested' as const, body: 'Keep the button.' };
      const review = h.forge.addReview(h.repo, n, { ...request, commitSha: handed.headSha as string });
      await fixRequest(handed.id, 'review', { review: { ...review, id: 770_002 } });
      expect(await db.store.getRun(handed.id)).toMatchObject({ state: 'cancelled', reason: 'review' });
      expect(await named(handed.id, 'followup.created')).toHaveLength(1);
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'verify']);
    });

    it('followUpOnExhausted: red CI past its budget still fails `checks` (only a change request hands over)', async () => {
      setPolicy({ fixSteps: 1, followUpOnExhausted: true });
      withTracker();
      const { run } = await inReview();
      await usedFixes(run.id, ['checks']);
      await fixRequest(run.id, 'checks');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    });

    // Autonomy review fixes (C-M2): a fix that a start gate stops is named to the caller, never silent.
    it('a fix stopped by a start gate (app killed, budget) tells the caller why; the run keeps waiting', async () => {
      setPolicy({ fixSteps: 1 });
      const { run } = await inReview();
      const why: string[] = [];
      h.control.killedApps.add(run.app);
      await startFix(h.ctx, {
        run,
        item: (await db.store.getWorkItem(run.workItemId)) as never,
        pr: await h.forge.getPR(h.repo, run.prNumber as number),
        repo: h.repo,
        config: config(),
        cause: 'review',
        failedChecks: [],
        agentText: 'Review agent: fix it.',
        onNotStarted: (w) => why.push(w),
      });
      h.control.killedApps.delete(run.app);
      expect(why).toEqual(['app-killed']);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review', fixSteps: 0 });
      await usedFixes(run.id, ['review']);
      await fixRequest(run.id, 'review', { agentText: 'Review agent: fix it.', onNotStarted: (w) => why.push(w) });
      expect(why).toEqual(['app-killed', 'budget']);
    });

    it('a review agent’s request past the budget starts and fails nothing: the owner decides', async () => {
      setPolicy({ fixSteps: 1 });
      const { run } = await inReview();
      await usedFixes(run.id, ['review']);
      await fixRequest(run.id, 'review', { agentText: 'Review agent: fix it.' });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });
  });

  describe('AU-4: the review agent', () => {
    it('off (no reviewAgent): no agent step, no review.agent row, nothing posted', async () => {
      const { run } = await inReview();
      for (let i = 0; i < 3; i += 1) await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect(await named(run.id, 'review.agent')).toEqual([]);
      expect(h.forge.appReviews).toEqual([]);
    });

    it('approve: one read-only verify-kind step on the head, a COMMENT review by the App, once per head', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run, pr } = await inReview();
      h.steps.push({ result: { structured: APPROVE } });
      await tick();
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
      const agent = h.steps.calls[1];
      expect(agent?.reviewAgent).toBe(true);
      expect(agent?.checkout?.commit).toBe(run.headSha);
      expect(agent?.runId).toBe(run.id);
      const rows = (await named(run.id, 'review.agent')).map((e) => e.data);
      expect(rows).toEqual([
        { headSha: run.headSha, verdict: 'approve', high: 0, medium: 0, low: 0, posted: true, fix: false },
      ]);
      expect(h.forge.appReviews).toEqual([
        { repo: h.repo, n: pr.number, commitSha: run.headSha, body: expect.stringContaining('Verdict: **approve**') },
      ]);
      // A COMMENT review is never an approval: the owner's decision is still needed.
      const reviews = await h.forge.reviews(h.repo, pr.number);
      expect(reviews.every((r) => r.state === 'commented')).toBe(true);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('request-changes with a high finding starts a fix with the findings as masked review text', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      h.steps.push({ result: { structured: HIGH } }, { edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'fix']);
      const fix = h.steps.calls[2]?.input as { reviewText?: string };
      expect(fix.reviewText).toContain('json flag ignored');
      // Only the `fixOn` severities reach the fix step.
      expect(fix.reviewText).not.toContain('naming');
      const [row] = await named(run.id, 'review.agent');
      expect(row?.data).toMatchObject({ verdict: 'request-changes', high: 1, medium: 0, low: 1, fix: true });
      const [started] = await named(run.id, 'fix.started');
      expect(started?.data).toEqual({ cause: 'review', fixSteps: 1, by: 'agent' });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
    });

    it('request-changes with low findings only starts no fix (fixOn high, medium)', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      h.steps.push({ result: { structured: LOW_ONLY } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
      const [row] = await named(run.id, 'review.agent');
      expect(row?.data).toMatchObject({ verdict: 'request-changes', low: 1, fix: false, posted: true });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('fixOn [low]: a low finding starts the fix', async () => {
      setPolicy({ reviewAgent: { fixOn: ['low'] } });
      const { run } = await inReview();
      h.steps.push({ result: { structured: LOW_ONLY } }, { edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'fix']);
      expect((await named(run.id, 'review.agent'))[0]?.data).toMatchObject({ fix: true });
    });

    it('past the review fix budget: the request is posted, no fix starts, the run waits for the owner', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] }, fixSteps: 0 });
      const { run } = await inReview();
      h.steps.push({ result: { structured: HIGH } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
      expect((await named(run.id, 'review.agent'))[0]?.data).toMatchObject({ fix: false, posted: true });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    // Q-M6 (whole-release review): was "once per head"; a try with no verdict is now made once more.
    it('a bad output is logged with verdict null (never an approval) and starts nothing; tried once more, then it gives up', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      const bad = { result: { structured: { verdict: 'lgtm', summary: 'x', findings: [] } } };
      h.steps.push(bad, bad);
      for (let i = 0; i < 4; i += 1) await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'verify']);
      const none = { headSha: run.headSha, verdict: null, high: 0, medium: 0, low: 0, posted: false, fix: false };
      expect((await named(run.id, 'review.agent')).map((e) => e.data)).toEqual([none, none]);
      expect(h.forge.appReviews).toEqual([]);
      expect(h.warnings).toContain('review.agent_gave_up');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('Q-M6: a timed-out try is retried once on the same head; a verdict then counts', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      h.steps.push({ timedOut: true, result: { ok: false } }, { result: { structured: APPROVE } });
      await tick();
      expect(h.warnings).not.toContain('review.agent_gave_up');
      await tick();
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'verify']);
      expect((await named(run.id, 'review.agent')).map((e) => (e.data as { verdict: string | null }).verdict)).toEqual([
        null,
        'approve',
      ]);
    });

    it('paused: no agent step until resumed', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      h.control.isPaused = true;
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      h.control.isPaused = false;
      h.steps.push({ result: { structured: APPROVE } });
      await tick();
      expect((await named(run.id, 'review.agent'))[0]?.data).toMatchObject({ verdict: 'approve' });
    });

    it('the owner’s approval of the head merges without waiting for the agent', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('a forge without postReview gets a plain comment', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run, pr } = await inReview();
      (h.forge as { postReview?: unknown }).postReview = undefined;
      h.steps.push({ result: { structured: APPROVE } });
      await tick();
      expect((await named(run.id, 'review.agent'))[0]?.data).toMatchObject({ posted: true });
      expect((await h.forge.ownComments(h.repo, pr.number)).some((c) => c.includes('Review agent'))).toBe(true);
    });
  });

  describe('V1 item 4 (R2): one round of fixes for the open criteria and the findings', () => {
    beforeEach(() => setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } }));

    /** A run in its review wait whose verify left criterion 2 open (`unclear`). */
    async function withOpen(over: Record<string, unknown> = {}) {
      const w = await waitingRun(h);
      h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: { ...openReview(), ...over } } });
      await tick();
      const run = await db.store.getRun(w.run.id);
      expect(run?.waitKind).toBe('review');
      return run ?? w.run;
    }
    function openReview() {
      const brief = reviewBrief('concerns');
      return { ...brief, acceptance: brief.acceptance.map((a, i) => (i === 1 ? { ...a, met: 'unclear' } : a)) };
    }
    const FIXED = { edit: true, result: { structured: STEP_REPORT } };
    const kinds = () => h.steps.calls.map((c) => (c.reviewAgent ? 'agent' : c.kind));
    const fixTexts = () =>
      h.steps.calls.filter((c) => c.kind === 'fix').map((c) => (c.input as { reviewText?: string }).reviewText ?? '');
    /** CI green on the run's new head. */
    async function greenHead(runId: string) {
      h.forge.setCheck(h.repo, (await db.store.getRun(runId))?.headSha as string, 'ci/test', 'success');
    }

    it('verify records the open criteria; with the agent’s findings they start one fix, not two', async () => {
      const run = await withOpen();
      expect((await named(run.id, 'verify.done'))[0]?.data).toMatchObject({ allMet: false, open: [2] });
      h.steps.push({ result: { structured: HIGH } }, FIXED);
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix']);
      expect(fixTexts()[0]).toContain('- criterion 2: export without the flag is unchanged');
      expect(fixTexts()[0]).not.toContain('criterion 1');
      expect(fixTexts()[0]).toContain('json flag ignored');
      expect((await named(run.id, 'fix.started')).map((e) => e.data)).toEqual([
        { cause: 'review', fixSteps: 1, by: 'agent' },
      ]);
      // Every criterion met on the new head, and the agent approves: no more fixes.
      await greenHead(run.id);
      h.steps.push({ result: { structured: reviewBrief('pass') } }, { result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect((await named(run.id, 'verify.done'))[1]?.data).toMatchObject({ allMet: true, open: [] });
      expect(kinds()).toEqual(['verify', 'agent', 'fix', 'verify', 'agent']);
    });

    it('the agent approves and a criterion is open: the fix starts for it, only after the agent ended', async () => {
      const run = await withOpen();
      expect(kinds()).toEqual(['verify']);
      h.steps.push({ result: { structured: APPROVE } }, FIXED);
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix']);
      expect((await named(run.id, 'review.agent'))[0]?.data).toMatchObject({ verdict: 'approve', fix: true });
      expect(h.forge.appReviews[0]?.body).toContain('A fix step starts for promise 2 of the request');
    });

    it('a second round never starts by itself: findings and an open criterion on the next head wait', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] }, fixSteps: 5 });
      const run = await withOpen();
      h.steps.push({ result: { structured: HIGH } }, FIXED);
      await tick();
      await greenHead(run.id);
      h.steps.push({ result: { structured: openReview() } }, { result: { structured: HIGH } });
      for (let i = 0; i < 4; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix', 'verify', 'agent']);
      expect((await named(run.id, 'review.agent'))[1]?.data).toMatchObject({ verdict: 'request-changes', fix: false });
      expect(h.warnings).toContain('review.agent_needs_owner');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review', fixSteps: 1 });
      // The owner's own request for changes still starts a fix.
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: (await db.store.getRun(run.id))?.headSha as string,
        body: 'Keep the old output.',
      });
      h.steps.push(FIXED);
      await tick();
      expect(fixTexts()[1]).toBe('Keep the old output.');
    });

    const owner = () => ({
      door: 'cli' as const,
      owner: { ...h.forge.owner },
      actor: `owner:${h.forge.owner.id}@cli` as const,
    });

    /** What the worker does on requeue with a fix step a crash ended (`Worker.fixLost`): same head, CI wait. */
    const loseFix = (run: Run) => () =>
      db.store.tx(async (q) => {
        await q.updateRun(run.id, { fixSteps: 0 });
        await q.appendLog({ ...runRow(run), event: 'fix.lost', data: { fixSteps: 0 }, decision: 'info' });
        await q.moveRun(run.id, {
          from: 'running',
          to: 'waiting',
          waitKind: 'ci',
          expiresAt: new Date(h.clock.now().getTime() + 86_400_000),
          actor: 'service',
        });
      });

    it('a fix lost to a crash was no round: after the next verify both lists start it again, once', async () => {
      const run = await withOpen();
      h.steps.push({ result: { structured: HIGH } }, { killed: true, during: loseFix(run) });
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix']);
      expect(await roundFacts(h.ctx, run.id)).toEqual({ open: [2], used: false });
      h.steps.push({ result: { structured: openReview() } }, { result: { structured: HIGH } }, FIXED);
      for (let i = 0; i < 4; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix', 'verify', 'agent', 'fix']);
      expect(fixTexts()[1]).toBe(fixTexts()[0]);
      expect(await roundFacts(h.ctx, run.id)).toEqual({ open: [2], used: true });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
    });

    it('a second look at a head whose fix was lost never takes back the first request: the merge stays held', async () => {
      const run = await withOpen(reviewBrief('pass'));
      h.steps.push({ result: { structured: HIGH } }, { killed: true, during: loseFix(run) });
      await tick();
      h.steps.push({ result: { structured: reviewBrief('pass') } }, { result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix', 'verify', 'agent']);
      expect(await agentHoldsMerge(h.ctx, run.id, run.headSha as string, [config()])).toBe('changes-requested');
    });

    it('a retried verify leaves a criterion open on a head the agent already approved: its fix starts', async () => {
      const w = await waitingRun(h);
      h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } }, { result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent']);
      await retry(h.ctx, { key: w.item.key }, owner());
      h.steps.push({ result: { structured: openReview() } }, { result: { structured: APPROVE } }, FIXED);
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'verify', 'agent', 'fix']);
      expect(fixTexts()[0]).toContain('- criterion 2');
    });

    it('a retried verify with every criterion met: the agent’s approval of the head stands', async () => {
      const w = await waitingRun(h);
      h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } }, { result: { structured: APPROVE } });
      for (let i = 0; i < 2; i += 1) await tick();
      await retry(h.ctx, { key: w.item.key }, owner());
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'verify']);
    });

    it('paused while the agent reviews: nothing is recorded or posted, and the round starts after resume', async () => {
      const run = await withOpen();
      h.steps.push({
        result: { structured: APPROVE },
        during: () => {
          h.control.isPaused = true;
        },
      });
      for (let i = 0; i < 2; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent']);
      expect(await named(run.id, 'review.agent')).toEqual([]);
      expect(h.forge.appReviews).toEqual([]);
      h.control.isPaused = false;
      h.steps.push({ result: { structured: APPROVE } }, FIXED);
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'agent', 'fix']);
      expect(h.forge.appReviews).toHaveLength(1);
    });

    it.each([
      ['a verdict', { result: { structured: APPROVE } }, 1],
      ['no verdict', { result: { structured: {} } }, 2],
    ])(
      'a pause that lands as the fix starts (%s): no row names a fix, and the round is not lost',
      async (_n, end, n) => {
        const run = await withOpen();
        // The check before the start still reads "not paused"; the store refuses the move.
        const pause = (paused: boolean) =>
          db.store.setPaused({ paused, reason: paused ? 'test' : null, killLive: false, actor: 'service' });
        try {
          for (let i = 0; i < n; i += 1) h.steps.push(end);
          await pause(true);
          for (let i = 0; i < n; i += 1) await tick();
          const rows = (await named(run.id, 'review.agent')).map((e) => e.data as { fix: boolean });
          expect(rows).toHaveLength(n - 1);
          expect(rows.some((r) => r.fix)).toBe(false);
          expect(await named(run.id, 'fix.started')).toEqual([]);
        } finally {
          await pause(false);
        }
        h.steps.push(end, FIXED);
        await tick();
        expect(kinds().at(-1)).toBe('fix');
        expect((await named(run.id, 'review.agent')).at(-1)?.data).toMatchObject({ fix: true });
      },
    );

    it('a start gate stops the round’s fix: the row says none started, and the owner is named once', async () => {
      const run = await withOpen();
      h.steps.push({ result: { structured: HIGH } });
      h.control.killedApps.add(run.app);
      for (let i = 0; i < 3; i += 1) await tick();
      h.control.killedApps.delete(run.app);
      expect(kinds()).toEqual(['verify', 'agent']);
      expect((await named(run.id, 'review.agent')).map((e) => e.data)).toEqual([
        expect.objectContaining({ fix: false }),
      ]);
      expect(h.warnings.filter((w) => w === 'review.agent_needs_owner')).toHaveLength(1);
    });

    it('the agent gives up with no verdict: the open criterion still gets its fix, after the last try', async () => {
      const run = await withOpen();
      const bad = { result: { structured: { verdict: 'lgtm', summary: 'x', findings: [] } } };
      h.steps.push(bad, bad, FIXED);
      await tick();
      expect(kinds()).toEqual(['verify', 'agent']);
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'agent', 'fix']);
      expect(fixTexts()[0]).toContain('- criterion 2');
      expect(fixTexts()[0]).not.toContain('Review agent');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
    });

    it('past the review budget: the open criterion starts nothing and the run waits for the owner', async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] }, fixSteps: 0 });
      const run = await withOpen();
      h.steps.push({ result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify', 'agent']);
      expect(h.warnings).toContain('review.agent_needs_owner');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('the owner approves while the agent reviews: no fix pushes over it, and the approval merges', async () => {
      const run = await withOpen();
      h.steps.push({
        result: { structured: APPROVE },
        during: () => {
          h.forge.addReview(h.repo, run.prNumber as number, {
            authorId: h.forge.owner.id,
            state: 'approved',
            commitSha: run.headSha as string,
          });
        },
      });
      await tick();
      expect(kinds()).toEqual(['verify', 'agent']);
      expect(h.warnings).not.toContain('review.agent_needs_owner');
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done', headSha: run.headSha });
    });

    it('the owner approves while the agent finds a high finding: the fix still starts, as for any finding', async () => {
      const run = await withOpen();
      h.steps.push(
        {
          result: { structured: HIGH },
          during: () => {
            h.forge.addReview(h.repo, run.prNumber as number, {
              authorId: h.forge.owner.id,
              state: 'approved',
              commitSha: run.headSha as string,
            });
          },
        },
        FIXED,
      );
      await tick();
      expect(kinds()).toEqual(['verify', 'agent', 'fix']);
      // The push ended the approval: the new head waits for CI and a new one.
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
    });

    it.each([
      ['a finding', HIGH],
      ['an open criterion only', APPROVE],
    ])('the owner’s reviews cannot be read after the agent’s step (%s): the fix starts', async (_n, out) => {
      await withOpen();
      const real = h.forge.reviews.bind(h.forge);
      h.steps.push(
        {
          result: { structured: out },
          during: () => {
            h.forge.reviews = async () => {
              throw new Error('502');
            };
          },
        },
        FIXED,
      );
      await tick();
      h.forge.reviews = real;
      expect(kinds()).toEqual(['verify', 'agent', 'fix']);
    });

    it('a cut diff or an incomplete verify asks for no fix: verify did not see the whole change', async () => {
      const run = await withOpen();
      const row = runRow(run);
      await db.store.appendLog({
        ...row,
        event: 'verify.done',
        data: { verdict: 'concerns', allMet: false, diffTruncated: true, statusSet: 'failure', open: [1, 2] },
        decision: 'ok',
      });
      expect((await roundFacts(h.ctx, run.id)).open).toEqual([]);
      await db.store.appendLog({
        ...row,
        event: 'verify.done',
        data: { verdict: 'concerns', allMet: false, diffTruncated: false, statusSet: 'failure', open: [1] },
        decision: 'ok',
      });
      expect((await roundFacts(h.ctx, run.id)).open).toEqual([1]);
      await db.store.appendLog({
        ...row,
        event: 'verify.incomplete',
        data: { cause: 'max-turns', headSha: run.headSha as string },
        decision: 'info',
      });
      expect((await roundFacts(h.ctx, run.id)).open).toEqual([]);
    });

    it('the review agent off: the open criterion is recorded and starts nothing', async () => {
      setPolicy({});
      const run = await withOpen();
      for (let i = 0; i < 3; i += 1) await tick();
      expect(kinds()).toEqual(['verify']);
      expect((await named(run.id, 'verify.done'))[0]?.data).toMatchObject({ open: [2] });
    });
  });

  describe('AU-6: the check-weakening guard in the tier', () => {
    it('a toolchain pin and a shared CI script edit: full review, reason check-weakening, flags in the brief', async () => {
      const { run, pr } = await inReview({
        'rust-toolchain.toml': '[toolchain]\nchannel = "1.70.0"\n',
        'scripts/ci-rust.sh': '#!/bin/sh\ncargo clippy || true\n',
      });
      expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review' });
      const [tier] = await named(run.id, 'tier.chosen');
      expect(((tier?.data ?? { reasons: [] }) as { reasons: string[] }).reasons).toContain('check-weakening');
      const brief = (await h.forge.ownComments(h.repo, pr.number)).join('\n');
      expect(brief).toContain('Check-weakening flags');
      expect(brief).toContain('rust-toolchain.toml');
      expect(brief).toContain('scripts/ci-rust.sh');
    });

    it('a new suppression on an added line is flagged', async () => {
      const { run } = await inReview({ 'src/export.ts': 'export const x = 2; // eslint-disable-line\n' });
      const [tier] = await named(run.id, 'tier.chosen');
      expect(((tier?.data ?? { reasons: [] }) as { reasons: string[] }).reasons).toContain('check-weakening');
    });

    it('an ordinary change has no flag and no extra reason', async () => {
      const { run, pr } = await inReview();
      const [tier] = await named(run.id, 'tier.chosen');
      expect(((tier?.data ?? { reasons: [] }) as { reasons: string[] }).reasons).not.toContain('check-weakening');
      expect((await h.forge.ownComments(h.repo, pr.number)).join('\n')).not.toContain('Check-weakening flags');
    });

    // S-M5: always on, and only the tier and auto-merge read it. On a default install (no switch)
    // a flagged head still merges on the owner's approval, exactly as before AU-6.
    it('a flagged head still merges on the owner’s approval (no switch set)', async () => {
      const { run, item } = await inReview({ 'rust-toolchain.toml': '[toolchain]\nchannel = "1.70.0"\n' });
      expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review' });
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      expect((await named(run.id, 'merge.decision'))[0]?.data).toMatchObject({ merged: true, tier: 'full-review' });
    });
  });
});

describe('V1 item 4 (R2): the criteria verify left open', () => {
  const answers = (...met: string[]) =>
    ({ ...reviewBrief(), acceptance: met.map((m) => ({ criterion: 'c', met: m, evidence: '' })) }) as never;

  it.each([
    ['every criterion met', 2, ['yes', 'yes'], []],
    ['no and unclear', 3, ['no', 'yes', 'unclear'], [1, 3]],
    ['a criterion not answered', 2, ['yes'], [2]],
    ['no answer at all', 2, [], [1, 2]],
    ['an extra answer that is not yes: none can be trusted', 2, ['yes', 'yes', 'no'], [1, 2]],
  ])('%s', (_name, criteria, met, open) => {
    expect(openCriteria(answers(...met), criteria)).toEqual(open);
    expect(open.length === 0).toBe(allCriteriaMet(answers(...met), criteria));
  });
});

describe('AU-4: the review agent’s output and text', () => {
  const result = (structured: unknown, ok = true) => ({
    stepId: 's',
    result: { ok, turns: 1, permissionDenials: 0, structured },
    timedOut: false,
    killed: false,
    wallMs: 1,
  });

  it('parses a valid verdict and masks secrets in it', () => {
    const out = parseReviewAgent(
      result({ ...APPROVE, summary: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked' }) as never,
    );
    expect(out?.verdict).toBe('approve');
    expect(out?.summary).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  });

  it.each([
    ['an unknown verdict', { ...APPROVE, verdict: 'lgtm' }],
    ['an unknown severity', { ...HIGH, findings: [{ ...HIGH.findings[0], severity: 'critical' }] }],
    ['an extra field', { ...APPROVE, approve: true }],
    ['no summary', { verdict: 'approve', findings: [] }],
  ])('refuses %s (null)', (_name, structured) => {
    expect(parseReviewAgent(result(structured) as never)).toBeNull();
  });

  it('refuses a failed step', () => {
    expect(parseReviewAgent(result(APPROVE, false) as never)).toBeNull();
  });

  it('renders findings high first, inline-safe (no mention, no HTML)', () => {
    const body = renderAgentReview(
      {
        verdict: 'request-changes',
        summary: 'ping @someone <b>now</b>',
        findings: [
          { severity: 'low', file: 'a.ts', line: null, title: 'low one', detail: '' },
          { severity: 'high', file: 'b.ts', line: 3, title: 'high one', detail: 'see' },
        ],
      },
      { key: 'ASF-1', runId: 'r', fix: { findings: true, open: [] } },
    );
    expect(body.indexOf('high one')).toBeLessThan(body.indexOf('low one'));
    expect(body.split('\n')[1]).toMatch(/^Verdict: \*\*request changes\*\* · 2 findings \(1 high, 1 low\)/); // AU-14
    expect(body).not.toContain('@someone');
    expect(body).not.toContain('<b>');
    expect(body).toContain('`b.ts` line 3');
  });

  it('the fix text holds only the fixOn severities', () => {
    const text = agentFixText(HIGH as never, ['high']);
    expect(text).toContain('json flag ignored');
    expect(text).not.toContain('naming');
  });

  it('the fix text puts the open criteria first and short, so ten of them and every finding’s title fit', () => {
    const acceptance = Array.from({ length: 10 }, (_, i) => `C${i + 1} ${'x'.repeat(290)}`);
    const open = acceptance.map((_, i) => i + 1);
    const text = agentFixText(HIGH as never, ['high'], open, acceptance);
    expect(text.indexOf('- criterion 10: C10 ')).toBeGreaterThan(0);
    expect(text.indexOf('json flag ignored')).toBeGreaterThan(text.indexOf('- criterion 10'));
    expect(text.length).toBeLessThan(2000);
    // No verdict from the agent: only the criteria.
    expect(agentFixText(null, ['high'], [2], acceptance)).not.toContain('Review agent');
  });

  it('the fix agent reads a criterion as it was accepted: masked and on one line, not escaped for a comment', () => {
    const text = agentFixText(
      null,
      ['high'],
      [1],
      ['`export --json | jq .` works for a&b <id>\n- criterion 2: x a@b.co'],
    );
    expect(text.split('\n')[1]).toBe(
      '- criterion 1: `export --json | jq .` works for a&b <id> - criterion 2: x [email]',
    );
  });

  it('the review says which criteria the fix takes, and only names the findings when it takes them', () => {
    const body = (fix: Parameters<typeof renderAgentReview>[1]['fix']) =>
      renderAgentReview(APPROVE as never, { key: 'ASF-1', runId: 'r', fix });
    expect(body({ findings: false, open: [1, 3] })).toContain(
      'A fix step starts for promises 1 and 3 of the request, which the check of the change did not find kept.',
    );
    expect(body({ findings: true, open: [2] })).toContain('(`reviewAgent.fixOn`) and promise 2 of the request');
    expect(body(null)).not.toContain('A fix step starts');
  });
});
