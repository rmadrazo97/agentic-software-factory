// v0.8 (plan-v0.8 3.1, §5; request ahead-v08-ops 1): the dump store seam. The name and `age`
// rules every store applies (`isDumpName`, `checkAgeHeader`) are pure and live in `@asf/api`
// (`dump.ts`); this package's index re-exports them.
import type { Readable } from 'node:stream';

/**
 * Where the nightly encrypted dump goes (plan v0.8 3.1, §5). Storage the client names; one adapter,
 * `dump-s3`. Every byte a `DumpStore` accepts is already `age`-encrypted on the host (inv-82): `put`
 * refuses anything else before a byte leaves, and `get` refuses an object that is not `age` either.
 */
export interface DumpStore {
  /** Stores `data` as `name` (`DUMP_NAME_RE`). Never overwrites: an existing name is `exists`. */
  put(name: string, data: Readable): Promise<void>;
  /** The newest stored dump (storage's own time, ties broken by name), or null when none. */
  latest(): Promise<{ name: string; at: Date } | null>;
  /** The stored bytes of `name`, still encrypted. Unknown name: `not-found`. */
  get(name: string): Promise<Readable>;
}

export const DUMP_STORE_ERRORS = ['refused', 'exists', 'not-found', 'denied', 'unavailable'] as const;
export type DumpStoreErrorCode = (typeof DUMP_STORE_ERRORS)[number];

/**
 * Why `put` (or `get`) refused. Codes only, never data. `source`: the stream itself failed (the
 * dump process died); whatever was started is abandoned and no object appears under the name.
 */
export const DUMP_REFUSALS = ['name', 'empty', 'not-age', 'age-recipient', 'too-large', 'source'] as const;
export type DumpRefusal = (typeof DUMP_REFUSALS)[number];

/**
 * A `DumpStore` failure. `refused`: the store's own check said no (a bad name, data that is not
 * `age`, data too large), nothing was sent. `exists`: the name is taken. `not-found`: no such dump.
 * `denied`: storage refused the credential or the prefix. `unavailable`: storage could not be reached
 * or answered with a server error. The message holds codes only (no key, no bytes, no URL query).
 */
export class DumpStoreError extends Error {
  override readonly name = 'DumpStoreError';
  constructor(
    readonly code: DumpStoreErrorCode,
    readonly reason: DumpRefusal | string,
  ) {
    super(`dump store ${code}: ${reason}`);
  }
}
