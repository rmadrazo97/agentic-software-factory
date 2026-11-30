import type { Telemetry } from './types.js';

/** v0.1 telemetry: the run log is the record (decision D9). */
export const noopTelemetry: Telemetry = {
  startRun: () => {},
  step: () => {},
  generation: () => {},
  event: () => {},
  endRun: () => {},
};
