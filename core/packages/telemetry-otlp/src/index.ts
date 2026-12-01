// @asf/telemetry-otlp: the OTLP/HTTP protobuf exporter behind the `Telemetry` seam (plan-v0.4 3.1).
// Only `service/src/wiring.ts` imports this package (dependency-cruiser: adapters). The export
// contract it applies (allow-list, value classes, event table, derived IDs) is `@asf/api`'s
// `export.ts`; import it from there, not from here.
export { DEFAULT_SERVICE_NAME, type OtlpEnvConfig, otlpConfigFromEnv, tracesUrlFromEndpoint } from './config.js';
export {
  applyTick,
  backoffMs,
  classifyFailure,
  EXPORT_BACKOFF_MAX_MS,
  EXPORT_BATCH_ROWS,
  EXPORT_TICK_MS,
  type ExportCursorState,
  type ExportFailedRow,
  type FailureClass,
  type FailureStreak,
  flushOutcome,
  initialExportState,
  isDue,
  type TickOutcome,
  type TickResult,
} from './cursor.js';
export { type DropCounts, type DropReason, guardAttributes, guardResource } from './guard.js';
export { isLoopbackHost, OTLP_TIMEOUT_MS, OtlpConfigError } from './post.js';
export { INSTRUMENTATION_SCOPE, MAX_BUFFERED_SPANS, OtlpTelemetry, type OtlpTelemetryOptions } from './telemetry.js';
