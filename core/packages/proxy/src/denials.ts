// The denial reader (plan-v0.6 §3.5): reads one run's Envoy access log (the JSON line format of
// `render.ts`, `ACCESS_LOG_FIELDS`), counts denials per host and port, and hands them to the
// caller (`Proxy.denials`). A line with a missing, unknown or extra field, a value of the wrong
// type, or more than `ACCESS_LOG_LINE_MAX` bytes is dropped, never parsed loosely. Nothing in a
// line is trusted: the authority is a destination a hostile run chose, so it is split with
// `splitAuthority`, lowercased and cut to 253 characters here, and masked again before storage
// (`deniedHostLabel`, the service). Reading is incremental: each `read` takes the bytes appended
// since the last one, so a long run's log is read once.
import { open } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import type { ProxyDenial } from '@asf/seams';
import { splitAuthority } from './hosts.js';
import { ACCESS_LOG_FIELDS, HOST_CLASSES, LISTENERS, type ListenerName } from './schema.js';

/** A line longer than this is dropped (Envoy's lines here are well under 1 KiB). */
export const ACCESS_LOG_LINE_MAX = 4096;
const HOST_MAX = 253;
const CHUNK = 64 * 1024;
const ACTIONS = new Set(['allow', 'deny']);

export interface DenialReaderOptions {
  /** The run folder's access log (`envoyRunFiles(runDir).accessLog`). */
  path: string;
}

export interface AccessLogEntry {
  listener: ListenerName;
  host: string;
  port: number;
  denied: boolean;
}

const FIELD_SET = new Set<string>(ACCESS_LOG_FIELDS);

/**
 * One access-log line as the reader accepts it, or null (dropped). `action` and `class` are null
 * when Envoy matched no route (a codec error before routing); such a line is not a denial.
 */
export function parseAccessLogLine(line: string): AccessLogEntry | null {
  if (line.length === 0 || Buffer.byteLength(line) > ACCESS_LOG_LINE_MAX) return null;
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== FIELD_SET.size || !keys.every((k) => FIELD_SET.has(k))) return null;
  const { listener, authority, method, code, action } = o;
  const cls = o.class;
  if (typeof listener !== 'string' || !(LISTENERS as readonly string[]).includes(listener)) return null;
  if (typeof authority !== 'string' || authority.length > HOST_MAX + 8) return null;
  if (method !== null && typeof method !== 'string') return null;
  if (typeof code !== 'number' || !Number.isInteger(code) || code < 0 || code > 999) return null;
  if (action !== null && (typeof action !== 'string' || !ACTIONS.has(action))) return null;
  if (cls !== null && (typeof cls !== 'string' || !(HOST_CLASSES as readonly string[]).includes(cls))) return null;
  // CONNECT authorities carry their port; an ended request's Host may not (the read hosts are 443).
  // A plain-HTTP request on a socket listener names port 80 when it names none (V6-11 fix: was 443).
  const plainHttp = method !== 'CONNECT' && listener !== 'sandbox_ended';
  const split = splitAuthority(authority, plainHttp ? 80 : 443);
  return {
    listener: listener as ListenerName,
    host: (split?.host ?? authority.trim().toLowerCase()).slice(0, HOST_MAX),
    port: split?.port ?? 0,
    denied: action === 'deny',
  };
}

/** Tails one access log by offset; `read` returns the counts so far. */
export class DenialReader {
  private offset = 0;
  private partial = '';
  private skipping = false;
  private decoder = new StringDecoder('utf8');
  private readonly counts = new Map<string, ProxyDenial>();
  /** Lines dropped as malformed so far (for tests and diagnostics; never their content). */
  dropped = 0;

  constructor(readonly opts: DenialReaderOptions) {}

  /** The counts so far, per host and port. A missing log reads as no new lines. */
  async read(): Promise<ProxyDenial[]> {
    await this.catchUp();
    return [...this.counts.values()].map((d) => ({ ...d }));
  }

  /** Nothing is held open between reads; kept for symmetry with a future streaming tail. */
  async close(): Promise<void> {}

  private async catchUp(): Promise<void> {
    let fh: Awaited<ReturnType<typeof open>>;
    try {
      fh = await open(this.opts.path, 'r');
    } catch {
      return;
    }
    try {
      const size = (await fh.stat()).size;
      // A truncated or replaced log starts over; counts already taken stay.
      if (size < this.offset) {
        this.offset = 0;
        this.partial = '';
        this.skipping = false;
        this.decoder = new StringDecoder('utf8');
      }
      const buf = Buffer.alloc(CHUNK);
      while (this.offset < size) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - this.offset), this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        // The decoder keeps a character split across two reads whole.
        this.feed(this.decoder.write(buf.subarray(0, bytesRead)));
      }
    } finally {
      await fh.close();
    }
  }

  private feed(text: string): void {
    const parts = (this.partial + text).split('\n');
    this.partial = parts.pop() ?? '';
    for (const line of parts) {
      if (this.skipping) {
        // The rest of an over-long line.
        this.skipping = false;
        this.dropped += 1;
        continue;
      }
      this.take(line);
    }
    if (Buffer.byteLength(this.partial) > ACCESS_LOG_LINE_MAX) {
      this.partial = '';
      this.skipping = true;
    }
  }

  private take(line: string): void {
    if (line.trim() === '') return;
    const e = parseAccessLogLine(line);
    if (!e) {
      this.dropped += 1;
      return;
    }
    if (!e.denied) return;
    const key = `${e.host}:${e.port}`;
    const d = this.counts.get(key) ?? { host: e.host, port: e.port, count: 0 };
    d.count += 1;
    this.counts.set(key, d);
  }
}
