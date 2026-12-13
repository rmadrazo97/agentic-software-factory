// Decision 93: `run.maxLiveSteps: 2` drives two runs at once, each step in its own sandbox slot;
// the default of one is the one step of plan §8. Real store, seams fakes.
import { randomUUID } from 'node:crypto';
import { ASK_LIMITS, type AskStore, OPTIONAL_ACTIONS, type Run, type Store } from '@asf/api';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { askRunnerFor } from '../ask/index.js';
import { doorItem } from '../items/testing/door-item.js';
import { createRecovery } from '../recovery/sweep.js';
import { slotSandbox } from '../wiring.js';
import { slotsView } from './status.js';
import { hasDatabase, makeWorld, OWNER, OWNER_ACTOR, queuedRun, until, type World } from './testing/env.js';

let w: World | undefined;

/** A run a crashed process left `running`, with its step row still `running` in `slot`. */
async function crashedRun(world: World, slot: number): Promise<{ run: Run; stepId: string }> {
  const { item, run } = await queuedRun(world);
  await world.store.claimNextRun({ workerId: 'gone-worker', now: new Date(), leaseMs: 60_000 });
  const moved = await world.store.moveRun(run.id, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });
  const step = await world.store.startStep({
    runId: run.id,
    workItemId: item.id,
    kind: 'build',
    mcpTokenHash: null,
    actor: 'service',
    slot,
  });
  return { run: moved, stepId: step.id };
}

/** Holds slot `slot`'s lock (a live step in that slot's VM) until the returned function is called. */
async function holdSlot(store: Store, slot: number): Promise<() => Promise<void>> {
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const inside = new Promise<void>((r) => (entered = r));
  const held = store.withSandboxSlot(
    () =>
      new Promise<void>((r) => {
        release = r;
        entered();
      }),
    { wait: true, slots: 2, slot },
  );
  await inside;
  return async () => {
    release();
    await held;
  };
}
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** Starts a question's step that runs until something ends it. */
async function liveQuestion(world: World) {
  const runner = askRunnerFor(world.ctx, (world.store as Store & { asks: AskStore }).asks);
  const { runId } = await runner.open({ personId: '' });
  const answer = runner.run({
    runId,
    mountTar: Buffer.alloc(0),
    mountFiles: { 'control/AGENTS.md': '# Notes\n' },
    input: { question: 'q?', scopes: [{ scope: 'control', commit: 'a'.repeat(40) }] },
  });
  await until(async () => ((await world.store.getRunningSteps()).some((s) => s.kind === 'ask') ? true : null));
  return { runner, runId, answer };
}

