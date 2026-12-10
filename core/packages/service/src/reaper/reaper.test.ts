// inv-55 (plan-v0.6 §3.5, runtime 6 and 7): orphans are reaped; a live step's pair is untouched.
// On the seams fakes and the real store (the run module's test world): a planted pair with no step
// row is gone after one sweep, each with `sandbox.reaped`; a pair a `running` step row names stays;
// a busy sandbox slot, an unreadable store or a sandbox that will not go reaps nothing it should not;
// (bh) a restart reaps the pair a dead step left and the run resumes on a new pair.
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EgressPlan, ProxyHandle, SandboxHandle } from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { startUp } from '../run/index.js';
import { hasDatabase, makeWorld, queuedRun, until, type World } from '../run/testing/env.js';
import { SeparateSeatHost } from '../run/testing/seat-host.js';
import { createReaper } from './index.js';

let w: World | undefined;
const extra: (() => Promise<void>)[] = [];
afterEach(async () => {
  await w?.close();
  w = undefined;
  for (const f of extra.splice(0)) await f();
});

/** A seat box that refuses a new step while it holds another, as `asf-seat-runner start` does. */
async function busySeatHost(): Promise<SeparateSeatHost> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'asf-reap-seat-')));
  const seatBox = new FakeSandbox({ root });
  extra.push(async () => {
    await seatBox.cleanup().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });
  const host = new SeparateSeatHost(seatBox);
  host.busyGuard = true;
  return host;
}

const plan = (runId: string): EgressPlan => ({
  runId,
  sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
  seat: null,
});

async function reapedRows(world: World) {
  return (await world.store.listLog({ limit: 1000 })).filter((e) => e.event === 'sandbox.reaped');
}

/** A `running` step row of `runId` that owns `sb` and `px` (as the executor records it). */
async function liveStepOwning(world: World, runId: string, workItemId: string, sb: SandboxHandle, px: ProxyHandle) {
  const step = await world.store.startStep({ runId, workItemId, kind: 'build', mcpTokenHash: null, actor: 'service' });
  await world.store.setStepSandbox(step.id, { sandboxId: sb.id, proxyId: px.id, adapter: world.sandbox.adapter });
  return step;
}

