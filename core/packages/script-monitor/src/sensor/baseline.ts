// Baseline records. The sensor is their only writer (SEC-4): it proposes a new record in its own
// pull request, and a person merges it. Records are read from the protected branch's checkout, by
// paths built from inventory IDs only. A record that does not parse is reported, never guessed.
import { HEADER_VALUE_MAX, ITEM_ID_RE, WATCHED_HEADERS, type WatchedHeader } from './layout.js';

export interface ScriptBaseline {
  readonly version: 1;
  readonly id: string;
  readonly hash: 'on' | 'off';
  /** Null when `hash` is off: only presence is recorded. */
  readonly sha256: string | null;
  readonly bytes: number | null;
}

export interface PageBaseline {
  readonly version: 1;
  readonly id: string;
  readonly headers: Readonly<Record<WatchedHeader, string | null>>;
}

const HEX64 = /^[0-9a-f]{64}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/** Null when the record is malformed or names another ID. */
export function parseScriptBaseline(bytes: Uint8Array, id: string): ScriptBaseline | null {
  const v = parseJson(bytes);
  if (!isRecord(v) || Object.keys(v).sort().join(',') !== 'bytes,hash,id,sha256,version') return null;
  if (v.version !== 1 || v.id !== id || !ITEM_ID_RE.test(id)) return null;
  if (v.hash === 'off') {
    return v.sha256 === null && v.bytes === null
      ? Object.freeze({ version: 1, id, hash: 'off', sha256: null, bytes: null })
      : null;
  }
  if (v.hash !== 'on' || typeof v.sha256 !== 'string' || !HEX64.test(v.sha256)) return null;
  if (typeof v.bytes !== 'number' || !Number.isSafeInteger(v.bytes) || v.bytes < 0) return null;
  return Object.freeze({ version: 1, id, hash: 'on', sha256: v.sha256, bytes: v.bytes });
}

export function parsePageBaseline(bytes: Uint8Array, id: string): PageBaseline | null {
  const v = parseJson(bytes);
  if (!isRecord(v) || Object.keys(v).sort().join(',') !== 'headers,id,version') return null;
  if (v.version !== 1 || v.id !== id || !isRecord(v.headers)) return null;
  const h = v.headers;
  if (Object.keys(h).sort().join(',') !== [...WATCHED_HEADERS].sort().join(',')) return null;
  const headers = Object.create(null) as Record<WatchedHeader, string | null>;
  for (const name of WATCHED_HEADERS) {
    const x = h[name];
    if (x !== null && (typeof x !== 'string' || x.length > HEADER_VALUE_MAX)) return null;
    headers[name] = x;
  }
  return Object.freeze({ version: 1, id, headers: Object.freeze(headers) });
}

/** Stable bytes: fixed key order, two-space indent, final newline (one line per key, for a small diff). */
export function scriptBaselineBytes(b: ScriptBaseline): Uint8Array {
  const o = { version: 1, id: b.id, hash: b.hash, sha256: b.sha256, bytes: b.bytes };
  return new TextEncoder().encode(`${JSON.stringify(o, null, 2)}\n`);
}

export function pageBaselineBytes(b: PageBaseline): Uint8Array {
  const headers: Record<string, string | null> = {};
  for (const name of WATCHED_HEADERS) headers[name] = b.headers[name];
  return new TextEncoder().encode(`${JSON.stringify({ version: 1, id: b.id, headers }, null, 2)}\n`);
}
