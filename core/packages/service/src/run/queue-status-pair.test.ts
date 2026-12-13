// V1 plan, items 1 and 8 (Q1 with S2): the sentence of a queued request while the real worker holds it,
// tries it again and starts it. A reason is shown only while the worker's last try confirms it.
import { START_REFUSED_HOLD_MS } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemStatus } from './status.js';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

type Job = Awaited<ReturnType<typeof queuedRun>>;

const LOOP_MS = 2000;
const FREE = 'Waiting for a free machine';
const FULL = 'Waiting: this app already has 1 change in progress';

const says = async (world: World, q: Job) =>
  ((await world.http.call('status', { key: q.item.key })) as ItemStatus).item.plain?.text;

const stateOf = async (world: World, q: Job) => (await world.store.getRun(q.run.id))?.state;

/** The worker's rounds for `ms`; `each` reads after every round, and once while a run is checked. */
async function rounds(world: World, ms: number, each?: () => Promise<void>): Promise<void> {
  for (let t = 0; t < ms; t += LOOP_MS) {
    world.clock.advance(LOOP_MS);
    await each?.();
    await world.run.worker.tick();
    await each?.();
  }
}

/** The app at its limit of 1, a run refused for it, and one that came behind that run. */
async function fullApp(world: World) {
  const cfg = world.applied.config as NonNullable<typeof world.applied.config>;
  world.applied.config = { ...cfg, lane: { ...cfg.lane, maxOpenPRs: 1 } };
  const live = await queuedRun(world);
  await world.run.worker.tick();
  expect(await stateOf(world, live)).toBe('waiting');
  const first = await queuedRun(world);
  await world.run.worker.tick();
  const behind = await queuedRun(world);
  await rounds(world, LOOP_MS);
  return { live, first, behind };
}

const closeRun = (world: World, q: Job) =>
  world.store.moveRun(q.run.id, {
    from: 'waiting',
    to: 'cancelled',
    reason: 'closed',
    actor: 'service',
    item: { from: ['queued', 'running', 'in_review'], to: 'cancelled' },
  });

describe.skipIf(!hasDatabase)('the queue and its sentence', () => {
  it('at the limit the sentence does not change for 120 seconds, also while the run is checked', async () => {
    w = await makeWorld('pair_stable');
    const world = w;
    const { first, behind } = await fullApp(w);
    const seen = new Set<string | undefined>();
    const read = async () => {
      for (const q of [first, behind]) seen.add(await says(world, q));
    };
    // The worker reads the item of the run it has just claimed: the run is then on its lease.
    const getWorkItem = w.store.getWorkItem.bind(w.store);
    let checked = 0;
    let reading = false;
    w.store.getWorkItem = async (id) => {
      if (!reading && (id === first.item.id || id === behind.item.id)) {
        reading = true;
        checked += 1;
        await read();
        reading = false;
      }
      return getWorkItem(id);
    };
    await rounds(w, 120_000, read);
    expect(checked).toBeGreaterThanOrEqual(6);
    expect([...seen]).toEqual([FULL]);
  }, 120_000);

  it('the limit frees, then the budget has no answer: the limit is no longer the reason', async () => {
    w = await makeWorld('pair_budget');
    const { live, first, behind } = await fullApp(w);
    for (const q of [first, behind]) expect(await says(w, q)).toBe(FULL);
    await closeRun(w, live);
    w.ctx.budget.mayStart = () => ({ ok: false, reason: 'month-unknown' });
    await rounds(w, START_REFUSED_HOLD_MS);
    const world = w;
    await rounds(w, 5 * 60_000, async () => {
      for (const q of [first, behind]) expect(await says(world, q)).toBe(FREE);
    });
    for (const q of [first, behind]) expect(await stateOf(w, q)).toBe('queued');
  }, 120_000);

  it('the limit frees: the first run starts, and the run behind it is then at the limit', async () => {
    w = await makeWorld('pair_start');
    const { live, first, behind } = await fullApp(w);
    await closeRun(w, live);
    await rounds(w, START_REFUSED_HOLD_MS);
    expect(await stateOf(w, first)).toBe('waiting');
    expect(await says(w, first)).toBe('Testing the change');
    expect([await stateOf(w, behind), await says(w, behind)]).toEqual(['queued', FULL]);
  }, 60_000);
});
