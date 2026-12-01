// Fetching an inventoried URL: bounded in size and time, no redirect followed, nothing executed.
// The bytes are hashed and, on a change, copied for a person's diff; nothing else looks at them
// except the host scan in `hosts.ts`. Response headers other than the watched security headers
// (Content-Disposition, Location, ...) are never read, so no name or path comes from a response.
import { createHash } from 'node:crypto';
import { HEADER_VALUE_MAX, WATCHED_HEADERS, type WatchedHeader } from './layout.js';

/** `globalThis.fetch`'s shape; injected so tests use fakes only. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const FETCH_FAILURES = ['status', 'redirect', 'too-large', 'timeout', 'network'] as const;
export type FetchFailure = (typeof FETCH_FAILURES)[number];

export type Fetched =
  | { ok: true; bytes: Uint8Array; sha256: string; headers: Readonly<Record<WatchedHeader, string | null>> }
  | { ok: false; failure: FetchFailure; status: number | null };

export interface FetchLimits {
  maxBytes: number;
  timeoutMs: number;
  userAgent: string;
  /** Pages: only the headers matter; the body is not read. */
  headersOnly?: boolean;
}

export const sha256Hex = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

function watched(res: Response): Record<WatchedHeader, string | null> {
  const out = Object.create(null) as Record<WatchedHeader, string | null>;
  for (const name of WATCHED_HEADERS) {
    const v = res.headers.get(name);
    out[name] = v === null ? null : v.slice(0, HEADER_VALUE_MAX);
  }
  return out;
}

async function cancel(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Cancelling a stream that already failed changes nothing.
  }
}

/** One GET. Never throws: every failure is a `FetchFailure` (the caller opens one issue for it). */
export async function fetchBounded(fetch: FetchLike, url: string, limits: FetchLimits): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': limits.userAgent, accept: '*/*', 'cache-control': 'no-cache' },
      });
    } catch {
      return { ok: false, failure: controller.signal.aborted ? 'timeout' : 'network', status: null };
    }
    if (res.status >= 300 && res.status < 400) {
      await cancel(res);
      return { ok: false, failure: 'redirect', status: res.status };
    }
    if (res.status !== 200) {
      await cancel(res);
      return { ok: false, failure: 'status', status: res.status };
    }
    const headers = watched(res);
    if (limits.headersOnly) {
      await cancel(res);
      const empty = new Uint8Array(0);
      return { ok: true, bytes: empty, sha256: sha256Hex(empty), headers };
    }
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > limits.maxBytes) {
      await cancel(res);
      return { ok: false, failure: 'too-large', status: 200 };
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > limits.maxBytes) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, failure: 'too-large', status: 200 };
          }
          chunks.push(value);
        }
      } catch {
        return { ok: false, failure: controller.signal.aborted ? 'timeout' : 'network', status: 200 };
      }
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return { ok: true, bytes, sha256: sha256Hex(bytes), headers };
  } finally {
    clearTimeout(timer);
  }
}
