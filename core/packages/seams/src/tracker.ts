// v0.8 (plan-v0.8 3.1, 3.2, §5): the tracker door and the dump store, two seams. The data shapes
// (`ItemFacts`, `CreateItem`, `AuthorOf`, ...) live in `@asf/api` (`tracker.ts`) and are re-exported
// by this package's index. Request ahead-v08-tracker 1 moved `Tracker` and `TrackerError` in from
// `tracker-github/src/proposed-contract.ts` unchanged; the differences from plan §5 are in that
// request (a `CreateItem` union, `authorOf` that never throws, `setMerged`'s result, `url`).
import type { Readable } from 'node:stream';
import type { AuthorOf, CreateItem, ItemFacts, RawText, SetMergedResult, TrackerErrorCode } from '@asf/api';

export interface Tracker {
  /** `<prefix>` of the keys this tracker mints. */
  readonly keyPrefix: string;
  /** Creates the item in the tracker, labelled for the poll. The service records it as a member item. */
  create(i: CreateItem): Promise<ItemFacts>;
  /**
   * Facts for each key, in the order asked. A key with no item (deleted, transferred out, a pull
   * request, another repository) is left out. A malformed key throws `TrackerError('bad-key')`.
   */
  facts(keys: string[]): Promise<ItemFacts[]>;
  /**
   * Items with the poll label changed at or after `cursor` (null: all), and the next cursor. Pass
   * the returned cursor back unchanged; an item can come back more than once.
   */
  changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }>;
  /** Title and body, capped. Triage only (signals 2, inv-72); comments and attachments are never read. */
  rawText(key: string): Promise<RawText>;
  /** Marks the item "Merged" and links the pull request. Never completes, closes or reopens (inv-73). */
  setMerged(key: string, prUrl: string): Promise<SetMergedResult>;
  /** Who created the item, judged by the forge's record only (see `AuthorOf`). Never throws. */
  authorOf(key: string): Promise<AuthorOf>;
  /** The item's web link for door rows. Pure: no call. Throws `bad-key` on a malformed key. */
  url(key: string): string;
}

/** A tracker refusal or failure. `message` is fixed text: never a token, a title or a body. */
export class TrackerError extends Error {
  override readonly name = 'TrackerError';
  constructor(
    readonly code: TrackerErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Where the nightly dump goes (3.1, inv-82): storage the client names. The service hands it only
 * `age`-encrypted bytes; the store never sees the clear dump or the identity. Names are the
 * service's own (`asf-<UTC timestamp>.sql.age`), never a path from outside.
 */
export interface DumpStore {
  /**
   * Stores one encrypted dump under `name`. Refuses (rejects, stores nothing) a name outside
   * `DUMP_NAME_RE`, a second `put` of the same name, and bytes that do not start with
   * `AGE_HEADER` (a clear dump never leaves the host, inv-82).
   */
  put(name: string, data: Readable): Promise<void>;
  /** The newest dump and when it was stored; null when none is. */
  latest(): Promise<{ name: string; at: Date } | null>;
  /** The stored bytes, as put. An unknown name rejects. */
  get(name: string): Promise<Readable>;
}

/** The dump names the service writes, and the only ones a `DumpStore` accepts. */
export const DUMP_NAME_RE = /^asf-\d{8}T\d{6}Z\.sql\.age$/;
/** The first line of every `age` v1 file; a `DumpStore` refuses anything else. */
export const AGE_HEADER = 'age-encryption.org/v1\n';

export const DUMP_STORE_ERROR_CODES = ['bad-name', 'exists', 'not-age', 'not-found', 'unavailable'] as const;
export type DumpStoreErrorCode = (typeof DUMP_STORE_ERROR_CODES)[number];

/** A dump store refusal or failure. `message` is fixed text: never a key, a URL or a byte of the dump. */
export class DumpStoreError extends Error {
  override readonly name = 'DumpStoreError';
  constructor(
    readonly code: DumpStoreErrorCode,
    message: string,
  ) {
    super(message);
  }
}
