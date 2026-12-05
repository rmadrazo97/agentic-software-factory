// Autonomy AU-3, AU-4 and AU-6 through the poller, on the real store and FakeForge.
// - AU-3: absent switches keep v0.1's shared budget of two and the failure reason `checks`; with
//   `fixSteps` red CI and change requests get a budget each; past the review budget the run fails
//   `review`, or with `followUpOnExhausted` hands over to a follow-up item (cancelled `review`).
// - AU-4: with `reviewAgent` the review agent reviews each head once, posts a COMMENT review as the
//   App, and starts a fix for a request with a finding of a `fixOn` severity, within the budget.
// - AU-6: a change that may weaken a check is full review with tier reason `check-weakening`, and
//   the review brief lists the flags. Always on; the owner's approval still merges it (S-M5).
import type { EffectiveConfig } from '@asf/api';
import type { Review } from '@asf/seams';
import { FakeTracker } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFollowUp } from '../items/follow-up.js';
import { trackerUpdatesOf } from '../items/updates.js';
import { agentFixText, parseReviewAgent, renderAgentReview } from './agent.js';
import { type FixNotStarted, startFix } from './fix.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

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
      { key: 'ASF-1', runId: 'r', fix: true },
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
});
