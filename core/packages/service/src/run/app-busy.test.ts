// AU-12: `apps.<n>.maxParallelRuns`. With it, two runs of one app do not start at once: the next
// waits in the queue (`app-busy`, never failed) until one of the app's runs ends. Absent: today.
import type { Store } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { countsAsParallel } from './checks.js';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

async function refusals(store: Store, workItemId: string) {
  return (await store.listLog({ workItemId, limit: 1000 }))
    .filter((e) => e.event === 'run.start_refused')
    .map((e) => e.data);
}

function withLimit(world: World, maxParallelRuns: number | undefined): void {
  const cfg = world.applied.config as NonNullable<typeof world.applied.config>;
  const app = cfg.apps['my-app'] as NonNullable<(typeof cfg.apps)[string]>;
  const { maxParallelRuns: _, ...rest } = app;
  world.applied.config = {
    ...cfg,
    apps: { ...cfg.apps, 'my-app': maxParallelRuns === undefined ? rest : { ...rest, maxParallelRuns } },
  };
}

describe.skipIf(!hasDatabase)('one app, runs at once (AU-12)', () => {
  it('absent: two runs of the app start as today', async () => {
    w = await makeWorld('mproff');
    withLimit(w, undefined);
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting' });
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting' });
    expect(await refusals(w.store, b.item.id)).toEqual([]);
  });

  it('1: the second run waits queued (app-busy) while the first is waiting, and starts once it ends', async () => {
    w = await makeWorld('mpron');
    withLimit(w, 1);
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting' });
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(await refusals(w.store, b.item.id)).toEqual([{ check: 'app-busy', rules: ['app-parallel-runs'] }]);
    await w.store.moveRun(a.run.id, {
      from: 'waiting',
      to: 'cancelled',
      reason: 'killed',
      actor: 'service',
      item: { from: ['queued', 'running', 'in_review'], to: 'cancelled' },
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting' });
  });

  // Autonomy review fixes (C-L4): a run parked on an answer holds no work in flight.
  it('1: a run waiting on an answer does not keep the next run queued', async () => {
    w = await makeWorld('mprans');
    withLimit(w, 1);
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting' });
    await w.store.moveRun(a.run.id, {
      from: 'waiting',
      to: 'waiting',
      waitKind: 'answer',
      expiresAt: new Date(Date.now() + 86_400_000),
      actor: 'service',
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting' });
    expect(await refusals(w.store, b.item.id)).toEqual([]);
  });
});

describe('countsAsParallel (C-L4)', () => {
  it('running, and waiting on CI or review, count; answer, accept and level waits do not', () => {
    expect(countsAsParallel({ state: 'running', waitKind: null })).toBe(true);
    expect(countsAsParallel({ state: 'waiting', waitKind: 'ci' })).toBe(true);
    expect(countsAsParallel({ state: 'waiting', waitKind: 'review' })).toBe(true);
    for (const k of ['answer', 'accept', 'level'] as const) {
      expect(countsAsParallel({ state: 'waiting', waitKind: k }), k).toBe(false);
    }
    expect(countsAsParallel({ state: 'queued', waitKind: null })).toBe(false);
  });
});
