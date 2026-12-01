import { describe, expect, it } from 'vitest';
import type { Module, ModuleName, ServiceContext, ServiceLogger } from './context.js';
import { createLoop, MODULE_ORDER, orderModules } from './loop.js';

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
      'intake',
      'run',
      'session',
      'publish',
      'review',
      'onboard',
      'observe',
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
