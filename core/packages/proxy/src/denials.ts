// The denial reader (plan-v0.6 §3.5): tails one run's Envoy access log (the JSON line format of
// `render.ts`, `ACCESS_LOG_FIELDS`), counts denials per host and port, and hands them to the
// caller (`Proxy.denials`). A line with a missing, unknown or extra field is dropped, never parsed
// loosely; an `authority` is split with `splitAuthority`. Wave-A placeholder (V6-5 builds it).
import type { ProxyDenial } from '@asf/seams';
import { ProxyNotBuilt } from './not-built.js';

export interface DenialReaderOptions {
  /** The run folder's access log (`envoyRunFiles(runDir).accessLog`). */
  path: string;
  /** Poll interval of the tail. */
  pollMs?: number;
}

/** One access-log line as the reader accepts it, or null (dropped). */
export function parseAccessLogLine(
  _line: string,
): { listener: string; host: string; port: number; denied: boolean } | null {
  throw new ProxyNotBuilt('denials');
}

export class DenialReader {
  constructor(readonly opts: DenialReaderOptions) {}
  /** The counts so far, per host and port. */
  async read(): Promise<ProxyDenial[]> {
    throw new ProxyNotBuilt('denials');
  }
  async close(): Promise<void> {}
}
