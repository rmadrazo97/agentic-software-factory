// AU-12: a factory pull request that conflicts with its base gets a conflict fix (merge the base
// into the branch and resolve, keeping both sides' intent; run the app's checks), on its own
// budget (one by default), apart from the checks and review fix budget. When it is spent or the
// step fails, the item says "needs you: conflict", and the run waits for the person's push.
// On the real store (dev-pg) and FakeForge (a real git conflict), with WP-12/13 stubbed.
// S-M5: only behind a switch (`conflictSteps`, `fixSteps` or the autopilot). These tests set
// `conflictSteps: 1` unless they say otherwise; with no switch a conflict goes on as before AU-12.
import type { EffectiveConfig, RunLogEntry } from '@asf/api';
import { git } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleNeedsYou } from '../intake/needs-you.js';
import { CONFLICT_STEPS_DEFAULT, conflictBudget, conflictFixOn } from './conflict.js';
import { conflictState } from './conflict-state.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;

d('conflict fix (AU-12)', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const named = async (runId: string, event: string): Promise<RunLogEntry[]> =>
    (await h.ctx.store.listLog({ runId })).filter((e) => e.event === event);

  beforeAll(async () => {
    db = await freshDatabase('conflict');
  });
  afterAll(async () => {
    await db?.drop();
  });
  /** S-M5: the applied policy with `over` (a switch, or none). */
  function setPolicy(over: Partial<EffectiveConfig['policy']>) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, over);
  }

  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    setPolicy({ conflictSteps: 1 }); // S-M5: the switch (these tests ran with no switch before it)
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service');
    }
    await h.forge.cleanup();
  });

  let bases = 2;
  /** A waiting run whose pull request conflicts with its base: the base changed the same line. */
  async function conflicting() {
    bases += 1;
    const w = await waitingRun(h);
    const main = await h.forge.defaultBranch(h.repo);
    await h.forge.pushAs(h.repo, main.name, {
      authorId: h.forge.owner.id,
      files: { 'src/export.ts': `export const x = ${bases};\n` },
    });
    const base = (await h.forge.defaultBranch(h.repo)).sha;
    expect((await h.forge.getPR(h.repo, w.pr.number)).mergeable).toBe(false);
    return { ...w, base };
  }

  it('starts one fix step on the merge of the base into the head, then CI again; fixSteps is untouched', async () => {
    const { run, base } = await conflicting();
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(h.steps.calls).toHaveLength(1);
    const call = h.steps.calls[0];
    expect(call?.kind).toBe('fix');
    expect(call?.input).toMatchObject({
      kind: 'fix',
      failedChecks: [],
      conflict: { baseSha: base, paths: ['src/export.ts'] },
    });
    expect(call?.input).not.toHaveProperty('reviewText');
    // The checkout is the merge commit: parents the run's head, then the base; markers in the file.
    const merge = call?.checkout?.commit as string;
    const { gitDir } = await h.forge.mirror(h.repo);
    const parents = (await git(['rev-list', '--parents', '-n', '1', merge], { gitDir })).stdout.trim().split(' ');
    expect(parents.slice(1)).toEqual([run.headSha, base]);
    const file = (await git(['cat-file', 'blob', `${merge}:src/export.ts`], { gitDir })).stdout;
    expect(file).toMatch(/^<{7} /mu);
    // The publisher is told the merge, so it makes it again and pushes a merge commit.
    expect(h.publisher.extras.at(-1)?.merge).toEqual({ commit: merge, base, conflicted: ['src/export.ts'] });
    const after = await db.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 0, tier: null });
    expect((await named(run.id, 'fix.started'))[0]?.data).toEqual({ cause: 'conflict', fixSteps: 0, conflictSteps: 1 });
    expect(h.forge.comments(h.repo, run.prNumber as number).at(-1)).toContain('Conflict fix 1');
    expect(await named(run.id, 'conflict.needs_you')).toHaveLength(0);
  });

  it('the budget is one by default: a conflict again is handed to a person, once per head', async () => {
    expect(CONFLICT_STEPS_DEFAULT).toBe(1);
    setPolicy({ fixSteps: 2 }); // S-M5: switched on by fixSteps, conflictSteps absent: the default
    const { run, item } = await conflicting();
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick(); // the stub publish leaves the conflict in place
    await tick();
    await tick();
    expect(h.steps.calls).toHaveLength(1);
    const now = await db.store.getRun(run.id);
    const rows = await named(run.id, 'conflict.needs_you');
    expect(rows.map((r) => r.data)).toEqual([
      { headSha: now?.headSha, baseSha: null, why: 'budget', conflictSteps: 1 },
    ]);
    expect(now).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    // The item says so plainly.
    const out = await handleNeedsYou(h.ctx, {});
    const row = out.rows.find((r) => r.kind === 'run-pr' && r.key === item.key);
    expect(row).toMatchObject({ kind: 'run-pr', needs: 'conflict', tier: 'full-review', runId: run.id });
    // The person's push moves the head: the hand-over is for the old head; the run carries on.
    await h.forge.pushAs(h.repo, run.branch, {
      authorId: h.forge.owner.id,
      files: { 'src/export.ts': `export const x = ${bases};\nexport const json = true;\n` },
    });
    await tick();
    expect((await db.store.getRun(run.id))?.headSha).not.toBe(now?.headSha);
    const later = await handleNeedsYou(h.ctx, {});
    expect(later.rows.find((r) => r.kind === 'run-pr' && r.key === item.key)).toBeUndefined();
  });

  it('a step that fails, or leaves conflict markers, hands the pull request to a person; the run waits', async () => {
    const a = await conflicting();
    h.steps.push({ edit: true, result: { ok: false } });
    await tick();
    expect((await named(a.run.id, 'conflict.needs_you')).map((r) => (r.data as { why: string }).why)).toEqual([
      'step-failed',
    ]);
    expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    await h.control.kill(a.run.id, 'killed', 'service');

    const b = await conflicting();
    h.publisher.next = 'refuse-conflict';
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(
      (await named(b.run.id, 'conflict.needs_you')).map((r) => [
        (r.data as { why: string }).why,
        (r.data as { baseSha: string | null }).baseSha,
      ]),
    ).toEqual([['unresolved', b.base]]);
    expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 0 });
  });

  it.each([
    ['with its files', true],
    ['without files', false],
  ])('a step that reports a blocker, %s: nothing is published, the run parks blocked', async (_label, edit) => {
    const { run } = await conflicting();
    const token = `ghp_${'b'.repeat(36)}`;
    const blocker = { kind: 'rule-conflict', reason: `Both sides rename the same flag (${token}).` };
    h.steps.push({ edit, result: { structured: { ...STEP_REPORT, blocker } } });
    await tick();
    const after = await db.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'blocked', headSha: run.headSha, fixSteps: 0 });
    expect(await db.store.getText(after?.blockerTextId as string)).toBe(
      'Both sides rename the same flag ([github-token]).',
    );
    expect((await named(run.id, 'run.blocked')).map((r) => r.data)).toEqual([{ step: 'fix', kind: 'rule-conflict' }]);
    const comments = h.forge.comments(h.repo, run.prNumber as number);
    expect(comments.filter((c) => c.includes('This run is blocked'))).toHaveLength(1);
    expect(comments.join()).not.toContain(token);
    expect(comments.join()).not.toContain('Conflict fix 1');

    // Parked for the owner: no second step, no hand-over row, no kept report.
    await tick();
    expect(h.steps.calls).toHaveLength(1);
    expect(h.publisher.calls).toBe(0);
    expect(await named(run.id, 'conflict.needs_you')).toHaveLength(0);
    expect(await db.store.listStepReports(run.id)).toEqual([]);
  });

  // V1 plan, item 7
  it('an undo gets no agent: a conflict is handed to a person, and red checks fail the run', async () => {
    const undone = async () => {
      const c = await conflicting();
      const ids = { runId: c.run.id, workItemId: c.run.workItemId };
      await db.store.startStep({ ...ids, kind: 'undo', mcpTokenHash: null, actor: 'service' });
      const step = (await db.store.listSteps({ runId: c.run.id })).at(-1);
      const end = { exitCode: null, timedOut: false, turns: null, reportedCostUsd: null, permissionDenials: 0 };
      await db.store.finishStep(step?.id as string, { ...end, state: 'ok', errorCode: null, wallMs: 1 }, 'service');
      return c.run;
    };
    const a = await undone();
    await tick();
    expect((await named(a.id, 'conflict.needs_you')).map((r) => (r.data as { why: string }).why)).toEqual(['budget']);
    await h.control.kill(a.id, 'killed', 'service');

    const b = await undone();
    h.forge.setMergeable(h.repo, b.prNumber as number, true);
    h.forge.setCheck(h.repo, b.headSha as string, 'ci/test', 'failure');
    await tick();
    expect(await db.store.getRun(b.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    expect(h.steps.calls).toEqual([]);
  });

  it('its budget is apart from the checks budget: red checks after a conflict fix still get a fix', async () => {
    const { run } = await conflicting();
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    const head = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.setMergeable(h.repo, run.prNumber as number, true);
    h.forge.setCheck(h.repo, head, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(h.steps.calls.map((c) => (c.input as { conflict?: unknown }).conflict !== undefined)).toEqual([true, false]);
    expect((await named(run.id, 'fix.started')).map((r) => r.data)).toEqual([
      { cause: 'conflict', fixSteps: 0, conflictSteps: 1 },
      { cause: 'checks', fixSteps: 1 },
    ]);
  });

  it('starts nothing while paused or the app is killed; GitHub still computing (null) is not a conflict', async () => {
    const { run } = await conflicting();
    h.control.isPaused = true;
    await tick();
    h.control.isPaused = false;
    h.control.killedApps.add(run.app);
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect(await named(run.id, 'conflict.needs_you')).toHaveLength(0);
    h.control.killedApps.clear();
    h.forge.setMergeable(h.repo, run.prNumber as number, null);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'pending');
    await tick();
    expect(h.steps.calls).toHaveLength(0);
  });

  it('a lost conflict fix is uncounted from its own budget', async () => {
    const { run } = await conflicting();
    const row = { workItemId: run.workItemId, runId: run.id, stepId: null, reason: null, actor: 'service' } as const;
    await db.store.appendLog({
      ...row,
      event: 'fix.started',
      data: { cause: 'conflict', fixSteps: 0, conflictSteps: 1 },
      decision: 'ok',
    });
    expect((await conflictState(h.ctx, run.id)).used).toBe(1);
    await db.store.appendLog({ ...row, event: 'fix.lost', data: { fixSteps: 0, cause: 'conflict' }, decision: 'info' });
    expect(await conflictState(h.ctx, run.id)).toEqual({ used: 0, handedHead: null });
  });
  // ---- S-M5: the switch ----
  it('S-M5: on only with conflictSteps, fixSteps or the autopilot; the budget is conflictSteps, else 1', () => {
    const base = effectiveConfig(h.repo, 'a'.repeat(40)).policy;
    expect(conflictFixOn(base)).toBe(false);
    expect(conflictFixOn({ ...base, conflictSteps: 0 })).toBe(true);
    expect(conflictFixOn({ ...base, fixSteps: 0 })).toBe(true);
    expect(conflictFixOn({ ...base, autopilot: { expanded: [], missing: [] } })).toBe(true);
    expect(conflictBudget(base)).toBe(1);
    expect(conflictBudget({ ...base, conflictSteps: 3 })).toBe(3);
  });

  it('S-M5: no switch: no conflict step and no hand-over row; the run goes on as before AU-12', async () => {
    setPolicy({});
    const { run, item } = await conflicting();
    await tick(); // no checks yet: the CI wait, as before
    expect(h.steps.calls).toHaveLength(0);
    // Green checks: verified as before, then the owner's approval is refused `not-mergeable`.
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
    });
    await tick();
    expect((await named(run.id, 'merge.decision')).map((r) => (r.data as { check: string }).check)).toEqual([
      'not-mergeable',
    ]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    expect(await named(run.id, 'fix.started')).toHaveLength(0);
    expect(await named(run.id, 'conflict.needs_you')).toHaveLength(0);
    const row = (await handleNeedsYou(h.ctx, {})).rows.find((r) => r.kind === 'run-pr' && r.key === item.key);
    // V1 plan, item 4: the refused merge is the owner's to solve, and the row says so.
    expect(row).toMatchObject({ needs: 'conflict', handOver: { state: 'decision' } });
  });

  it('S-M5: the autopilot alone turns it on (default budget)', async () => {
    setPolicy({ autopilot: { expanded: [], missing: [] } });
    const { run } = await conflicting();
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(h.steps.calls.map((c) => (c.input as { conflict?: unknown }).conflict !== undefined)).toEqual([true]);
    expect((await named(run.id, 'fix.started'))[0]?.data).toMatchObject({ cause: 'conflict', conflictSteps: 1 });
  });

  it('S-M5: conflictSteps 0 starts no step and hands over at once; 2 allows a second step', async () => {
    setPolicy({ conflictSteps: 0 });
    const a = await conflicting();
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect((await named(a.run.id, 'conflict.needs_you')).map((r) => r.data)).toEqual([
      { headSha: a.run.headSha, baseSha: null, why: 'budget', conflictSteps: 0 },
    ]);
    await h.control.kill(a.run.id, 'killed', 'service');

    setPolicy({ conflictSteps: 2 });
    const b = await conflicting();
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick(); // the stub publish leaves the conflict in place
    await tick();
    await tick();
    expect(h.steps.calls).toHaveLength(2);
    expect(
      (await named(b.run.id, 'fix.started')).map((r) => (r.data as { conflictSteps: number }).conflictSteps),
    ).toEqual([1, 2]);
    expect((await named(b.run.id, 'conflict.needs_you')).map((r) => (r.data as { why: string }).why)).toEqual([
      'budget',
    ]);
  });
});
