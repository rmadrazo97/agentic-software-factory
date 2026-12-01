// PROPOSED seam for the tracker door (plan v0.8 §3.2, §5). No `Tracker` seam exists in
// `@asf/seams` yet; this file is the shape the adapter implements, written so wave A can move it
// into `packages/seams/src/types.ts` (types) and `errors.ts` (`TrackerError`) unchanged. The diff
// against plan §5 is in `core/.build/requests/ahead-v08-tracker.md`.
//
// Rules the shape carries (signals 1 to 3, inv-70, inv-71, inv-73, inv-81):
// - The tracker is the source for an item's existence, text, author and completion. The service
//   keeps key, tracker ID, app and queue state only.
// - `ItemFacts` has no text and no author: a run or digest gets facts only. `rawText` is for the
//   tool-less triage step alone. `authorOf` returns an ID the service judges; it never trusts what
//   the tracker or the text claims about authorship.
// - The adapter never completes, cancels, closes or reopens an item. Its only status write is
//   "Merged", from fixed fields.
// - An event item is rendered from fixed fields only (decision 50): no free text from a check
//   name, branch, package or advisory title reaches the tracker.

/** `open` and `merged` are open in the tracker; `completed` and `cancelled` are closed. */
export const ITEM_STATUSES = ['open', 'merged', 'completed', 'cancelled'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** What a run, the digest and the heartbeat get about an item. No title, text or author. */
export interface ItemFacts {
  /** `<prefix>-<n>` (plan 3.2), or the legacy key it was asked for (Ring 0 mapping). */
  key: string;
  /** The tracker's own stable ID for the item (GitHub: the issue's numeric `id`, as text). */
  trackerId: string;
  status: ItemStatus;
  /** When it last reached `completed` or `cancelled`; null while open. */
  completedAt: Date | null;
  /** Every time it was reopened, oldest first. */
  reopenedAt: Date[];
}

export const EVENT_KINDS = ['ci-failure', 'dependency-update', 'security-update'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * The fixed fields of an event item (decision 50, inv-81). Every field is a code, a number, a
 * commit SHA or an advisory ID; nothing free-form. Unknown fields are refused, so a caller that
 * tries to pass a check name, branch name or advisory title fails loudly.
 */
export interface EventFields {
  kind: EventKind;
  /** The commit the event is about: 40 or 64 lowercase hex. */
  commit?: string;
  /** GitHub check run ID (a red check on the protected branch). */
  checkRunId?: number;
  /** Pull request number (for example a dependency update's). Written as words, never `#n`. */
  pullRequest?: number;
  /** `GHSA-xxxx-xxxx-xxxx`. */
  advisory?: string;
  /** Dependabot alert number. */
  alertNumber?: number;
  severity?: 'low' | 'medium' | 'high' | 'critical';
}

/**
 * `request` at a door: the member's own text becomes the item (it is theirs; the service masked
 * it). `event`: the adapter renders title and body from `EventFields` alone.
 */
export type CreateItem =
  | { kind: 'request'; app: string; title: string; body: string }
  | { kind: 'event'; app: string; event: EventFields };

/** Why `authorOf` gave no person. Every one of these is a non-member to the service. */
export const NO_AUTHOR_REASONS = ['bot', 'app', 'missing', 'not-found', 'unavailable'] as const;
export type NoAuthorReason = (typeof NO_AUTHOR_REASONS)[number];

/**
 * The forge user that created the item, as the forge records it (never a login, never what the
 * text or the tracker's association field claims). `null` with a reason otherwise. Never throws:
 * any failure answers `{ forgeId: null, reason: 'unavailable' }`, so a caller cannot fail open.
 */
export type AuthorOf = { forgeId: number; reason: 'user' } | { forgeId: null; reason: NoAuthorReason };

/** Result of `setMerged`: written, already so, or closed (nothing written). */
export type SetMergedResult = 'set' | 'already' | 'closed';

export interface RawText {
  title: string;
  body: string;
  /** True when either was cut to the adapter's cap. */
  truncated: boolean;
}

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
  /** Title and body, capped. Triage only (signals 2); comments and attachments are never read. */
  rawText(key: string): Promise<RawText>;
  /** Marks the item "Merged" and links the pull request. Never completes, closes or reopens. */
  setMerged(key: string, prUrl: string): Promise<SetMergedResult>;
  /** Who created the item, judged by the forge's record only (see `AuthorOf`). */
  authorOf(key: string): Promise<AuthorOf>;
  /** The item's web link for door rows. Pure: no call. Throws `bad-key` on a malformed key. */
  url(key: string): string;
}

export const TRACKER_ERROR_CODES = [
  'bad-key',
  'bad-input',
  'not-found',
  'rate-limited',
  'unavailable',
  'bad-token',
] as const;
export type TrackerErrorCode = (typeof TRACKER_ERROR_CODES)[number];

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

/** `WorkItemKeySchema` as plan 3.2 widens it: `ASF-n` still parses. */
export const WORK_ITEM_KEY_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/;
/** A key prefix (the part before the dash). */
export const KEY_PREFIX_RE = /^[A-Z][A-Z0-9]{1,9}$/;
