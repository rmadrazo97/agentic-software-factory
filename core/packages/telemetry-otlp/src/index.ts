// @asf/telemetry-otlp: the OTLP/HTTP protobuf exporter behind the `Telemetry` seam (plan-v0.4 3.1).
// Only `service/src/wiring.ts` imports this package (dependency-cruiser: adapters).
export {
  ATTRIBUTE_ALLOW_LIST,
  ENVIRONMENTS,
  type Environment,
  EVENT_LEVELS,
  eventLevel,
  LEVELS,
  OBSERVATION_TYPES,
  RESOURCE_ALLOW_LIST,
  TELEMETRY_EVENTS,
  type TelemetryEventName,
  type ValueClass,
} from './allow-list.js';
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
export { factoryRootSpanId, factoryTraceId, type SpanIdSource, spanIdFor, traceIdFor } from './ids.js';
export { isLoopbackHost, OTLP_TIMEOUT_MS, OtlpConfigError } from './post.js';
export {
  type EventAttrsV4,
  ExportFailed,
  type ExportFailureStatus,
  type ExportingTelemetry,
  type GenAttrsV4,
  type RunAttrsV4,
  type RunFields,
  type StepAttrsV4,
} from './proposed-contract.js';
export { INSTRUMENTATION_SCOPE, MAX_BUFFERED_SPANS, OtlpTelemetry, type OtlpTelemetryOptions } from './telemetry.js';
