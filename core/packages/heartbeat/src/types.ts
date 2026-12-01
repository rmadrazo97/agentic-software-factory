// The heartbeat's input shapes (package-local) and its output shapes, which V8-0 moved to `@asf/api`
// (`heartbeat.ts`, `tracker.ts`; request ahead-v08-heartbeat) and this file re-exports under the
// names the package uses (`HeartbeatRow` is api's `AppHeartbeatRow`, `VERDICTS` api's
// `VALUE_VERDICTS`, `EVENT_TRIGGERS` api's `EVENT_KINDS`).
//
// Privacy rule (delivery "No per-person numbers", telemetry, inv-74): no input or output carries a
// login, e-mail, name or forge user ID. Where a rule must count people (three reviewers, owner
// activity), the input carries an opaque ID (`person_ids.opaque_id`), used only to count or to
// match, and never copied into an output.

import {
  APP_HEARTBEAT_NUMBERS,
  type AppHeartbeat,
  type AppHeartbeatNumber,
  type AppHeartbeatRow,
  type AutoMergeBlocker,
  EVENT_KINDS,
  HEARTBEAT_ROW_NOTES,
  HEARTBEAT_ROW_STATES,
  HEARTBEAT_ROW_UNITS,
  type HeartbeatRowNote,
  type HeartbeatRowState,
  type HeartbeatRowUnit,
  type ItemFacts,
  type MissLever,
  type MissLine,
  type OwnerActivity,
  type OwnerStatus,
  VALUE_VERDICTS,
  type ValueVerdict,
} from '@asf/api';

/** An ISO-8601 week, `YYYY-Www` (UTC). */
export type IsoWeek = string;

/** Opaque person ID (`person_ids.opaque_id`, a UUID). Never a forge ID or login. */
export type OpaqueId = string;

export type { AppHeartbeat, ItemFacts, MissLever, MissLine, OwnerStatus };

/** The heartbeat's eight numbers (delivery). */
export const HEARTBEAT_NUMBERS = APP_HEARTBEAT_NUMBERS;
export type HeartbeatNumber = AppHeartbeatNumber;

/** Delivery's "Defaults per size". */
export const TEAM_SIZES = ['solo', 'startup', 'smb'] as const;
export type TeamSize = (typeof TEAM_SIZES)[number];

// ---------------------------------------------------------------------------------------------
// Inputs. Each is a fixed-field fact the service already holds (run log), reads from the forge,
// or reads through the tracker door. No text field anywhere.
// ---------------------------------------------------------------------------------------------

/** An item with the app the service's `work_items` row names (the tracker holds no app field). */
export interface HeartbeatItem extends ItemFacts {
  app: string;
}

/** Run triggers that start without a brief acceptance (api `EVENT_KINDS`): lead time starts at the run. */
export const EVENT_TRIGGERS = EVENT_KINDS;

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
// Outputs: `DigestView.heartbeats[]` (api `AppHeartbeat`), under the package's names.
// ---------------------------------------------------------------------------------------------

/**
 * How a row is shown:
 * - `value`: the number, with its count;
 * - `counts-only`: under 10 events in the week and in four weeks: counts and totals, no value;
 * - `no-release-data`: 1 and 2 where no release step runs (never zero);
 * - `not-measured`: 8 where no code-health job runs;
 * - `no-data`: a ratio with a zero denominator.
 */
export const ROW_STATES = HEARTBEAT_ROW_STATES;
export type RowState = HeartbeatRowState;

export const ROW_UNITS = HEARTBEAT_ROW_UNITS;
export type RowUnit = HeartbeatRowUnit;

export const ROW_NOTES = HEARTBEAT_ROW_NOTES;
export type RowNote = HeartbeatRowNote;

/** One row of an app's block (api `AppHeartbeatRow`). */
export type HeartbeatRow = AppHeartbeatRow;

// ---------------------------------------------------------------------------------------------
// The auto-merge report, v0.5 shape; api's `AUTO_MERGE_BLOCKERS` ends with v0.8's `non-member`
// and `no-owner`.
// ---------------------------------------------------------------------------------------------

/** The two blockers plan-v0.8 adds to v0.5's `AUTO_MERGE_BLOCKERS`. */
export type V08AutoMergeBlocker = Extract<AutoMergeBlocker, 'no-owner' | 'non-member'>;

/**
 * v0.5's report as `applyNoOwner` takes it: structurally api's `AutoMergeReportRecord` without its
 * point, with `blockers` as plain codes so the rule can be tested on any list.
 */
export interface AutoMergeReport {
  would: boolean;
  blockers: string[];
}

/** One act that keeps an owner of `.factory/**` active (delivery "After we leave" 1): api `OwnerActivity`. */
export type OwnerActivityFact = OwnerActivity;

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

/** The three words (api `VALUE_VERDICTS`). */
export const VERDICTS = VALUE_VERDICTS;
export type Verdict = ValueVerdict;
