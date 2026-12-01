// Reading a request body under a byte cap and a deadline, before anything parses it (TRG-2).

export type BodyResult =
  | { ok: true; body: Buffer }
  | { ok: false; reason: 'too_large' | 'timeout' | 'aborted' | 'bad_headers' };

const DIGITS_RE = /^[0-9]{1,16}$/;

/**
 * Checks a declared `Content-Length` against the cap without reading anything. A missing header is
 * fine (chunked); a malformed one is refused; one over the cap is refused here, so nothing is read.
 */
export function checkDeclaredLength(contentLength: string | undefined, cap: number): BodyResult | null {
  if (contentLength === undefined) return null;
  if (!DIGITS_RE.test(contentLength)) return { ok: false, reason: 'bad_headers' };
  if (Number(contentLength) > cap) return { ok: false, reason: 'too_large' };
  return null;
}

/**
 * Reads at most `cap` bytes. Stops (and closes the source through `return()`) at the first chunk
 * that would cross the cap, or when `timeoutMs` passes, so a slow or endless sender holds at most
 * `cap` bytes of memory for at most `timeoutMs`.
 */
export async function readCapped(
  source: AsyncIterable<Uint8Array>,
  cap: number,
  timeoutMs: number,
): Promise<BodyResult> {
  const it = source[Symbol.asyncIterator]();
  const chunks: Buffer[] = [];
  let size = 0;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const stop = async (): Promise<void> => {
    try {
      await it.return?.();
    } catch {
      // The source is being dropped; its own error is of no interest.
    }
  };
  try {
    for (;;) {
      let next: IteratorResult<Uint8Array> | 'timeout';
      try {
        next = await Promise.race([it.next(), deadline]);
      } catch {
        // The sender went away or the stream failed mid-body.
        return { ok: false, reason: 'aborted' };
      }
      if (next === 'timeout') {
        void stop();
        return { ok: false, reason: 'timeout' };
      }
      if (next.done) break;
      // A copy: the source may reuse its chunk after yielding it.
      const chunk = Buffer.from(next.value);
      size += chunk.length;
      if (size > cap) {
        void stop();
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(timer);
  }
  return { ok: true, body: Buffer.concat(chunks, size) };
}
