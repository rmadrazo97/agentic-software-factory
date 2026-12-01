// Regression tests for the lifecycle review (core/.build/review/lifecycle.md, probes P1–P6):
// a pause or `kill --all` during the start checks stops the build (M1); a stale model refuses
// only its own run (M2); `maxOpenPRs` is per lane and counts PRs ended runs left open (M3);
// recovery survives a VM that does not answer (M4); a failed step end does not wedge the queue
// (M5); and no publish after a kill (m1), own claims released at start (m8).
import { afterEach, describe, expect, it } from 'vitest';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

async function refusals(world: World, runId: string) {
  return (await world.store.listLog({ runId, limit: 1000 }))
    .filter((e) => e.event === 'run.start_refused')
    .map((e) => e.data);
}

describe.skipIf(!hasDatabase)('M1: pause and kill --all during the start checks (inv-16)', () => {
  it('P3: a pause while the CI check runs leaves the run queued with no step', async () => {
    w = await makeWorld('m1_pause');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      await world.http.call('pause', {});
      return orig(app);
    };
    await w.run.worker.tick();
    expect((await w.store.getFactoryState()).paused).toBe(true);
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(w.publisher.published).toEqual([]);

    w.gates.ciCheck = orig;
    await w.http.call('resume', {});
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);

  it('P4: kill --all while the CI check runs starts no build step', async () => {
    w = await makeWorld('m1_killall');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      await world.http.call('kill', { all: true });
      return orig(app);
    };
    await w.run.worker.tick();
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect((await w.store.getRun(a.run.id))?.state).toBe('queued');
    expect(w.publisher.published).toEqual([]);
  }, 60_000);

  it('a pause after the run turned `running`, before its step began, runs nothing', async () => {
    w = await makeWorld('m1_late_pause');
    const world = w;
    const a = await queuedRun(w);
    const slot = w.store.withSandboxSlot.bind(w.store);
    (w.store as { withSandboxSlot: typeof slot }).withSandboxSlot = async (fn, opts) => {
      await world.http.call('pause', {});
      return slot(fn, opts);
    };
    await w.run.worker.tick();
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(w.publisher.published).toEqual([]);
  }, 60_000);

  it('kill --all after the run turned `running`, before its step registered, cancels it', async () => {
    w = await makeWorld('m1_late_kill');
    const world = w;
    const a = await queuedRun(w);
    let answer: unknown = null;
    const runStep = w.run.steps.runStep.bind(w.run.steps);
    w.run.steps.runStep = async (i) => {
      answer = await world.http.call('kill', { all: true });
      return runStep(i);
    };
    await w.run.worker.tick();
    expect(answer).toMatchObject({ paused: true, cancelled: [{ runId: a.run.id }] });
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(w.publisher.published).toEqual([]);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M2: a stale model refuses only its own run', () => {
  it('P1: the run with a model ID no longer allowed fails `preflight`; the next run starts', async () => {
    w = await makeWorld('m2');
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.db.admin("UPDATE runs SET model_id = 'claude-model-old' WHERE id = $1", [a.run.id]);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await refusals(w, a.run.id)).toEqual([{ check: 'model-not-allowed', rules: ['model-id-mismatch'] }]);
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);

  it('a tier removed from the ceilings fails its run and leaves the rest of the queue moving', async () => {
    w = await makeWorld('m2_tier');
    const a = await queuedRun(w);
    await w.db.admin("UPDATE runs SET model_tier = 'tier/coding-old' WHERE id = $1", [a.run.id]);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect((await w.store.getRun(b.run.id))?.state).toBe('waiting');
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M3: maxOpenPRs per lane (inv-08)', () => {
  function laneOf(world: World, maxOpenPRs: number): void {
    const cfg = world.applied.config as NonNullable<typeof world.applied.config>;
    world.applied.config = {
      ...cfg,
      lane: { ...cfg.lane, maxOpenPRs },
      apps: { ...cfg.apps, 'other-app': { repo: world.repo } },
      policy: { ...cfg.policy, apps: { ...cfg.policy.apps, 'other-app': { triggers: ['request'] } } },
    };
  }

  it('P2: an open PR on one app fills the lane for another app', async () => {
    w = await makeWorld('m3_apps');
    laneOf(w, 1);
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    const b = await queuedRun(w);
    await w.db.admin("UPDATE work_items SET app = 'other-app' WHERE id = $1", [b.item.id]);
    await w.db.admin("UPDATE runs SET app = 'other-app' WHERE id = $1", [b.run.id]);
    await w.run.worker.tick();
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'queued', prNumber: null });
    expect(await refusals(w, b.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
  }, 60_000);

  it('a PR a failed run left open on the forge still counts', async () => {
    w = await makeWorld('m3_left_open');
    laneOf(w, 1);
    // A failed run's branch and pull request, still open on the forge.
    await w.forge.pushAs(w.repo, 'factory/ASF-90-old', { authorId: w.forge.appId, files: { 'x.txt': 'x\n' } });
    await w.forge.openOrUpdatePR(w.repo, { branch: 'factory/ASF-90-old', title: 'old', body: 'old' });
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('queued');
    expect(await refusals(w, a.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
    // Room for one more: the old PR still counts as one, and a non-factory branch's PR does not.
    await w.forge.pushAs(w.repo, 'session/ASF-91', { authorId: w.forge.owner.id, files: { 'y.txt': 'y\n' } });
    await w.forge.openOrUpdatePR(w.repo, { branch: 'session/ASF-91', title: 'session', body: 'session' });
    laneOf(w, 2);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
  }, 60_000);

  it('an unreadable forge keeps the run queued (fail closed)', async () => {
    w = await makeWorld('m3_unreadable');
    const a = await queuedRun(w);
    w.forge.listOpenPRs = async () => {
      throw new Error('forge down');
    };
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('queued');
    expect(await refusals(w, a.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-unreadable'] }]);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M4 and m8: restart recovery', () => {
  it('P5: a VM that does not answer: start succeeds, own claims are released; running runs are left to the crash sweep (v0.3 §3.3)', async () => {
    w = await makeWorld('m4');
    const live = await queuedRun(w);
    await w.store.moveRun(live.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const claimed = await queuedRun(w);
    await w.store.claimNextRun({ workerId: w.config.workerId, now: new Date(), leaseMs: 5 * 60_000 });
    expect((await w.store.getRun(claimed.run.id))?.claimedBy).toBe(w.config.workerId);
    w.sandbox.list = async () => {
      throw new Error('vm down');
    };
    await expect(w.run.module.start?.(w.ctx)).resolves.toBeUndefined();
    // No start-up `interrupted` marking any more: `Recovery.sweep` requeues or fails it.
    expect(await w.store.getRun(live.run.id)).toMatchObject({ state: 'running', reason: null });
    expect(await w.store.getRun(claimed.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(w.log.lines.map((l) => l.event)).toContain('run.recover_list_failed');
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M5: a failed step end does not wedge the queue', () => {
  it('a transient finishStep failure is retried: the step ends and the run goes on', async () => {
    w = await makeWorld('m5_retry', { module: { executor: { backstopGraceMs: 3000, finishRetryMs: [5, 5] } } });
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    let failures = 1;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      if (failures-- > 0) throw new Error('connection reset');
      return orig(...args);
    };
    await w.run.worker.tick();
    expect(await w.store.getRunningStep()).toBeNull();
    expect((await w.store.listSteps({ runId: a.run.id })).map((s) => s.state)).toEqual(['ok']);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', turns: 3 });
    expect(w.log.lines.map((l) => l.event)).not.toContain('run.finish_step_failed');
  }, 60_000);

  it('P6: a step end that keeps failing leaves an orphan the next tick ends; the next run starts', async () => {
    w = await makeWorld('m5_orphan', { module: { executor: { backstopGraceMs: 3000, finishRetryMs: [1, 1] } } });
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    let failures = 3;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      if (failures-- > 0) throw new Error('connection reset');
      return orig(...args);
    };
    await w.run.worker.tick();
    expect((await w.store.getRunningStep())?.runId).toBe(a.run.id);
    expect(w.log.lines.map((l) => l.event)).toContain('run.finish_step_failed');

    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRunningStep()).toBeNull();
    expect(w.log.lines.filter((l) => l.level === 'error').map((l) => l.event)).toContain('run.orphan_step_failed');
    expect((await w.store.listSteps({ runId: a.run.id })).map((s) => s.state)).toEqual(['failed']);
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);
});

describe.skipIf(!hasDatabase)('m1: no publish after a kill', () => {
  it('a kill that lands after the build step ended pushes nothing', async () => {
    w = await makeWorld('m1_publish');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      const step = await orig(...args);
      // The owner's kill lands between the step's end and the publish.
      await world.store.moveRun(a.run.id, {
        from: 'running',
        to: 'cancelled',
        reason: 'killed',
        actor: 'service',
        item: { from: 'running', to: 'cancelled' },
      });
      return step;
    };
    await w.run.worker.tick();
    expect(w.publisher.published).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
  }, 60_000);
});

describe.skipIf(!hasDatabase)('isolation review 5 (worker side): a kill during the publish', () => {
  it('aborts the publish and waits for it; after the kill returns nothing more is pushed or opened', async () => {
    w = await makeWorld('kill_publish');
    const world = w;
    const a = await queuedRun(w);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let entered: () => void = () => {};
    const inPublish = new Promise<void>((r) => {
      entered = r;
    });
    let seen: AbortSignal | undefined;
    let pushedAfterKill = false;
    let killReturned = false;
    const orig = w.publisher.publishStep.bind(w.publisher);
    w.publisher.publishStep = async (runId, stepId, worktree, extras) => {
      seen = extras?.signal;
      entered();
      await gate; // the push is "on the wire" while the kill lands
      // As the real publisher does before each outside effect.
      if (extras?.signal?.aborted) throw Object.assign(new Error('publish failed: run-ended'), { code: 'run-ended' });
      pushedAfterKill = killReturned;
      return orig(runId, stepId, worktree, extras);
    };
    const tick = w.run.worker.tick();
    await inPublish;
    expect(seen?.aborted).toBe(false);
    const kill = world.run.control.kill(a.run.id, 'killed', 'service').then(() => {
      killReturned = true;
    });
    // The kill marks the held publish at once, then waits for it to end before it cancels the run.
    await new Promise((r) => setTimeout(r, 200));
    expect(seen?.aborted).toBe(true);
    expect(killReturned).toBe(false);
    expect(await world.store.getRun(a.run.id)).toMatchObject({ state: 'running' });
    release();
    await kill;
    await tick;
    expect(pushedAfterKill).toBe(false);
    expect(world.publisher.published).toEqual([]);
    expect(await world.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed', prNumber: null });
    // An aborted publish is the kill's doing, not an error, and the run is not failed over it.
    expect(world.log.lines.filter((l) => l.level === 'error').map((l) => l.event)).not.toContain('run.publish_error');
  }, 60_000);
});

describe.skipIf(!hasDatabase)('m7: run text retention', () => {
  it('the run module tick deletes expired run text, at most once an hour', async () => {
    w = await makeWorld('m7');
    await w.store.putText('report', 'old', new Date(Date.now() - 1000));
    await w.run.module.tick?.(w.ctx);
    expect(w.log.lines.filter((l) => l.event === 'run.texts_expired')).toEqual([
      { level: 'info', event: 'run.texts_expired', fields: { texts: 1 } },
    ]);
    await w.store.putText('report', 'old again', new Date(Date.now() - 1000));
    await w.run.module.tick?.(w.ctx);
    expect(w.log.lines.filter((l) => l.event === 'run.texts_expired')).toHaveLength(1);
    w.clock.advance(60 * 60 * 1000);
    await w.run.module.tick?.(w.ctx);
    expect(w.log.lines.filter((l) => l.event === 'run.texts_expired')).toHaveLength(2);
  }, 60_000);
});
