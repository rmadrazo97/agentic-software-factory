// v0.8 (plan-v0.8 3.2, §5): the data of the tracker door and of the forge's new reads. The
// `Tracker` seam itself and `TrackerError` live in `@asf/seams`; these shapes live here because the
// store, the heartbeat and `release` (which import api only) name them too. Request
// ahead-v08-tracker moved them in from `tracker-github/src/proposed-contract.ts` unchanged.
//
// Rules the shapes carry (signals 1 to 3, inv-70, inv-71, inv-73, inv-81):
// - The tracker is the source for an item's existence, text, author and completion. The service
//   keeps key, tracker ID, app and queue state only.
// - `ItemFacts` has no text and no author: a run or digest gets facts only. `rawText` is for the
//   tool-less triage step alone. `authorOf` returns an ID the service judges; it never trusts what
//   the tracker or the text claims about authorship.
// - The adapter never completes, cancels, closes or reopens an item. Its only status write is
//   "Merged", from fixed fields.
// - An event item is rendered from fixed fields only (decision 50): no free text from a check
//   name, branch, package or advisory title reaches the tracker.
import { KEY_PREFIX_RE, type Repo } from './ids.js';
import type { EventKind } from './states.js';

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
  /**
   * The app names of the item's `app:<name>` labels (`APP_LABEL_PREFIX`), when it has any; absent
   * when it has none. Names only, never text. The poll routes an item by them when several apps
   * take requests (proposed decision 84); a malformed name is kept, so the item is not placed.
   */
  appLabels?: string[];
}

/** The label prefix that names the app a tracker item is for: `app:<name>` (proposed decision 84). */
export const APP_LABEL_PREFIX = 'app:';

/** The app names in `app:<name>` labels, in label order; empty when there are none. */
export function appLabelsOf(labels: readonly string[]): string[] {
  return labels.filter((l) => l.startsWith(APP_LABEL_PREFIX)).map((l) => l.slice(APP_LABEL_PREFIX.length));
}

/**
 * The advisory severities an event item may carry (GitHub's four). v0.8 agentic defence: `unknown`,
 * an OSV record with no severity the watch can read (it takes no fast lane and pages nobody).
 */
export const ADVISORY_SEVERITIES = ['low', 'medium', 'high', 'critical', 'unknown'] as const;
export type AdvisorySeverity = (typeof ADVISORY_SEVERITIES)[number];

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
  severity?: AdvisorySeverity;
  /**
   * v0.8 agentic defence (VS-4 §2): a watch finding's package and version (`PACKAGE_TOKEN_RE`;
   * `security-update` only, never on a `MAL-` item). Rendered as data in code spans.
   */
  package?: string;
  version?: string;
}

/**
 * `request` at a door: the member's own text becomes the item (it is theirs; the service masked
 * it). `event`: the adapter renders title and body from `EventFields` alone.
 */
export type CreateItem =
  | {
      kind: 'request';
      app: string;
      title: string;
      body: string;
      /**
       * AU-2 (proposed decision 87): also label the item `app:<app>` (decision 84's routing label),
       * so a reader of a shared tracker sees the app. Absent or false: today's labels only.
       */
      appLabel?: boolean;
    }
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

/** Tracker refusal codes (`TrackerError.code` in seams). */
export const TRACKER_ERROR_CODES = [
  'bad-key',
  'bad-input',
  'not-found',
  'rate-limited',
  'unavailable',
  'bad-token',
] as const;
export type TrackerErrorCode = (typeof TRACKER_ERROR_CODES)[number];

/**
 * Why a polled item is gated (`item.gated`, inv-71): the author is no person (`NO_AUTHOR_REASONS`),
 * or a person with no level (`no-level`: in no host team `levels.*` maps).
 */
export const ITEM_GATE_REASONS = [...NO_AUTHOR_REASONS, 'no-level'] as const;
export type ItemGateReason = (typeof ITEM_GATE_REASONS)[number];

// ---- the forge's new reads (plan-v0.8 §5: `Forge` gains five methods) ----
// Raw shapes as the forge returns them. Every string field except SHAs and IDs is forge-controlled
// free text: an evaluator may compare it, never copy it into an item, a brief or a prompt (inv-81).

/** A completed check run, as `Forge.events(repo, since)` reports it. */
export interface ForgeCheckEvent {
  readonly type: 'check';
  readonly repo: Repo;
  /** The branch the check ran on (free text). */
  readonly branch: string;
  readonly headSha: string;
  readonly checkRunId: number;
  /** The check's display name (free text). Never copied. */
  readonly name: string;
  /** GitHub's conclusion string (free text until validated). */
  readonly conclusion: string;
  readonly completedAt: Date;
}

