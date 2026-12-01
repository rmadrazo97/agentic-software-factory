// One POST of an OTLP/HTTP protobuf body (plan 3.1 step 7, inv-37). Node's `fetch`, a 10-second
// timeout covering the body too, no redirects, `https` unless the host is loopback. The response
// is read for one number, the partial-success count, and nothing in it is acted on.

import { ExportFailed } from '@asf/seams';
import { ProtobufTraceSerializer } from '@opentelemetry/otlp-transformer';

export const OTLP_TIMEOUT_MS = 10_000;
/** Bytes of a success body read at most; the partial-success message is tiny. */
export const RESPONSE_READ_LIMIT = 64 * 1024;

/** A configuration the adapter refuses at construction. The message never holds a header value. */
export class OtlpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OtlpConfigError';
  }
}

const LOOPBACK_V4 = /^127(?:\.\d{1,3}){3}$/;

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '[::1]' || LOOPBACK_V4.test(h);
}

/** Checks the traces URL: `https`, or `http` to a loopback host; no user info. */
export function checkTracesUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OtlpConfigError('OTLP endpoint is not a URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new OtlpConfigError('OTLP endpoint must not hold credentials; use the headers');
  }
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return url;
  throw new OtlpConfigError('OTLP endpoint must be https unless the host is loopback');
}

// Header names the adapter sets itself, or that would carry context to the backend (no Baggage).
const RESERVED_HEADERS = new Set([
  'content-type',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'connection',
  'host',
  'baggage',
  'traceparent',
  'tracestate',
]);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

/** Validates the configured headers; returns them with lowercase names. Errors name the header, never its value. */
export function checkHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) throw new OtlpConfigError('OTLP header name is not a token');
    if (RESERVED_HEADERS.has(lower)) throw new OtlpConfigError(`OTLP header ${lower} is set by the adapter or refused`);
    if (typeof value !== 'string' || !HEADER_VALUE.test(value)) {
      throw new OtlpConfigError(`OTLP header ${lower} has a value that is not a header value`);
    }
    out[lower] = value;
  }
  return out;
}

async function readCapped(res: Response, limit: number): Promise<Uint8Array> {
  if (res.body === null) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= limit) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const out = new Uint8Array(Math.min(size, limit));
  let off = 0;
  for (const c of chunks) {
    const part = c.subarray(0, Math.min(c.byteLength, out.byteLength - off));
    out.set(part, off);
    off += part.byteLength;
    if (off >= out.byteLength) break;
  }
  return out;
}

/** The one number read from a success body. Anything unreadable counts as no rejection. */
export function rejectedFromBody(body: Uint8Array, contentType: string | null): number {
  if (body.byteLength === 0) return 0;
  try {
    if (contentType?.toLowerCase().includes('json')) {
      const parsed = JSON.parse(new TextDecoder().decode(body)) as { partialSuccess?: { rejectedSpans?: unknown } };
      const n = Number(parsed?.partialSuccess?.rejectedSpans ?? 0);
      return Number.isSafeInteger(n) && n > 0 ? n : 0;
    }
    const n = Number(ProtobufTraceSerializer.deserializeResponse(body).partialSuccess?.rejectedSpans ?? 0);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export interface PostOptions {
  url: URL;
  headers: Readonly<Record<string, string>>;
  timeoutMs: number;
  fetch: typeof fetch;
}

/**
 * Posts one body. Resolves with the backend's rejected-span count on 2xx; rejects with
 * `ExportFailed` otherwise. A 3xx is never followed: it fails with its status and the retry rule
 * decides (the service's `observe/export-cursor.ts`), so a redirect sends nothing anywhere else.
 */
export async function postTraces(body: Uint8Array, opts: PostOptions): Promise<{ rejected: number }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs);
  try {
    let res: Response;
    try {
      res = await opts.fetch(opts.url, {
        method: 'POST',
        headers: { ...opts.headers, 'content-type': 'application/x-protobuf' },
        body,
        redirect: 'manual',
        signal: ctl.signal,
      });
    } catch {
      throw new ExportFailed(ctl.signal.aborted ? 'timeout' : 'network');
    }
    if (res.status < 200 || res.status > 299) {
      await res.body?.cancel().catch(() => {});
      throw new ExportFailed(res.status);
    }
    let data: Uint8Array;
    try {
      data = await readCapped(res, RESPONSE_READ_LIMIT);
    } catch {
      // The spans were accepted; a body cut off by the timeout costs only the count.
      return { rejected: 0 };
    }
    return { rejected: rejectedFromBody(data, res.headers.get('content-type')) };
  } finally {
    clearTimeout(timer);
  }
}
