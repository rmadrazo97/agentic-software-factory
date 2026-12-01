// What the OTLP collector fake records (plan-v0.4 §5), as types only, so the contract suite
// (`contract/small.ts`, shipped code) can read a collector without importing a fake
// (dependency-cruiser `no-fakes-outside-tests`). `fakes/otlp-collector.ts` implements
// `OtlpCollectorView`.

export type CollectedValue = string | number | boolean | null;

export interface CollectedSpan {
  traceId: string;
  spanId: string;
  /** Empty string when the span is a root. */
  parentSpanId: string;
  traceState: string;
  name: string;
  kind: number;
  startNs: bigint;
  endNs: bigint;
  attributes: Record<string, CollectedValue>;
  events: number;
  links: number;
  statusCode: number;
  statusMessage: string;
  resource: Record<string, CollectedValue>;
  scope: { name: string; version: string };
}

export interface CollectedRequest {
  method: string;
  path: string;
  /** Lowercase header names. */
  headers: Record<string, string>;
  raw: Buffer;
  spans: CollectedSpan[];
  /** Each `ResourceSpans` resource, in order. */
  resources: Record<string, CollectedValue>[];
  /** Set when the body did not decode. */
  decodeError?: string;
}

/** How the collector answers the next request. */
export type CollectorReply =
  | { kind: 'ok' }
  | { kind: 'partial'; rejected: number; message?: string }
  | { kind: 'status'; status: number; body?: string; contentType?: string }
  | { kind: 'redirect'; status: 301 | 302 | 307 | 308; location: string }
  | { kind: 'hang' }
  /** 200 with a JSON body that tries to instruct the client (inv-37: it must change nothing). */
  | { kind: 'instructions' };

/** The part of the collector fake `telemetryExportContract` reads. */
export interface OtlpCollectorView {
  readonly requests: CollectedRequest[];
  /** Connections accepted, including ones that never sent a full request. */
  readonly connections: number;
  /** Every span received, in arrival order. */
  readonly spans: CollectedSpan[];
  /** Answers the next request with `reply` (queued). */
  replyOnce(reply: CollectorReply): void;
  /** Forgets every request and queued reply; answers `ok` again. */
  reset(): void;
}
