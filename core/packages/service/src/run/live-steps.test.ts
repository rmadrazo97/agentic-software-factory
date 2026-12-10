// Decision 93: `run.maxLiveSteps: 2` drives two runs at once, each step in its own sandbox slot;
// the default of one is the one step of plan §8. Real store, seams fakes.
import { afterEach, describe, expect, it } from 'vitest';
import { hasDatabase, makeWorld, OWNER_ACTOR, queuedRun, until, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('decision 93: steps at once', () => {
  it('two live steps hold slots 1 and 2; a third run waits; both end on kill', async () => {
    w = await makeWorld('live2', { config: { run: { maxLiveSteps: 2 } }, module: { worker: { detach: true } } });
    w.harness.setScript({ behaviour: 'sleep' });
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    const c = await queuedRun(w);
    await w.run.worker.tick();
    // Claims are serial: the second waits until the first run is `running`.
    await until(async () => (await w?.store.getRun(a.run.id))?.state === 'running');
    await w.run.worker.tick();
    const steps = await until(async () => {
      const r = (await w?.store.getRunningSteps()) ?? [];
      return r.length === 2 ? r : null;
    });
    if (!steps) throw new Error('no steps');
    expect(steps.map((s) => s.slot).sort()).toEqual([1, 2]);
    expect(new Set(steps.map((s) => s.runId))).toEqual(new Set([a.run.id, b.run.id]));
    expect(w.run.worker.liveRunIds().sort()).toEqual([a.run.id, b.run.id].sort());

    // At the limit: a tick starts nothing.
    await w.run.worker.tick();
    expect((await w.store.getRun(c.run.id))?.state).toBe('queued');

    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
    await until(async () => ((await w?.store.getRunningSteps()) ?? []).length === 0);
    await w.run.control.kill(c.run.id, 'killed', OWNER_ACTOR);
    await w.run.worker.whenIdle();
    expect((await w.store.getRun(a.run.id))?.state).toBe('cancelled');
    expect((await w.store.getRun(b.run.id))?.state).toBe('cancelled');
  }, 60_000);

  it('one (the default): one live step; a second run waits', async () => {
    w = await makeWorld('live1', { module: { worker: { detach: true } } });
    w.harness.setScript({ behaviour: 'sleep' });
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    const step = await until(async () => (await w?.store.getRunningStep()) ?? null);
    expect(step?.slot).toBe(1);
    await w.run.worker.tick();
    expect((await w.store.getRun(b.run.id))?.state).toBe('queued');
    expect(w.run.worker.liveRunIds()).toEqual([a.run.id]);
    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
    await w.run.worker.whenIdle();
  }, 60_000);
});
