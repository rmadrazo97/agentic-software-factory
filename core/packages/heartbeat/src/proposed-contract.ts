// Proposed contract for V8-0 (plan-v0.8 §5), written ahead of the rung. Nothing here exists in
// `@asf/api` or `@asf/seams` yet; the exact diff is in `core/.build/requests/ahead-v08-heartbeat.md`.
// The heartbeat package implements against these local copies; V8-0 moves the starred (*) types
// to api/seams and this file then re-exports them.
//
// Privacy rule (delivery "No per-person numbers", telemetry, inv-74): no input or output carries a
// login, e-mail, name or forge user ID. Where a rule must count people (three reviewers, owner
// activity), the input carries an opaque ID (`person_ids.opaque_id`), used only to count or to
// match, and never copied into an output.

/** An ISO-8601 week, `YYYY-Www` (UTC). */
export type IsoWeek = string;

/** Opaque person ID (`person_ids.opaque_id`, a UUID). Never a forge ID or login. */
export type OpaqueId = string;

/** The heartbeat's eight numbers (delivery). */
export const HEARTBEAT_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type HeartbeatNumber = (typeof HEARTBEAT_NUMBERS)[number];

/** Delivery's "Defaults per size". */
export const TEAM_SIZES = ['solo', 'startup', 'smb'] as const;
export type TeamSize = (typeof TEAM_SIZES)[number];

// ---------------------------------------------------------------------------------------------
// Inputs. Each is a fixed-field fact the service already holds (run log), reads from the forge,
// or reads through the tracker door. No text field anywhere.
// ---------------------------------------------------------------------------------------------

/** (*) seams `ItemFacts` as plan §5 writes it: key, status, times. No text, no author. */
export interface ItemFacts {
  key: string;
  trackerId: string;
  status: 'open' | 'merged' | 'completed' | 'cancelled';
  completedAt: Date | null;
  reopenedAt: Date[];
}

/** An item with the app the service's `work_items` row names (the tracker holds no app field). */
export interface HeartbeatItem extends ItemFacts {
  app: string;
}

/** Run triggers that start without a brief acceptance (plan §5 `EVENT_KINDS`): lead time starts at the run. */
export const EVENT_TRIGGERS = ['ci-failure', 'dependency-update', 'security-update'] as const;

/** One run row, fixed fields only (run log). Every run counts in number 6, failed ones included. */
export interface RunFact {
  app: string;
  /** `request`, `backlog`, `schedule`, `alert`, one of `EVENT_TRIGGERS`, or `replay`. */
  trigger: string;
  /** The work item, or null (a run with no work item still counts in number 6). */
  key: string | null;
  startedAt: Date;
  /** Priced once when logged (cost invariant 1). Dollars, never recomputed here. */
  usd: number;
}

/** A `brief.accepted` row: lead time (number 2) starts here. */
export interface BriefAcceptFact {
  key: string;
  at: Date;
}

/**
 * One merged change on the app's default branch (forge), factory or not: number 3 and the
 * accepted-change denominators use the same rule before and after install.
 */
export interface ChangeFact {
  app: string;
  prNumber: number;
  mergedAt: Date;
  /** The work item the pull request carries (`Refs: <key>`), or null (pre-install history, human pull requests). */
  key: string | null;
  /** Merged by the auto-merge path (always false while `AUTO_MERGE_MODE` is report-only). */
  autoMerged: boolean;
  /** When a revert of this change reached the default branch (see `markReverts`), or null. */
  revertedAt: Date | null;
  /** When onboarding's hotfix rule marked a follow-up fix of this change, or null. */
  hotfixedAt: Date | null;
}

/** One pull request (forge): numbers 4 and 5. */
export interface PullFact {
  app: string;
  prNumber: number;
  /** Opened by the factory (a `factory/**` branch). Number 5 reads only these. */
  factory: boolean;
  openedAt: Date;
  /** Marked ready for review (or opened ready). */
  readyAt: Date | null;
  /** The first review by a person (not a bot, not the author). */
  firstHumanReviewAt: Date | null;
  /** Who gave that first review, opaque: counted for the three-reviewer rule, never output. */
  firstHumanReviewer: OpaqueId | null;
  mergedAt: Date | null;
  closedAt: Date | null;
  autoMerged: boolean;
}

/** One forge review event by a person on a pull request (review, review comment, approval). */
export interface ReviewEventFact {
  app: string;
  prNumber: number;
  reviewer: OpaqueId;
  at: Date;
}

/** One `code-health` check result (number 8). */
export interface HealthCheckFact {
  app: string;
  at: Date;
  passed: boolean;
}

/** Per-app facts the service knows. */
export interface AppFacts {
  app: string;
  /** Week 0's start: the app's first run row. Null before install (baseline mode). */
  firstRunAt: Date | null;
  /** A release step completes items (release-mark or the tracker's own releases). False: 1 and 2 read "no release data". */
  releaseStep: boolean;
  /** A `code-health` job runs. False: 8 reads "not measured". */
  healthJob: boolean;
  /** Flat-rate plan: number 6 is "at list price, not a bill". */
  flatRate: boolean;
  /** Telemetry spike 1 failed: cost is harness-reported. */
  harnessReportedCost: boolean;
}

