import { describe, expect, it } from 'vitest';
import type { Module, ModuleName, ServiceContext, ServiceLogger } from './context.js';
import {
  createLoop,
  createObserveTimers,
  createRaiseTimers,
  createReaperTimer,
  EVIDENCE_EVERY_MS,
  MODULE_ORDER,
  OWN_TIMER_MODULES,
  orderModules,
  RAISE_SWEEP_EVERY_MS,
} from './loop.js';

const ctx = {} as ServiceContext;

function recorder() {
  const events: string[] = [];
  const errors: Record<string, unknown>[] = [];
  const log: ServiceLogger = {
    info() {},
    warn() {},
    error: (_e, f) => {
      errors.push(f ?? {});
    },
  };
  return { events, errors, log };
}

function mod(name: ModuleName, events: string[], body?: () => Promise<void>): Module {
  return {
    name,
    register() {},
    async tick(c) {
      expect(c).toBe(ctx);
      events.push(`${name}:start`);
      await body?.();
      events.push(`${name}:end`);
    },
  };
}

describe('the tick loop', () => {
  it('ticks modules one at a time in the fixed order', async () => {
    const { events, log } = recorder();
    const slow = () => new Promise<void>((r) => setTimeout(r, 10));
    const loop = createLoop(
      ctx,
      [
        mod('review', events),
        mod('session', events, slow),
        mod('run', events, slow),
        mod('core', events),
        mod('intake', events, slow),
        mod('recovery', events),
      ],
      log,
    );
    await loop.tick();
    expect(events).toEqual([
      'core:start',
      'core:end',
      // v0.3 §3.3: the crash sweep before run claims, so a requeued run is claimed this iteration.
      'recovery:start',
      'recovery:end',
      'intake:start',
      'intake:end',
      'run:start',
      'run:end',
      // v0.2: the session tick right after run, so a queued run takes the sandbox first.
      'session:start',
      'session:end',
      'review:start',
      'review:end',
    ]);
    expect(MODULE_ORDER).toEqual([
      'core',
      'recovery',
      // v0.6: the reaper's start-up sweep after the crash sweep, before the run module.
      'reaper',
      'intake',
      'run',
      'session',
      'publish',
      'review',
      'onboard',
      'observe',
      // v0.5: registers `close`; its ticks are V5-11's.
      'raise',
      // v0.6: no action and no tick.
      'egress',
      // v0.8: registers `replay` (V8-10).
      'replay',
    ]);
  });

  it('never overlaps an iteration: a second tick joins the one in progress', async () => {
    const { events, log } = recorder();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const loop = createLoop(ctx, [mod('run', events, () => gate)], log);
    const a = loop.tick();
    const b = loop.tick();
    expect(a).toBe(b);
    release();
    await Promise.all([a, b]);
    expect(events).toEqual(['run:start', 'run:end']);
  });

  it('logs a failing tick by code and goes on with the next module', async () => {
    const { events, errors, log } = recorder();
    const loop = createLoop(
      ctx,
      [
        mod('intake', events, async () => {
          throw new TypeError('token ghp_secret in a message');
        }),
        mod('run', events),
      ],
      log,
    );
    await loop.tick();
    expect(events).toEqual(['intake:start', 'run:start', 'run:end']);
    expect(errors).toEqual([{ module: 'intake', error: 'TypeError' }]);
  });

  it('#33: a tick that hits a missing table is logged with rule schema-behind', async () => {
    const { events, errors, log } = recorder();
    const missing = Object.assign(new Error('relation "item_visuals" does not exist'), {
      name: 'DatabaseError',
      code: '42P01',
    });
    const loop = createLoop(
      ctx,
      [
        mod('intake', events, async () => {
          throw missing;
        }),
      ],
      log,
    );
    await loop.tick();
    expect(errors).toEqual([{ module: 'intake', error: 'DatabaseError', rule: 'schema-behind' }]);
  });

  it('runs on its timer once started and stops cleanly', async () => {
    const { events, log } = recorder();
    const loop = createLoop(ctx, [mod('core', events)], log, { intervalMs: 5 });
    loop.start();
    loop.start();
    expect(loop.running).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    await loop.stop();
    const n = events.length;
    expect(n).toBeGreaterThanOrEqual(4);
    await new Promise((r) => setTimeout(r, 30));
    expect(events.length).toBe(n);
    expect(loop.running).toBe(false);
  });

  it('refuses a module given twice and skips modules without a tick', async () => {
    const { log } = recorder();
    expect(() => orderModules([mod('run', []), mod('run', [])])).toThrow(/twice/);
    const loop = createLoop(ctx, [{ name: 'publish', register() {} }], log);
    await expect(loop.tick()).resolves.toBeUndefined();
  });
});

