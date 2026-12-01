import type { Telemetry } from './types.js';

/**
 * Telemetry off: v0.1's only adapter, and v0.4's with no endpoint (plan-v0.4 3.1 step 8). Every
 * call is a no-op; `flush` sends nothing and resolves zeros, so the export cursor follows the log.
 */
export const noopTelemetry: Telemetry = Object.freeze({
  startRun: () => {},
  step: () => {},
  generation: () => {},
  event: () => {},
  endRun: () => {},
  flush: async () => ({ sent: 0, rejected: 0 }),
});