/** Everything the script reads. The caller has already filtered to the apps it computes. */
export interface HeartbeatInput {
  apps: AppFacts[];
  items: HeartbeatItem[];
  runs: RunFact[];
  accepts: BriefAcceptFact[];
  changes: ChangeFact[];
  pulls: PullFact[];
  reviews: ReviewEventFact[];
  health: HealthCheckFact[];
}

// ---------------------------------------------------------------------------------------------
// Outputs (*): `DigestView.heartbeat` widens to these rows (plan §5 `actions.ts`).
// ---------------------------------------------------------------------------------------------

/**
 * How a row is shown:
 * - `value`: the number, with its count;
 * - `counts-only`: under 10 events in the week and in four weeks: counts and totals, no value;
 * - `no-release-data`: 1 and 2 where no release step runs (never zero);
 * - `not-measured`: 8 where no code-health job runs;
 * - `no-data`: a ratio with a zero denominator.
 */
export const ROW_STATES = ['value', 'counts-only', 'no-release-data', 'not-measured', 'no-data'] as const;
export type RowState = (typeof ROW_STATES)[number];

export const ROW_UNITS = ['changes', 'hours', 'percent', 'usd', 'minutes', 'trips'] as const;
export type RowUnit = (typeof ROW_UNITS)[number];

export const ROW_NOTES = [
  'early weeks',
  'reverts and hotfixes, plus reopened items',
  'harness-reported',
  'at list price, not a bill',
  'forge-visible minutes, a floor',
  'still inside 30 days',
] as const;
export type RowNote = (typeof ROW_NOTES)[number];

export interface HeartbeatRow {
  n: HeartbeatNumber;
  label: string;
  state: RowState;
  unit: RowUnit;
  /** Null unless `state` is `value`. */
  value: number | null;
  /** The events the number rests on; always shown. */
  count: number;
  /** Numerator and denominator (or sum and count) for ratios and totals. */
  totals: { numerator: number; denominator: number } | null;
  /** `week`, or `4 weeks` under the small-count rule or at Solo. */
  window: 'week' | '4 weeks';
  /** Only 3, 4 and 7, only from a baseline computed by the same rule. */
  before: number | null;
  notes: RowNote[];
}

/** The lever a miss line names (delivery "A miss"). */
export type MissLever = 'maxOpenPRs' | 'mergeTiers.autoMerge';

export interface MissLine {
  n: 3 | 4;
  lever: MissLever;
}

export interface AppHeartbeat {
  app: string;
  week: IsoWeek;
  /** At most eight rows, six at Solo or under three reviewers; ordered 1, 2, 3, 5, 4, 6, 7, 8 (speed beside stability). */
  rows: HeartbeatRow[];
  miss: MissLine[];
}

// ---------------------------------------------------------------------------------------------
// The auto-merge report (*), v0.5 shape, with plan §5's two new blockers.
// ---------------------------------------------------------------------------------------------

/** The two blockers plan-v0.8 adds to v0.5's `AUTO_MERGE_BLOCKERS`. */
export type V08AutoMergeBlocker = 'no-owner' | 'non-member';

/** v0.5's report; `blockers` holds v0.5's codes plus the two above. */
export interface AutoMergeReport {
  would: boolean;
  blockers: string[];
}

/** One act that keeps an owner of `.factory/**` active (delivery "After we leave" 1). */
export interface OwnerActivityFact {
  person: OpaqueId;
  kind: 'merge' | 'brief-accept';
  at: Date;
}

/** The no-owner rule's answer (*: `DigestView.noOwner?`, event `owner.absent`). */
export interface OwnerStatus {
  noOwner: boolean;
  reason: 'nobody-named' | 'inactive' | null;
  /** The newest qualifying act, or null when there is none. */
  lastActivityAt: Date | null;
}

// ---------------------------------------------------------------------------------------------
// Series mode and the value table (value §1 to §3).
// ---------------------------------------------------------------------------------------------

/** `all` counts every merged change; `no-auto` leaves auto-merged ones out (value §2 "Gaming"). */
export type SeriesVariant = 'all' | 'no-auto';

/** One weekly row of the series (`baseline.csv`, `week-NN.md` facts). No person column. */
export interface SeriesRow {
  week: IsoWeek;
  app: string;
  n: HeartbeatNumber;
  variant: SeriesVariant;
  /** The rule's identity; a "before" is shown only when it equals the current rule's. */
  rule: string;
  value: number | null;
  count: number;
  numerator: number | null;
  denominator: number | null;
}

export const VERDICTS = ['better', 'no better', 'cannot tell'] as const;
export type Verdict = (typeof VERDICTS)[number];
