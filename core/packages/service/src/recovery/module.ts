// The `recovery` module (plan-v0.3 §3.3): the crash sweep at start-up and on each tick. V3-15
// places it before `run` in `MODULE_ORDER`, so a requeued run is claimable in the same tick.
import type { Module, ServiceContext } from '../context.js';

async function sweep(c: ServiceContext, when: 'start' | 'tick'): Promise<void> {
  const r = await c.recovery.sweep();
  if (r.requeued > 0 || r.failed > 0) c.log.warn('recovery.swept', { when, requeued: r.requeued, failed: r.failed });
}

export const recoveryModule: Module = {
  name: 'recovery',
  register(): void {
    // No action: recovery answers no door.
  },
  // A store that fails here refuses the start (main), rather than run with live rows from before.
  start: (c) => sweep(c, 'start'),
  tick: (c) => sweep(c, 'tick'),
};
