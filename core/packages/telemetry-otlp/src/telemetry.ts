// The `Telemetry` adapter (plan 3.1 step 7). The five seam calls build spans from fixed fields and
// buffer them; they never throw and never touch the network (telemetry invariant 3). `flush` sends
// the buffer as one OTLP/HTTP protobuf body built by OpenTelemetry's own serializer, with a resource
// the adapter builds itself: `service.name` and `deployment.environment.name`, nothing else.
import {
  type Clock,
  ENVIRONMENTS,
  type Environment,
  type EventAttrs,
  type FlushResult,
  type RunAttrs,
  type StepAttrs,
  systemClock,
  type Telemetry,
} from '@asf/seams';
import { ProtobufTraceSerializer } from '@opentelemetry/otlp-transformer';
import { DEFAULT_SERVICE_NAME } from './config.js';
import { type Attributes, type DropCounts, emptyDropCounts, guardResource } from './guard.js';
import { checkHeaders, checkTracesUrl, OTLP_TIMEOUT_MS, OtlpConfigError, postTraces } from './post.js';
import {
  type BuildContext,
  eventSpan,
  factoryRootSpan,
  type GenerationInput,
  generationSpan,
  runEndSpan,
  runRootSpan,
  type SpanRecord,
  stepSpan,
} from './spans.js';

/** More spans than one tick can produce (500 rows, at most two spans each, plus the day roots). */
export const MAX_BUFFERED_SPANS = 5_000;
export const INSTRUMENTATION_SCOPE = 'asf-factory';

export interface OtlpTelemetryOptions {
  /** The full traces URL (see `otlpConfigFromEnv`). `https`, or `http` to a loopback host. */
  url: string;
  /** From `OTEL_EXPORTER_OTLP_HEADERS` only; never logged, shown or stored. */
  headers?: Readonly<Record<string, string>>;
  environment: Environment;
  serviceName?: string;
  timeoutMs?: number;
  maxBufferedSpans?: number;
  clock?: Clock;
  fetch?: typeof fetch;
}

type OtelSpan = Parameters<typeof ProtobufTraceSerializer.serializeRequest>[0][number];

/**
 * The fields of OpenTelemetry's `ReadableSpan` the protobuf serializer reads. The adapter has no
 * tracer and no SDK `Resource`: it builds this shape from rows and casts once, at `serialize`.
 * The collector fake decodes with an independent decoder, so a field the serializer started to
 * need would show up there.
 */
interface WireSpan {
  name: string;
  kind: number;
  spanContext: () => { traceId: string; spanId: string; traceFlags: number };
  parentSpanContext?: { traceId: string; spanId: string; traceFlags: number; isRemote: boolean };
  startTime: [number, number];
  endTime: [number, number];
  status: { code: number };
  attributes: Attributes;
  links: [];
  events: [];
  droppedAttributesCount: number;
  droppedEventsCount: number;
  droppedLinksCount: number;
  resource: { attributes: Attributes; schemaUrl?: undefined };
  instrumentationScope: { name: string };
}

function hrTime(at: Date): [number, number] {
  const ms = at.getTime();
  const seconds = Math.floor(ms / 1000);
  return [seconds, (ms - seconds * 1000) * 1_000_000];
}

/** Builds the protobuf body. Exported for tests; the adapter is its only caller. */
export function serialize(spans: readonly SpanRecord[], resource: WireSpan['resource']): Uint8Array {
  const scope = { name: INSTRUMENTATION_SCOPE };
  const wire: WireSpan[] = spans.map((s) => ({
    name: s.name,
    kind: 0, // SpanKind.INTERNAL
    spanContext: () => ({ traceId: s.traceId, spanId: s.spanId, traceFlags: 1 }),
    ...(s.parentSpanId !== undefined
      ? { parentSpanContext: { traceId: s.traceId, spanId: s.parentSpanId, traceFlags: 1, isRemote: false } }
      : {}),
    startTime: hrTime(s.start),
    endTime: hrTime(s.end),
    status: { code: 0 }, // UNSET, never a message: the level attribute carries severity
    attributes: s.attributes,
    links: [],
    events: [],
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
    resource,
    instrumentationScope: scope,
  }));
  const body = ProtobufTraceSerializer.serializeRequest(wire as unknown as OtelSpan[]);
  if (body === undefined) throw new TypeError('serializer returned no body');
  return body;
}

