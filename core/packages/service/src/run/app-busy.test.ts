// AU-12: `apps.<n>.maxParallelRuns`. With it, two runs of one app do not start at once: the next
// waits in the queue (`app-busy`, never failed) until one of the app's runs ends. Absent: today.
import type { Store } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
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
});