describe.skipIf(!hasDatabase)('inv-55: the reaper', () => {
  it('a planted pair with no step row is gone after one sweep; a live step’s pair is untouched', async () => {
    w = await makeWorld('reap');
    const { item, run } = await queuedRun(w);
    // The live step's pair, recorded on its `running` row.
    const liveProxy = await w.proxy.start(plan(run.id), {});
    const liveSb = await w.sandbox.create(run.id, 'live-step', { proxy: liveProxy.sandbox });
    await liveStepOwning(w, run.id, item.id, liveSb, liveProxy);
    // An orphan pair of the same run (a dead attempt) and one of no run at all.
    const orphanProxy = await w.proxy.start(plan(run.id), {});
    const orphanSb = await w.sandbox.create(run.id, 'dead-step', { proxy: orphanProxy.sandbox });
    const strayProxy = await w.proxy.start(plan('triage-x'), {});
    const straySb = await w.sandbox.create('triage-x', 'stray', { proxy: strayProxy.sandbox });

    const order: string[] = [];
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    w.sandbox.destroy = async (h) => {
      order.push(`sandbox:${h.stepId}`);
      return destroy(h);
    };
    const stop = w.proxy.stop.bind(w.proxy);
    w.proxy.stop = async (h) => {
      order.push(`proxy:${h.runId}`);
      return stop(h);
    };

    const world = w;
    const reaper = createReaper(() => world.ctx);
    expect(await reaper.sweep()).toEqual({ sandboxes: 2, proxies: 2, harnesses: 0 });
    expect((await w.sandbox.list()).map((h) => h.id)).toEqual([liveSb.id]);
    expect((await w.proxy.list()).map((h) => h.id)).toEqual([liveProxy.id]);
    // Sandboxes before proxies: none outlives its proxy (runtime 1).
    expect(order.slice(0, 2).every((o) => o.startsWith('sandbox:'))).toBe(true);
    expect(order.slice(2).every((o) => o.startsWith('proxy:'))).toBe(true);
    void orphanSb;
    void straySb;

    const rows = await reapedRows(w);
    expect(rows.map((r) => r.data).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { kind: 'proxy' },
      { kind: 'proxy' },
      { kind: 'sandbox' },
      { kind: 'sandbox' },
    ]);
    // On the run's row when the handle names a run; without one otherwise.
    expect(rows.filter((r) => r.runId === run.id)).toHaveLength(2);
    expect(rows.filter((r) => r.runId === null)).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ decision: 'info', actor: 'service', stepId: null });

    // A second sweep finds nothing more.
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
  }, 30_000);

  it('a busy sandbox slot (a step or an evidence check between create and destroy) reaps nothing', async () => {
    w = await makeWorld('reapbusy');
    const px = await w.proxy.start(plan('triage-y'), {});
    await w.sandbox.create('triage-y', 'stray', { proxy: px.sandbox });
    const world = w;
    const reaper = createReaper(() => world.ctx);
    let release: () => void = () => {};
    const held = w.store.withSandboxSlot(() => new Promise<void>((r) => (release = r)), { wait: true });
    await until(async () => !(await world.store.withSandboxSlot(async () => true, { wait: false })).acquired);
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
    expect(await w.sandbox.list()).toHaveLength(1);
    release();
    await held;
    expect(await reaper.sweep()).toEqual({ sandboxes: 1, proxies: 1, harnesses: 0 });
  }, 30_000);

  it('decision 93: with two slots, either slot held (a step in either VM) reaps nothing', async () => {
    w = await makeWorld('reapslots', { config: { run: { maxLiveSteps: 2 } } });
    const px = await w.proxy.start(plan('triage-s'), {});
    await w.sandbox.create('triage-s', 'stray', { proxy: px.sandbox });
    const world = w;
    const reaper = createReaper(() => world.ctx);
    for (const slot of [2, 1]) {
      let release: () => void = () => {};
      const held = w.store.withSandboxSlot(() => new Promise<void>((r) => (release = r)), {
        wait: true,
        slots: 2,
        slot,
      });
      await until(
        async () => !(await world.store.withSandboxSlot(async () => true, { wait: false, slots: 2, slot })).acquired,
      );
      expect(await reaper.sweep(), `slot ${slot} held`).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
      expect(await w.sandbox.list()).toHaveLength(1);
      release();
      await held;
    }
    expect(await reaper.sweep()).toEqual({ sandboxes: 1, proxies: 1, harnesses: 0 });
  }, 30_000);

  it('fail closed: an unreadable store reaps nothing; a sandbox that will not go keeps its proxy', async () => {
    w = await makeWorld('reapfail');
    const px = await w.proxy.start(plan('triage-z'), {});
    const sb = await w.sandbox.create('triage-z', 'stray', { proxy: px.sandbox });
    const world = w;
    const reaper = createReaper(() => world.ctx);

    const liveSteps = w.store.liveSteps.bind(w.store);
    (w.store as { liveSteps: typeof liveSteps }).liveSteps = async () => {
      throw new Error('store down');
    };
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
    (w.store as { liveSteps: typeof liveSteps }).liveSteps = liveSteps;

    const destroy = w.sandbox.destroy.bind(w.sandbox);
    w.sandbox.destroy = async () => {
      throw new Error('vm not answering');
    };
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
    expect(await w.proxy.list()).toEqual([px]);
    w.sandbox.destroy = destroy;

    const list = w.sandbox.list.bind(w.sandbox);
    w.sandbox.list = async () => {
      throw new Error('list failed');
    };
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
    expect(await w.proxy.list()).toEqual([px]);
    w.sandbox.list = list;

    expect(await reaper.sweep()).toEqual({ sandboxes: 1, proxies: 1, harnesses: 0 });
    void sb;
  }, 30_000);

  it('(bh) restart: start-up reaps the pair a dead step left; the run resumes on a new pair', async () => {
    w = await makeWorld('reaprestart');
    const { item, run } = await queuedRun(w);
    // What a service that stopped mid-step leaves: the pair, and its step row, which the crash
    // sweep ends (here by hand: `failOrphanStep`) before the run is queued again.
    const px = await w.proxy.start(plan(run.id), {});
    const sb = await w.sandbox.create(run.id, 'dead-step', { proxy: px.sandbox });
    const step = await liveStepOwning(w, run.id, item.id, sb, px);
    await w.store.failOrphanStep(step.id, 'service');

    await startUp(w.ctx);
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    expect((await reapedRows(w)).map((r) => (r.data as { kind: string }).kind).sort()).toEqual(['proxy', 'sandbox']);

    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(w.proxy.starts).toHaveLength(2);
  }, 30_000);

  it('(bh) review M2: a seat-box step a crashed service left is killed at start; the next step starts', async () => {
    const host = await busySeatHost();
    w = await makeWorld('reapseatstart', { seatHost: () => host });
    const { run } = await queuedRun(w);
    // What a service that died mid-step leaves in the seat box: the step folder (stale run token).
    await host.plant(run.id, 'dead-step');
    expect(await host.list()).toEqual([{ runId: run.id, stepId: 'dead-step' }]);

    await startUp(w.ctx);
    expect(await host.list()).toEqual([]);
    expect(host.kills).toContainEqual({ runId: run.id, stepId: 'dead-step' });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);

  it('review M2: a sweep kills a held step no running row names (`sandbox.reaped harness`); a live one stays', async () => {
    const host = await busySeatHost();
    w = await makeWorld('reapseatsweep', { seatHost: () => host });
    const { item, run } = await queuedRun(w);
    const live = await w.store.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await host.plant(run.id, live.id);
    await host.plant(run.id, 'dead-step');
    const world = w;
    const reaper = createReaper(() => world.ctx);
    expect(await reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 1 });
    expect(await host.list()).toEqual([{ runId: run.id, stepId: live.id }]);
    const rows = await reapedRows(w);
    expect(rows.map((r) => r.data)).toEqual([{ kind: 'harness' }]);
    expect(rows[0]).toMatchObject({ runId: run.id, decision: 'info', actor: 'service' });

    // A host that will not list is skipped; the sandboxes and proxies are still swept.
    const px = await w.proxy.start(plan('triage-h'), {});
    await w.sandbox.create('triage-h', 'stray', { proxy: px.sandbox });
    host.list = async () => {
      throw new Error('seat box unreachable');
    };
    expect(await reaper.sweep()).toEqual({ sandboxes: 1, proxies: 1, harnesses: 0 });
  }, 30_000);
});