describe('#116: with more than one live step the run module ticks on its own timer too', () => {
  const twoSlots = { config: { run: { maxLiveSteps: 2 } } } as unknown as ServiceContext;
  const oneSlot = { config: { run: { maxLiveSteps: 1 } } } as unknown as ServiceContext;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function gated() {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    return { gate, release: () => release() };
  }
  function named(name: ModuleName, events: string[], body?: () => Promise<void>): Module {
    return {
      name,
      register() {},
      async tick() {
        events.push(`${name}:start`);
        await body?.();
        events.push(`${name}:end`);
      },
    };
  }

  it('names the run module only', () => {
    expect(OWN_TIMER_MODULES).toEqual(['run']);
  });

  it('a review tick held by a long step no longer keeps the run module from ticking', async () => {
    const { events, log } = recorder();
    const { gate, release } = gated();
    const loop = createLoop(twoSlots, [named('review', events, () => gate), named('run', events)], log, {
      intervalMs: 5,
    });
    loop.start();
    await wait(60);
    // The iteration is held in review's tick; the run module kept ticking on its own timer.
    expect(events.filter((e) => e === 'run:end').length).toBeGreaterThan(2);
    expect(events.filter((e) => e === 'review:start')).toHaveLength(1);
    release();
    await loop.stop();
    expect(events).toContain('review:end');
  });

  it("never overlaps the run module's tick, from either timer", async () => {
    const { log } = recorder();
    let live = 0;
    let most = 0;
    const run: Module = {
      name: 'run',
      register() {},
      async tick() {
        live += 1;
        most = Math.max(most, live);
        await wait(8);
        live -= 1;
      },
    };
    const loop = createLoop(twoSlots, [run], log, { intervalMs: 1 });
    loop.start();
    await wait(60);
    await loop.stop();
    expect(most).toBe(1);
  });

  it('stop waits for a run tick in progress and starts no other', async () => {
    const { events, log } = recorder();
    const { gate, release } = gated();
    const loop = createLoop(twoSlots, [named('run', events, () => gate)], log, { intervalMs: 1 });
    loop.start();
    await wait(10);
    let stopped = false;
    const s = loop.stop().then(() => {
      stopped = true;
    });
    await wait(5);
    expect(stopped).toBe(false);
    release();
    await s;
    await wait(10);
    expect(events).toEqual(['run:start', 'run:end']);
  });

  it('an iteration joins a run tick already in progress instead of starting another', async () => {
    const { events, log } = recorder();
    const { gate, release } = gated();
    // A long interval: only the own timer's first tick starts on its own; the iteration joins it.
    const loop = createLoop(twoSlots, [named('run', events, () => gate)], log, { intervalMs: 5 });
    loop.start();
    await wait(10);
    const joined = loop.tick();
    await wait(5);
    expect(events.filter((e) => e === 'run:start')).toHaveLength(1);
    release();
    await joined;
    await loop.stop();
    expect(events.slice(0, 2)).toEqual(['run:start', 'run:end']);
  });

  it('with one live step the run module ticks only in the iteration, as before', async () => {
    const { events, log } = recorder();
    const { gate, release } = gated();
    const loop = createLoop(oneSlot, [named('run', events), named('review', events, () => gate)], log, {
      intervalMs: 5,
    });
    loop.start();
    await wait(60);
    expect(events).toEqual(['run:start', 'run:end', 'review:start']);
    release();
    await loop.stop();
  });
});

