// Derived trace and span IDs moved to `@asf/api` (`export.ts`) at wave A (request ahead-v04-otlp
// item 4); re-exported through `@asf/seams`.
export { factoryRootSpanId, factoryTraceId, type SpanIdSource, spanIdFor, traceIdFor, utcDate } from '@asf/seams';
