// The one HTTP call the adapter makes. Rules: never follow a redirect (text must not reach any
// host but the configured one); a hard time limit covering the whole body; a byte cap on the
// body; a non-2xx body is never read (Presidio's error bodies can echo input); every failure is a
// fixed code, so no exception message (which might carry a URL or text) ever leaves this file.

import type { RedactFailure } from '@asf/seams';

export type HttpResult =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly reason: RedactFailure };

export interface HttpCall {
  readonly url: URL;
  readonly method: 'GET' | 'POST';
  /** JSON body for POST. */
  readonly json?: unknown;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
}

async function readCapped(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<string | 'too-large'> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return 'too-large';
    }
    chunks.push(value);
  }
  // `fatal`: invalid UTF-8 is a bad response, not text with replacement characters.
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export async function httpCall(call: HttpCall): Promise<HttpResult> {
  const timeout = AbortSignal.timeout(call.timeoutMs);
  const signal = call.signal ? AbortSignal.any([timeout, call.signal]) : timeout;
  const failure = (): RedactFailure => {
    if (call.signal?.aborted) return 'aborted';
    if (timeout.aborted) return 'timeout';
    return 'unreachable';
  };
  let res: Response;
  try {
    res = await fetch(call.url, {
      method: call.method,
      redirect: 'manual',
      signal,
      headers:
        call.method === 'POST'
          ? { 'content-type': 'application/json', accept: 'application/json' }
          : { accept: 'application/json, text/plain' },
      ...(call.method === 'POST' ? { body: JSON.stringify(call.json) } : {}),
    });
  } catch {
    return { ok: false, reason: failure() };
  }
  if (res.status < 200 || res.status > 299 || res.type === 'opaqueredirect') {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, reason: 'http-error' };
  }
  if (!res.body) return { ok: true, body: '' };
  try {
    const text = await readCapped(res.body, call.maxBytes);
    if (text === 'too-large') return { ok: false, reason: 'response-too-large' };
    return { ok: true, body: text };
  } catch {
    if (signal.aborted) return { ok: false, reason: failure() };
    return { ok: false, reason: 'bad-response' };
  }
}
