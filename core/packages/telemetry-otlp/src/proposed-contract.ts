// The v0.4 seam delta landed in `@asf/seams` at wave A (request ahead-v04-otlp items 1 and 2).
// These names stay as aliases so the adapter's modules read as before; V4-2 may inline them.
import type { EventAttrs, GenAttrs, RunAttrs, StepAttrs, Telemetry } from '@asf/seams';

export { ExportFailed, type ExportFailureStatus, type RunFields } from '@asf/seams';
export type RunAttrsV4 = RunAttrs;
export type StepAttrsV4 = StepAttrs;
export type GenAttrsV4 = GenAttrs;
export type EventAttrsV4 = EventAttrs;
export type ExportingTelemetry = Telemetry;
