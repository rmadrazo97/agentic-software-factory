// Derived trace and span IDs (plan 3.1 step 3, *ours*): a replayed row is the same span, so a
// refill after an outage replaces rather than duplicates (telemetry spike 5). Proposed for
// `packages/api/src/export.ts` (`traceIdFor`, `spanIdFor`, `factoryTraceId`).
import { createHash } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** OTLP refuses an all-zero ID; a hash that is all zero (never, in practice) gets its last bit set. */
function nonZero(hex: string, zero: string): string {
  return hex === zero ? `${hex.slice(0, -1)}1` : hex;
}

/** The run's UUID as 32 lowercase hex digits. Throws on anything that is not a UUID. */
export function traceIdFor(runId: string): string {
  if (!UUID_RE.test(runId)) throw new TypeError('run ID is not a UUID');
  return nonZero(runId.replaceAll('-', '').toLowerCase(), ZERO_TRACE);
}

/** What a span ID is derived from: `run:<id>`, `step:<id>`, `log:<row id>`, or one of ours. */
export type SpanIdSource =
  | { kind: 'run'; id: string }
  | { kind: 'step'; id: string }
  | { kind: 'log'; id: number }
  /** The day's `factory` root: `<environment>:<UTC date>`. */
  | { kind: 'factory'; id: string }
  /** Spans the seam was given no row for (v0.1 callers): a hash of the span's own fixed fields. */
  | { kind: 'anon'; id: string };

/** 8 bytes of SHA-256 over `<kind>:<id>`, as 16 hex digits. */
export function spanIdFor(src: SpanIdSource): string {
  return nonZero(sha256Hex(`${src.kind}:${src.id}`).slice(0, 16), ZERO_SPAN);
}

/** `YYYY-MM-DD` of a date, in UTC. */
export function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The day's `factory` trace, for events and steps without a run: 16 bytes of SHA-256 over `factory:<env>:<date>`. */
export function factoryTraceId(environment: string, at: Date): string {
  return nonZero(sha256Hex(`factory:${environment}:${utcDate(at)}`).slice(0, 32), ZERO_TRACE);
}

/** The zero-length `factory` root span of that trace. */
export function factoryRootSpanId(environment: string, at: Date): string {
  return spanIdFor({ kind: 'factory', id: `${environment}:${utcDate(at)}` });
}