/** A pull request opened or updated, as `Forge.events(repo, since)` reports it. */
export interface ForgePullEvent {
  readonly type: 'pull';
  readonly repo: Repo;
  readonly number: number;
  /** The author's numeric forge ID; null when the forge could not say. */
  readonly authorId: number | null;
  readonly headSha: string;
  /** Base branch (free text). */
  readonly baseBranch: string;
  /** Head branch, title and body (free text). Never copied. */
  readonly headBranch: string;
  readonly title: string;
  readonly body: string;
  readonly changedPaths: readonly string[];
  /** True when the forge returned only part of the file list (GitHub: past 3000 files). */
  readonly changedPathsTruncated: boolean;
  readonly state: 'open' | 'closed' | 'merged';
}

export type ForgeEvent = ForgeCheckEvent | ForgePullEvent;

/** An open security alert, as `Forge.advisories(repo)` reports it. */
export interface ForgeAdvisory {
  readonly repo: Repo;
  readonly alertNumber: number;
  readonly ghsaId: string;
  readonly cveId: string | null;
  /** Free text until validated against `ADVISORY_SEVERITIES`. */
  readonly severity: string;
  /** Free text until validated against `ADVISORY_ECOSYSTEMS`. */
  readonly ecosystem: string;
  /** Package name, summary and description (free text). Never copied. */
  readonly packageName: string;
  readonly summary: string;
  readonly description: string;
  readonly state: 'open' | 'dismissed' | 'fixed' | 'auto_dismissed';
}

/**
 * One host team and its members' numeric forge IDs, child teams included (`Forge.teams`, plan-v0.8
 * 3.5): `levels.*` names teams. Never a login: the service maps an ID to `person_ids.opaque_id`.
 */
export interface ForgeTeam {
  readonly slug: string;
  readonly memberIds: readonly number[];
}

/**
 * The linked organisation's members and the teams asked for, read in one call (request
 * ahead-v08-people 3): one consistent snapshot. An unknown slug is absent, never an empty team.
 */
export interface OrgRoster {
  readonly org: string;
  /** Every member of the organisation by forge ID (the `'*'` level). */
  readonly members: readonly number[];
  readonly teams: readonly ForgeTeam[];
}

/**
 * v0.8 (decision 60): a person's permission on one repository (`Forge.permission`), GitHub's
 * `permission` field: `maintain` reads as `write`, `triage` as `read`. `none`: no access.
 */
export const REPO_PERMISSIONS = ['admin', 'write', 'read', 'none'] as const;
export type RepoPermission = (typeof REPO_PERMISSIONS)[number];

/** Decision 60's "repository writers": write or admin on the repository. */
export function isRepoWriter(p: RepoPermission): boolean {
  return p === 'admin' || p === 'write';
}

/**
 * One review event by a person on one pull request (`Forge.reviewEvents`, heartbeat 7): forge user
 * ID, kind and time; no body text. The service maps the ID to an opaque ID before the heartbeat.
 */
export interface ForgeReviewEvent {
  readonly userId: number;
  readonly kind: 'review' | 'comment';
  readonly at: Date;
}

// ---- AU-2 (plan-autonomy §3, proposed decision 87): app trackers, status comments, follow-ups ----

/**
 * `factory.yaml` `apps.<app>.tracker`: where the app's work items live besides the control tracker.
 * `issues`: the app's own repository's GitHub issues, polled on the deployment's tracker label.
 */
export const APP_TRACKER_KINDS = ['issues'] as const;
export type AppTrackerKind = (typeof APP_TRACKER_KINDS)[number];

/**
 * Issue #35: what `Tracker.ensureLabel` found for the poll label on the tracker repo. `exists`: it
 * was there; `created`: the factory's App made it; `refused`: GitHub refused the App (no Issues
 * write on that repo), so a person creates it or gives the App that permission.
 */
export type EnsureLabelResult = 'exists' | 'created' | 'refused';

/**
 * Issue #35: an app tracker's poll label as `factory status` shows it. `ok`: the label exists (or
 * the factory created it); `missing`: the App may not create it; `unknown`: not checked yet (the app
 * is not polled while it takes no requests) or the check failed (tried again on the next poll).
 */
export const APP_TRACKER_LABEL_STATES = ['ok', 'missing', 'unknown'] as const;
export type AppTrackerLabelState = (typeof APP_TRACKER_LABEL_STATES)[number];

/** Key prefixes an app tracker may never take: Ring 0's legacy `ASF-n` keys. */
export const RESERVED_KEY_PREFIXES: readonly string[] = ['ASF'];

/**
 * The key prefix of an app's own tracker, derived from the app name: upper case, letters and
 * digits only, an `A` before a leading digit, padded with `X` to two and cut to ten characters
 * (`KEY_PREFIX_RE`). `getrusty` → `GETRUSTY`, `asf-gui` → `ASFGUI`. Null when nothing is left or the
 * result is reserved. Two apps that derive the same prefix are refused by validate.
 */
