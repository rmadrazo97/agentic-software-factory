// The recorded-shape fixtures (`fixtures/recorded/`): third-party script and page responses, some
// with hostile names in their URL, Content-Disposition, Location and body. Read as bytes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CdnResponse } from './fakes.js';

const DIR = fileURLToPath(new URL('../../fixtures/recorded/', import.meta.url));

interface ManifestEntry {
  name: string;
  url: string;
  status: number;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
}

export interface RecordedResponse extends CdnResponse {
  readonly name: string;
  readonly url: string;
  readonly bytes: Uint8Array;
}

export function recorded(): ReadonlyMap<string, RecordedResponse> {
  const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8')) as { responses: ManifestEntry[] };
  const out = new Map<string, RecordedResponse>();
  for (const r of manifest.responses) {
    const bytes =
      r.body !== undefined
        ? new Uint8Array(readFileSync(`${DIR}bodies/${r.body}`))
        : r.bodyBase64 !== undefined
          ? new Uint8Array(Buffer.from(r.bodyBase64, 'base64'))
          : new Uint8Array(0);
    out.set(r.name, { name: r.name, url: r.url, status: r.status, headers: r.headers ?? {}, body: bytes, bytes });
  }
  return out;
}

export function recordedResponse(name: string): RecordedResponse {
  const r = recorded().get(name);
  if (!r) throw new Error(`no recorded response ${name}`);
  return r;
}