describe.skipIf(!hasDatabase)('a question never holds up a request', () => {
  it('a claimed run takes the slot from a live question, whose step ends', async () => {
    w = await makeWorld('askyield', { module: { worker: { detach: true } } });
    w.harness.setScript({ behaviour: 'sleep' });
    const q = await liveQuestion(w);
    // The app lets one run at a time: the question is not one.
    const app = w.applied.config?.apps['my-app'];
    if (app) app.maxParallelRuns = 1;
    expect(await q.runner.busy()).toBe('factory-busy'); // a second question is refused, not queued

    const a = await queuedRun(w);
    await w.run.worker.tick();
    const step = await until(async () => (await w?.store.getRunningSteps())?.find((s) => s.runId === a.run.id) ?? null);
    expect(step?.kind).toBe('build');
    expect(await q.answer).toBeNull();
    expect((await w.store.getRun(q.runId))?.state).toBe('failed');

    // While the request works, a question is refused before anything is spent.
    expect(await q.runner.busy()).toBe('factory-busy');
    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.worker.whenIdle();
    expect(await q.runner.busy()).toBeNull();
  }, 60_000);

  it('a question that finds the slot taken gives up at once; it takes none of the daily runs', async () => {
    w = await makeWorld('askslot');
    const runner = askRunnerFor(w.ctx, (w.store as Store & { asks: AskStore }).asks);
    const { runId } = await runner.open({ personId: '' });
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const inside = new Promise<void>((r) => (entered = r));
    const held = w.store.withSandboxSlot(
      () =>
        new Promise<void>((r) => {
          release = r;
          entered();
        }),
      { wait: true },
    );
    await inside;
    const input = { question: 'q?', scopes: [{ scope: 'control', commit: 'a'.repeat(40) }] };
    expect(await runner.run({ runId, mountTar: Buffer.alloc(0), mountFiles: {}, input })).toBe('no-slot');
    release();
    await held;

    w.harness.setScript({ behaviour: 'sleep' });
    const q = await liveQuestion(w);
    expect(await w.store.countRunsStartedSince(new Date(0))).toBe(0);
    await w.run.control.pause('stop', true, OWNER_ACTOR);
    expect(await q.answer).toBeNull();
  }, 60_000);

  it('two slots, one busy: the question runs in the other; a request that needs it ends the question', async () => {
    w = await makeWorld('asktwo', { config: { run: { maxLiveSteps: 2 } } });
    const world = w;
    w.harness.setScript({ behaviour: 'sleep' });
    const stepOf = (runId: string) =>
      until(async () => (await world.store.getRunningSteps()).find((s) => s.runId === runId) ?? null);
    const a = await queuedRun(w);
    await w.run.worker.tick();
    const first = await stepOf(a.run.id);
    const q = await liveQuestion(w);
    const steps = await w.store.getRunningSteps();
    expect(steps.map((s) => s.slot).sort()).toEqual([1, 2]);
    expect(steps.find((s) => s.kind === 'ask')?.slot).not.toBe(first?.slot);

    // Both slots have work now: the next question is refused, also when it gets as far as its step.
    expect(await q.runner.busy()).toBe('factory-busy');
    const late = await q.runner.open({ personId: '' });
    const input = { question: 'q?', scopes: [{ scope: 'control', commit: 'a'.repeat(40) }] };
    expect(await q.runner.run({ runId: late.runId, mountTar: Buffer.alloc(0), mountFiles: {}, input })).toBe('no-slot');

    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect((await stepOf(b.run.id))?.kind).toBe('build');
    expect(await q.answer).toBeNull();
    expect((await w.store.getRunningSteps()).map((s) => s.runId).sort()).toEqual([a.run.id, b.run.id].sort());
    expect(await q.runner.busy()).toBe('factory-busy');
    await w.run.control.kill(a.run.id, 'killed', OWNER_ACTOR);
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
  }, 60_000);

  it('two slots: a run between its steps, or publishing, holds no slot: a question and a request run side by side', async () => {
    w = await makeWorld('askheld', { config: { run: { maxLiveSteps: 2 } } });
    const world = w;
    w.harness.setScript({ behaviour: 'sleep' });
    let published: () => void = () => undefined;
    const held = { runId: randomUUID(), workItemId: randomUUID(), stepId: randomUUID() };
    const publishing = w.ctx.steps.holdLive(held, () => new Promise<void>((r) => (published = r)));
    const q = await liveQuestion(w);
    // A request arrives: the second slot is free, so the question goes on beside it.
    const a = await queuedRun(w);
    await w.run.worker.tick();
    await until(async () => (await world.store.getRunningSteps()).find((s) => s.runId === a.run.id) ?? null);
    expect((await w.store.getRunningSteps()).map((s) => s.slot).sort()).toEqual([1, 2]);
    expect(w.run.worker.liveRunIds()).toContain(a.run.id);
    expect((await w.store.getRun(q.runId))?.state).toBe('running');
    expect(w.log.lines.some((l) => JSON.stringify(l).includes('ask.ended_for_request'))).toBe(false);
    published();
    await publishing;
    await w.run.control.pause('stop', true, OWNER_ACTOR);
    expect(await q.answer).toBeNull();
    // Paused: no question starts, and the reason says so.
    expect(await q.runner.busy()).toBe('factory-paused');
  }, 60_000);

  it('a question still reading its files is no crash to the sweep; one nobody waits for any more is', async () => {
    w = await makeWorld('askcrash');
    const world = w;
    const runner = askRunnerFor(w.ctx, (w.store as Store & { asks: AskStore }).asks);
    const { runId } = await runner.open({ personId: '' });
    const recovery = createRecovery(
      () => world.ctx,
      () => false,
    );
    await recovery.sweep();
    expect(await w.store.getRun(runId)).toMatchObject({ state: 'running', startClass: 'background' });
    w.clock.advance(ASK_LIMITS.clientTimeoutSeconds * 1000 + 60_000);
    await recovery.sweep();
    expect(await w.store.getRun(runId)).toMatchObject({ state: 'failed', reason: 'interrupted' });
    // Ended as a question nobody waits for, not as a request whose item is missing.
    const why = () => w?.log.lines.filter((l) => l.event === 'recovery.failed').map((l) => l.fields?.why);
    expect(why()).toEqual(['unanswered']);

    // Its step had begun: ended at once, so the slot is free, and never queued.
    const second = await runner.open({ personId: '' });
    const ids = { runId: second.runId, workItemId: null, kind: 'ask', mcpTokenHash: null } as const;
    await w.store.startStep({ ...ids, actor: 'service', slot: 1 });
    expect(await recovery.sweep()).toEqual({ requeued: 0, failed: 1 });
    expect((await w.store.getRun(second.runId))?.state).toBe('failed');
    expect(await w.store.getRunningSteps()).toEqual([]);
    expect(why()).toEqual(['unanswered', 'unanswered']);
  }, 60_000);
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

    // The optional `slots` action shows each slot (parsed by its own output schema); `status` does not
    // grow (inv-X-1).
    Object.assign(w.ctx.health, {
      slots: () => [
        { slot: 1, vm: 'ok', toolchains: ['node 24.11.0'] },
        { slot: 2, vm: 'fail', rule: 'vm-unreachable', toolchains: null },
      ],
    });
    const st = OPTIONAL_ACTIONS.slots.output.parse(
      await slotsView(w.ctx, () => w?.run.steps.slotLogins() ?? new Map()),
    );
    const factory = await w.http.call('status', {});
    expect(factory).not.toHaveProperty('slots');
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

  it('an undo step takes a slot as every step does, and `slots` shows it', async () => {
    w = await makeWorld('undoslot', { config: { run: { maxLiveSteps: 2 } } });
    const a = await queuedRun(w);
    const undo = {
      runId: a.run.id,
      workItemId: a.item.id,
      kind: 'undo',
      mcpTokenHash: null,
      actor: 'service',
    } as const;
    const step = await w.store.startStep({ ...undo, slot: 2 });
    Object.assign(w.ctx.health, {
      slots: () => [1, 2].map((slot) => ({ slot, vm: 'ok', toolchains: [] })),
    });
    const st = OPTIONAL_ACTIONS.slots.output.parse(await slotsView(w.ctx));
    expect(st.slots.map((s) => s.liveStep)).toEqual([null, { key: a.item.key, kind: 'undo' }]);
    // A leftover one is ended by the crash sweep's own means, and its slot is free again.
    expect((await w.store.failOrphanStep(step.id, 'service'))?.state).toBe('failed');
    expect(await w.store.getRunningSteps()).toEqual([]);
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

  it("a slot holding a crashed run's step is the crash sweep's: a new step takes the other slot", async () => {
    w = await makeWorld('sweepslot', { config: { run: { maxLiveSteps: 2 } } });
    w.harness.setScript({ behaviour: 'sleep' });
    const crashed = await crashedRun(w, 1);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    const steps = await until(async () => {
      const r = (await w?.store.getRunningSteps()) ?? [];
      return r.some((x) => x.runId === b.run.id) ? r : null;
    });
    // The leftover is untouched (the crash sweep ends it after destroying its sandbox) and the
    // new step runs in slot 2's VM, never in slot 1's.
    expect(steps?.map((x) => [x.id === crashed.stepId ? 'leftover' : x.runId, x.slot])).toEqual([
      ['leftover', 1],
      [b.run.id, 2],
    ]);
    expect((await w.store.getRun(crashed.run.id))?.state).toBe('running');
    await w.run.control.kill(b.run.id, 'killed', OWNER_ACTOR);
    await w.run.module.stop?.();
  }, 60_000);

  it('crash sweep with two slots: destroys in a slot VM only when no live step holds that slot; a down slot VM waits alone', async () => {
    w = await makeWorld('sweep2', { config: { run: { maxLiveSteps: 2 } } });
    const world = w;
    const vm1 = new FakeSandbox();
    const vm2 = new FakeSandbox();
    const before = slotSandbox([vm1, vm2]);
    const after = slotSandbox([vm1, vm2]); // the restarted service knows nothing yet
    const ctx = { ...world.ctx, sandbox: after, config: { ...world.ctx.config, run: { maxLiveSteps: 2 } } };
    const sweep = () =>
      createRecovery(
        () => ctx,
        () => false,
      ).sweep();

    const crashed = await crashedRun(world, 1);
    const leftover = await before.create(crashed.run.id, crashed.stepId, {});
    // A live step of this service in slot 2's VM, holding slot 2.
    const live = await vm2.create('live-run', 'live-step', {});
    const releaseTwo = await holdSlot(world.store, 2);

    // A live step in slot 1 too (it took the slot before the sweep): nothing is destroyed there.
    const releaseOne = await holdSlot(world.store, 1);
    await sweep();
    expect(await vm1.list()).toEqual([leftover]);
    expect((await world.store.getRun(crashed.run.id))?.state).toBe('running');
    await releaseOne();

    // Slot 1 free, slot 2 live: the leftover in slot 1's VM goes; slot 2's live step is untouched.
    await sweep();
    expect(await vm1.list()).toEqual([]);
    expect(await vm2.list()).toEqual([live]);
    expect((await world.store.getRun(crashed.run.id))?.state).not.toBe('running');
    await releaseTwo();

    // Slot 2's VM does not answer: a crashed run of slot 2 waits; one of slot 1 is still recovered.
    const inTwo = await crashedRun(world, 2);
    const inOne = await crashedRun(world, 1);
    await before.create(inOne.run.id, inOne.stepId, {});
    const list2 = vm2.list.bind(vm2);
    vm2.list = async () => {
      throw new Error('ssh: connect refused');
    };
    await sweep();
    expect((await world.store.getRun(inTwo.run.id))?.state).toBe('running');
    expect((await world.store.getRun(inOne.run.id))?.state).not.toBe('running');
    expect(await vm1.list()).toEqual([]);
    vm2.list = list2;
    await sweep();
    expect((await world.store.getRun(inTwo.run.id))?.state).not.toBe('running');
    await vm2.destroy(live);
  }, 60_000);
});