export function appTrackerKeyPrefix(app: string): string | null {
  let p = app.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (p === '') return null;
  if (/^[0-9]/.test(p)) p = `A${p}`;
  p = p.padEnd(2, 'X').slice(0, 10);
  if (!KEY_PREFIX_RE.test(p) || RESERVED_KEY_PREFIXES.includes(p)) return null;
  return p;
}

/**
 * `DeployConfig.tracker.updates`: status comments on an item's issue. `brief`: fixed text, links and
 * the brief's title; `detailed`: also the brief's intent and acceptance criteria. Absent: none
 * (only today's "Merged" label and comment).
 */
export const TRACKER_UPDATE_MODES = ['brief', 'detailed'] as const;
export type TrackerUpdateMode = (typeof TRACKER_UPDATE_MODES)[number];

/**
 * The status comments the service posts (one per item, kind and ref; Shipped is today's "Merged"),
 * and `answer`: a requester's answer comment taken into a re-triage (once per comment).
 */
export const TRACKER_UPDATE_KINDS = ['picked-up', 'accepted', 'pr-opened', 'needs-you', 'failed', 'answer'] as const;
export type TrackerUpdateKind = (typeof TRACKER_UPDATE_KINDS)[number];

/**
 * One comment on an item's issue or on a pull request's conversation, as the forge records it.
 * `author` is the forge's record of who wrote it (`AuthorOf` rules: a comment made through any App,
 * our own included, or by a bot is no person). `body` is untrusted text, capped: it reaches a run
 * only as a follow-up item's request text, after triage (plan-autonomy §4.5).
 */
export interface ItemComment {
  /** The forge's comment ID (GitHub: globally unique, increasing). */
  id: number;
  author: AuthorOf;
  createdAt: Date;
  body: string;
  truncated: boolean;
}

/** Where a follow-up came from: an item's issue comment, a pull request comment, or a review (AU-3). */
export const FOLLOW_UP_SOURCES = ['issue', 'pr', 'review'] as const;
export type FollowUpSource = (typeof FOLLOW_UP_SOURCES)[number];

/** A follow-up item's link to its parent (`item_follow_ups`). No text. */
export interface FollowUpLink {
  source: FollowUpSource;
  /** The comment or review ID the follow-up was made from. */
  sourceId: number;
  parentWorkItemId: string;
  /** Null between the claim and the item's creation (or when that failed). */
  workItemId: string | null;
}

/**
 * AU-2's store port (`PgStore.trackerUpdates`; migrations `20261209000000002`, `…03`). Empty until
 * `DeployConfig.tracker.updates` is set or an owner comment is turned into a follow-up.
 */
export interface TrackerUpdateStore {
  /** Claims one status comment (item, kind, ref) once; false when it was claimed before. */
  claimUpdate(i: { workItemId: string; kind: TrackerUpdateKind; ref: string; at: Date }): Promise<boolean>;
  /** Gives a claim back after a failed post, so the next sweep tries again. */
  releaseUpdate(i: { workItemId: string; kind: TrackerUpdateKind; ref: string }): Promise<void>;
  /**
   * AU fixes S-L3: when one status comment was claimed (just before its post); null when it was not.
   * A tracker accept binds to the draft version the latest "picked up" comment announced.
   */
  updateClaimedAt(i: { workItemId: string; kind: TrackerUpdateKind; ref: string }): Promise<Date | null>;
  /**
   * Whole-release review Q-L: when the first status comment was claimed (the earliest claim, not
   * counting `answer` claims or replies, refs `reply-…`); null when none. The status sweep posts
   * nothing older (switching updates on posts no backlog). Absent: the sweep keeps its own mark.
   */
  firstUpdateAt?(): Promise<Date | null>;
  /** Claims a follow-up for one comment or review once; false when it was claimed before. */
  claimFollowUp(i: { source: FollowUpSource; sourceId: number; parentWorkItemId: string; at: Date }): Promise<boolean>;
  /** Records the follow-up item made for a claim (once). */
  setFollowUpItem(i: { source: FollowUpSource; sourceId: number; workItemId: string }): Promise<void>;
  /** Gives a claim back when the item could not be made (only while no item is recorded). */
  releaseFollowUp(i: { source: FollowUpSource; sourceId: number }): Promise<void>;
  /** The link of a follow-up item; null for any other item. */
  followUpOf(workItemId: string): Promise<FollowUpLink | null>;
  /** The claim for one comment or review; null when none. */
  followUpBySource(source: FollowUpSource, sourceId: number): Promise<FollowUpLink | null>;
}
// ---- end AU-2 ----
