// v0.8 (plan-v0.8 3.2, §5): the tracker door (the dump store is `dump-store.ts`). The data shapes
// (`ItemFacts`, `CreateItem`, `AuthorOf`, ...) live in `@asf/api` (`tracker.ts`) and are re-exported
// by this package's index. Request ahead-v08-tracker 1 moved `Tracker` and `TrackerError` in from
// `tracker-github/src/proposed-contract.ts` unchanged; the differences from plan §5 are in that
// request (a `CreateItem` union, `authorOf` that never throws, `setMerged`'s result, `url`).
import type {
  AuthorOf,
  CreateItem,
  EnsureLabelResult,
  ItemComment,
  ItemFacts,
  RawText,
  SetMergedResult,
  TrackerAcceptSignal,
  TrackerErrorCode,
} from '@asf/api';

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
  /**
   * Marks the item "Merged" and links the pull request. Never completes, closes or reopens (inv-73).
   * Whole-release review Q-L: `diagram` adds the fixed-shape status diagram (`mermaidBlockFor`,
   * fixed words only) in a folded details block of the comment (`tracker.updates: detailed`).
   */
  setMerged(key: string, prUrl: string, opts?: { diagram?: boolean }): Promise<SetMergedResult>;
  /** Who created the item, judged by the forge's record only (see `AuthorOf`). Never throws. */
  authorOf(key: string): Promise<AuthorOf>;
  /** The item's web link for door rows. Pure: no call. Throws `bad-key` on a malformed key. */
  url(key: string): string;
  // ---- AU-1 (plan-autonomy §4.2, §4.5) ----
  /**
   * The accept signals on the item's issue: each comment whose whole text (trimmed) is
   * `TRACKER_ACCEPT_COMMENT`, and each time `TRACKER_ACCEPT_LABEL` was added, oldest first, with who
   * did it as the forge records it (`actorId` null for a bot, an App, the factory's own App, a deleted
   * or unreadable account). No comment text is returned: a comment is compared, never copied.
   * Optional: a tracker without it accepts nothing from the tracker (fail closed). Throws
   * `TrackerError` on a forge failure (the caller accepts nothing then).
   */
  acceptSignals?(key: string): Promise<TrackerAcceptSignal[]>;
  // ---- end AU-1 ----
  // ---- AU-2 (proposed decision 87): optional, so every earlier tracker still types ----
  /**
   * Posts one status comment on the item's issue. The service builds `body` from fixed text, links
   * and the brief's title only (plan-autonomy §4.6). Never closes, edits or deletes anything.
   */
  comment?(key: string, body: string): Promise<void>;
  /**
   * Comments on the item's issue created at or after `since`, oldest first, each with the forge's
   * record of its author (`ItemComment`). Bodies are untrusted text, capped.
   */
  comments?(key: string, since: Date): Promise<ItemComment[]>;
  // ---- end AU-2 ----
  /**
   * Issue #35: makes sure the poll label exists on the tracker repo, so a person can put it on an
   * issue (a phone included). Creates it from fixed fields (the configured name, a fixed colour and
   * description) when missing; never edits, renames or deletes a label. `refused`: the App may not
   * create it. Throws `TrackerError` on any other failure. Optional: a tracker without it is not
   * checked.
   */
  ensureLabel?(): Promise<EnsureLabelResult>;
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