export class OtlpTelemetry implements Telemetry {
  readonly #url: URL;
  readonly #headers: Record<string, string>;
  readonly #environment: Environment;
  readonly #timeoutMs: number;
  readonly #max: number;
  readonly #clock: Clock;
  readonly #fetch: typeof fetch;
  readonly #resource: WireSpan['resource'];
  readonly #counts: DropCounts = emptyDropCounts();
  #buffer: SpanRecord[] = [];
  #overflow = 0;

  constructor(opts: OtlpTelemetryOptions) {
    this.#url = checkTracesUrl(opts.url);
    this.#headers = checkHeaders(opts.headers ?? {});
    if (!(ENVIRONMENTS as readonly string[]).includes(opts.environment)) {
      throw new OtlpConfigError(`environment must be one of ${ENVIRONMENTS.join(', ')}`);
    }
    this.#environment = opts.environment;
    this.#timeoutMs = opts.timeoutMs ?? OTLP_TIMEOUT_MS;
    this.#max = opts.maxBufferedSpans ?? MAX_BUFFERED_SPANS;
    this.#clock = opts.clock ?? systemClock;
    this.#fetch = opts.fetch ?? fetch;
    const resource = guardResource(
      { 'service.name': opts.serviceName ?? DEFAULT_SERVICE_NAME, 'deployment.environment.name': opts.environment },
      this.#counts,
    );
    if (resource['service.name'] === undefined) throw new OtlpConfigError('service name is not a registered name');
    this.#resource = { attributes: resource };
  }

  /** Attributes and spans dropped by the guard since construction (inv-29: dropped and counted). */
  get drops(): Readonly<DropCounts> {
    return { ...this.#counts };
  }

  /** Spans waiting for the next `flush`. */
  get buffered(): number {
    return this.#buffer.length;
  }

  #add(build: (ctx: BuildContext) => SpanRecord | null): void {
    try {
      const span = build({ environment: this.#environment, now: this.#clock.now(), counts: this.#counts });
      if (span === null) return;
      if (this.#buffer.length >= this.#max) {
        this.#overflow += 1;
        return;
      }
      this.#buffer.push(span);
    } catch {
      // Never throws (seam rule): a malformed call is a dropped span, counted.
      this.#counts.span += 1;
    }
  }

  startRun(a: RunAttrs): void {
    this.#add((ctx) => runRootSpan(a, ctx));
  }
  step(a: StepAttrs): void {
    this.#add((ctx) => stepSpan(a, ctx));
  }
  /** The seam's `GenAttrs` (a run-less step's too: item key, no model); a proxy call's `seq`, `priced`, `costUsd` (V7-9). */
  generation(a: GenerationInput): void {
    this.#add((ctx) => generationSpan(a, ctx));
  }
  event(a: EventAttrs): void {
    this.#add((ctx) => eventSpan(a, ctx));
  }
  endRun(a: RunAttrs): void {
    this.#add((ctx) => runEndSpan(a, ctx));
  }

  /**
   * Sends everything buffered as one request and empties the buffer, whatever the result: the
   * caller rebuilds the batch from the run log on a retry (plan 3.1 step 2). Resolves with the
   * spans sent and rejected (by the backend, or dropped here when the buffer was full); rejects
   * with `ExportFailed` only. An empty buffer sends nothing and opens no connection.
   */
  async flush(): Promise<FlushResult> {
    const batch = this.#buffer;
    const overflow = this.#overflow;
    this.#buffer = [];
    this.#overflow = 0;
    if (batch.length === 0) return { sent: 0, rejected: overflow };
    const spans = this.#withRoots(batch);
    let body: Uint8Array;
    try {
      body = serialize(spans, this.#resource);
    } catch {
      // Cannot happen with guarded attributes; if it does, the batch is lost and counted, not retried for ever.
      return { sent: 0, rejected: spans.length + overflow };
    }
    const { rejected } = await postTraces(body, {
      url: this.#url,
      headers: this.#headers,
      timeoutMs: this.#timeoutMs,
      fetch: this.#fetch,
    });
    const refused = Math.min(rejected, spans.length);
    return { sent: spans.length - refused, rejected: refused + overflow };
  }

  /** Deduplicates by span (a replayed row is the same span: the last wins) and adds each `factory` day's root. */
  #withRoots(batch: readonly SpanRecord[]): SpanRecord[] {
    const byId = new Map<string, SpanRecord>();
    const days = new Set<string>();
    for (const s of batch) {
      byId.set(`${s.traceId}:${s.spanId}`, s);
      if (s.factoryDay !== undefined) days.add(s.factoryDay);
    }
    for (const day of days) {
      const root = factoryRootSpan(this.#environment, day, this.#counts);
      byId.set(`${root.traceId}:${root.spanId}`, root);
    }
    return [...byId.values()];
  }
}