describe('the observe timers (v0.4 3.1 step 2, invariant 32)', () => {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  it('tick the exporter and sweep retention on their own timers, never stacking calls', async () => {
    const { log } = recorder();
    let ticks = 0;
    let sweeps = 0;
    let concurrent = 0;
    let maxConcurrent = 0;
    const timers = createObserveTimers(
      {
        exporter: {
          async tick() {
            ticks += 1;
            concurrent += 1;
            maxConcurrent = Math.max(maxConcurrent, concurrent);
            await wait(15);
            concurrent -= 1;
            return { sent: 0, backlog: 0 };
          },
        },
        retention: {
          async sweep() {
            sweeps += 1;
            return { texts: 0, briefs: 0, logRows: 0 };
          },
        },
      },
      log,
      { exportEveryMs: 5, sweepEveryMs: 20 },
    );
    expect(ticks).toBe(0);
    timers.start();
    timers.start();
    await wait(120);
    await timers.stop();
    expect(ticks).toBeGreaterThan(1);
    expect(sweeps).toBeGreaterThan(1);
    expect(maxConcurrent).toBe(1);
    const after = ticks;
    await wait(30);
    expect(ticks).toBe(after);
  });

  it('a hanging export delays no loop iteration, and a throwing part is logged by name and goes on', async () => {
    const { events, errors, log } = recorder();
    let release: () => void = () => {};
    const hanging = new Promise<void>((r) => {
      release = r;
    });
    let sweeps = 0;
    const timers = createObserveTimers(
      {
        exporter: {
          async tick() {
            await hanging;
            return { sent: 0, backlog: 0 };
          },
        },
        retention: {
          async sweep() {
            sweeps += 1;
            throw new TypeError('boom');
          },
        },
      },
      log,
      { exportEveryMs: 1, sweepEveryMs: 5 },
    );
    timers.start();
    await wait(20);
    const loop = createLoop(ctx, [mod('run', events)], log);
    await loop.tick();
    expect(events).toEqual(['run:start', 'run:end']);
    await wait(30);
    expect(sweeps).toBeGreaterThan(1);
    expect(errors).toContainEqual({ part: 'retention', error: 'TypeError' });
    // `stop` waits for the call in progress (each is bounded: the adapter times out at 10 s).
    let stopped = false;
    const stopping = timers.stop().then(() => {
      stopped = true;
    });
    await wait(5);
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('v0.5: the evidence check and the daily expiry run on their own timers; a throw is logged and goes on', async () => {
    expect(EVIDENCE_EVERY_MS).toBe(30_000);
    expect(RAISE_SWEEP_EVERY_MS).toBe(24 * 60 * 60_000);
    const { events, errors, log } = recorder();
    let release: () => void = () => {};
    const hanging = new Promise<void>((r) => {
      release = r;
    });
    let checks = 0;
    let sweeps = 0;
    const timers = createRaiseTimers(
      {
        async checkEvidence() {
          checks += 1;
          await hanging;
        },
        async sweep() {
          sweeps += 1;
          throw new TypeError('boom');
        },
      },
      log,
      { evidenceEveryMs: 1, sweepEveryMs: 5 },
    );
    timers.start();
    timers.start();
    await wait(30);
    // A command check that takes long holds up no loop iteration, and calls never stack.
    const loop = createLoop(ctx, [mod('review', events)], log);
    await loop.tick();
    expect(events).toEqual(['review:start', 'review:end']);
    expect(checks).toBe(1);
    expect(sweeps).toBeGreaterThan(1);
    expect(errors).toContainEqual({ part: 'expiry', error: 'TypeError' });
    let stopped = false;
    const stopping = timers.stop().then(() => {
      stopped = true;
    });
    await wait(5);
    expect(stopped).toBe(false);
    release();
    await stopping;
    const after = { checks, sweeps };
    await wait(20);
    expect({ checks, sweeps }).toEqual(after);
  });

  it('v0.6: the reaper sweeps every two minutes on its own timer; what it reaped is logged; a throw goes on', async () => {
    const warns: Record<string, unknown>[] = [];
    const errors: Record<string, unknown>[] = [];
    const log: ServiceLogger = {
      info() {},
      warn: (e, f) => {
        warns.push({ e, ...f });
      },
      error: (_e, f) => {
        errors.push(f ?? {});
      },
    };
    let sweeps = 0;
    const timer = createReaperTimer(
      {
        async sweep() {
          sweeps += 1;
          if (sweeps === 2) throw new TypeError('boom');
          return sweeps === 1 ? { sandboxes: 1, proxies: 2, harnesses: 0 } : { sandboxes: 0, proxies: 0, harnesses: 0 };
        },
      },
      log,
      { everyMs: 2 },
    );
    timer.start();
    await wait(40);
    await timer.stop();
    expect(sweeps).toBeGreaterThan(2);
    expect(warns).toEqual([{ e: 'reaper.swept', when: 'timer', sandboxes: 1, proxies: 2, harnesses: 0 }]);
    expect(errors).toContainEqual({ part: 'reaper', error: 'TypeError' });
    const after = sweeps;
    await wait(10);
    expect(sweeps).toBe(after);
  });
});
