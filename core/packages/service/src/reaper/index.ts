// V6-9: the reaper (plan-v0.6 §3.5, runtime 7, inv-55). `createReaper(ctx)` is `ServiceContext.reaper`;
// `reaperModule` sweeps once at start-up (V6-11 places it in `MODULE_ORDER` and runs the
// `REAPER_INTERVAL_MS` timer). It answers no door and has no tick of its own.
import type { Module, ServiceContext } from '../context.js';

export { createReaper, type ReaperContext, SandboxReaper } from './reaper.js';

async function sweep(c: ServiceContext): Promise<void> {
  const r = await c.reaper.sweep();
  if (r.sandboxes > 0 || r.proxies > 0 || r.harnesses > 0) c.log.warn('reaper.swept', { when: 'start', ...r });
}

export const reaperModule: Module = {
  name: 'reaper',
  register(): void {
    // No action: the reaper answers no door.
  },
  start: sweep,
};
