// Lifecycle review fixes in the review module (core/.build/review/lifecycle.md): a pause that
// lands after the poller's own check starts no fix or verify (M1), no merge or publish after a
// kill (m1), the CI wait expires (m3), a merge needs green checks (m4), and the run's wall clock
// counts every step (m6). Real store (dev-pg) and FakeForge, WP-12/13 stubbed.
import type { RunLogEntry } from '@asf/api';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StepPaused } from '../context.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const DAY = 24 * 60 * 60 * 1000;
const d = baseUrl ? describe : describe.skip;

d('review lifecycle fixes', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const named = async (runId: string, event: string): Promise<RunLogEntry[]> =>
    (await h.ctx.store.listLog({ runId })).filter((e) => e.event === event);

  beforeAll(async () => {
    db = await freshDatabase('review_life');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
  });
  afterEach(async () => {
    await db.store.setPaused({ paused: false, reason: null, killLive: false, actor: 'service' });
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  const green = (head: string) => h.forge.setCheck(h.repo, head, 'ci/test', 'success');

  async function inReview() {
    const w = await waitingRun(h);
    await green(w.run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
    return w;
  }

  function approve(run: { prNumber: number | null; headSha: string | null }) {
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
    });
  }

  it('M1: a pause that lands after the poller checked starts no fix: the run keeps waiting on CI', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    // The stub control still answers "not paused"; the store's flag is what the start move reads.
    await db.store.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 0 });
    expect(await named(run.id, 'fix.started')).toEqual([]);
  });

  it('M1: a verify the executor refuses as paused leaves the run waiting, verified after resume', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ throws: new StepPaused() });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
  });

  it('M1: a fix the executor refuses as paused fails the run `interrupted` and publishes nothing', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ throws: new StepPaused() });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(h.publisher.calls).toBe(0);
  });

  it('m1: a kill that lands while the merge facts are read merges nothing', async () => {
    const { run } = await inReview();
    approve(run);
    const reviews = h.forge.reviews.bind(h.forge);
    h.forge.reviews = async (r, n) => {
      const out = await reviews(r, n);
      await h.control.kill(run.id, 'killed', 'service');
      return out;
    };
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('open');
    expect((await named(run.id, 'merge.decision')).filter((e) => (e.data as { merged: boolean }).merged)).toEqual([]);
  });

  it('m1: a kill that lands during the forge merge waits for it and finds the run done', async () => {
    const { run, item } = await inReview();
    approve(run);
    const merge = h.forge.merge.bind(h.forge);
    let mergeStarted: () => void = () => {};
    const started = new Promise<void>((r) => {
      mergeStarted = r;
    });
    let goOn: () => void = () => {};
    const proceed = new Promise<void>((r) => {
      goOn = r;
    });
    h.forge.merge = async (...args) => {
      mergeStarted();
      await proceed;
      return merge(...args);
    };
    const polling = tick();
    await started;
    // The owner's kill arrives (another request) while the forge merges: it waits on the run lock.
    let killSettled = false;
    const kill = h.control
      .kill(run.id, 'killed', 'service')
      .catch((e: unknown) => e)
      .finally(() => {
        killSettled = true;
      });
    await new Promise((r) => setTimeout(r, 150));
    expect(killSettled).toBe(false);
    goOn();
    await polling;
    await kill;
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
    expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('merged');
  });

  it('m1: a kill after a fix step ended publishes nothing', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    const runStep = h.steps.runStep.bind(h.steps);
    h.steps.runStep = async (i) => {
      const res = await runStep(i);
      await h.control.kill(run.id, 'killed', 'service');
      return res;
    };
    await tick();
    expect(h.publisher.calls).toBe(0);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
  });

  it('m3: a run stuck waiting on CI is cancelled `expired` at its deadline', async () => {
    const { run, item } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/stuck', 'pending');
    expect((await db.store.getRun(run.id))?.expiresAt).toBeInstanceOf(Date);
    h.clock.advance(13 * DAY);
    await tick();
    expect((await db.store.getRun(run.id))?.state).toBe('waiting');
    h.clock.advance(1 * DAY + 1000);
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    expect((await db.store.getWorkItem(item.id))?.state).toBe('cancelled');
  });

  it('m3: a CI-wait run whose PR cannot be read still expires', async () => {
    const { run } = await waitingRun(h);
    await db.store.updateRun(run.id, { prNumber: null });
    await tick();
    expect((await db.store.getRun(run.id))?.state).toBe('waiting');
    h.clock.advance(14 * DAY + 1000);
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
  });

  it('m4: an approved PR with no CI checks at all is not merged by the service (§12: checks green)', async () => {
    const { run } = await waitingRun(h);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    h.clock.advance(61_000);
    await tick();
    expect((await db.store.getRun(run.id))?.waitKind).toBe('review');
    // Only factory/verify is on the head; the repo's own CI has no check.
    approve(run);
    await tick();
    expect((await db.store.getRun(run.id))?.state).toBe('waiting');
    expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('open');
    expect((await named(run.id, 'merge.decision')).map((e) => (e.data as { check: string }).check)).toEqual([
      'checks-not-green',
    ]);
  });

  it('m6: each step adds its wall time and turns to the run once', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ wallMs: 90_000, result: { structured: reviewBrief('pass'), turns: 4 } });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ wallMs: 5 * 60_000 + 90_000, turns: 4 });
  });
});
