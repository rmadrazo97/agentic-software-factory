// Decision 93: `run.maxLiveSteps: 2` drives two runs at once, each step in its own sandbox slot;
// the default of one is the one step of plan §8. Real store, seams fakes.
import { afterEach, describe, expect, it } from 'vitest';
import { doorItem } from '../items/testing/door-item.js';
import { hasDatabase, makeWorld, OWNER, OWNER_ACTOR, queuedRun, until, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('decision 93: steps at once', () => {
  it('two live steps hold slots 1 and 2; a third run waits; both end on kill', async () => {
    // No `detach`, as the service wires it: with two slots the tick still returns once a run is claimed.
    w = await makeWorld('live2', { config: { run: { maxLiveSteps: 2 } } });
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

    // `factory status` shows each slot (parsed by the action's own output schema).
    Object.assign(w.ctx.health, {
      slots: () => [
        { slot: 1, vm: 'ok', toolchains: ['node 24.11.0'] },
        { slot: 2, vm: 'fail', rule: 'vm-unreachable', toolchains: null },
      ],
    });
    const st = await w.http.call('status', {});
    if (st.kind !== 'factory') throw new Error('factory status expected');
    const keyOf = new Map([
      [a.run.id, a.item.key],
      [b.run.id, b.item.key],
    ]);
    expect(st.slots).toEqual(
      [...steps]
        .sort((x, y) => (x.slot ?? 1) - (y.slot ?? 1))
        .map((x) => ({
          slot: x.slot,
          vm: x.slot === 1 ? 'ok' : 'fail',
          ...(x.slot === 2 ? { rule: 'vm-unreachable' } : {}),
          toolchains: x.slot === 1 ? ['node 24.11.0'] : null,
          login: 'unknown',
          liveStep: { key: keyOf.get(x.runId ?? ''), kind: 'build' },
        })),
    );

    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
    await until(async () => ((await w?.store.getRunningSteps()) ?? []).length === 0);
    await w.run.control.kill(c.run.id, 'killed', OWNER_ACTOR);
    // The loop's stop waits for the runs past their tick (the run module's stop).
    await w.run.module.stop?.();
    expect(w.run.worker.liveRunIds()).toEqual([]);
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

  it('an orphan running step in slot 2 is reaped while slot 1 holds a live step', async () => {
    w = await makeWorld('orphan2', { config: { run: { maxLiveSteps: 2 } } });
    w.harness.setScript({ behaviour: 'sleep' });
    const a = await queuedRun(w);
    await w.run.worker.tick();
    const live = await until(async () => (await w?.store.getRunningStep()) ?? null);
    expect(live?.slot).toBe(1);
    // A step row left `running` in slot 2 by a process that is gone (its end never recorded).
    const lost = await doorItem(w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
    const orphan = await w.store.startStep({
      runId: null,
      workItemId: lost.id,
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
      slot: 2,
    });
    const b = await queuedRun(w);
    await w.run.worker.tick();
    const steps = await until(async () => {
      const r = (await w?.store.getRunningSteps()) ?? [];
      return r.some((x) => x.runId === b.run.id) ? r : null;
    });
    expect(steps?.map((x) => [x.runId, x.slot])).toEqual([
      [a.run.id, 1],
      [b.run.id, 2],
    ]);
    expect((await w.store.listSteps({ workItemId: lost.id })).find((x) => x.id === orphan.id)?.state).not.toBe(
      'running',
    );
    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
    await w.run.module.stop?.();
  }, 60_000);
});
