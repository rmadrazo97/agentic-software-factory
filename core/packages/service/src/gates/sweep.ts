// v1.x CMP, the one service rule (plan-v1.x §4 "CMP", §8 call 10; decision 34; wave 1, the skill
// half). A run may open more than one pull request for one item only on a `migrate` step, each
// inside the lane's `maxOpenPRs` (and the ceiling), and only under owner call 10's
// `several-prs-per-run`. Until the owner decides call 10, the mode is `one-pr-per-run` (V1x contracts
// design §2, "CMP"): every campaign item goes through the existing line, one run and one pull
// request per batch, and decision 34 ("no service code") stays untouched.
//
// Loaded only by `wiring.ts` when CMP is on (inv-X-2: `@asf/campaigns` is never on a default start).
// In wave 1 nothing switches CMP on: a lane attaches `core:migrate` with CMP's scans (wave 2).
import type { SweepMode } from '@asf/campaigns';
import { campaignSwitch, planRun } from '@asf/campaigns';

/** Owner call 10 (plan-v1.x §8) is open: the existing line, one pull request per run. */
export const SWEEP_MODE: SweepMode = 'one-pr-per-run';

/** What the rule reads, all from service facts (the step kind, the forge's open pull requests). */
export interface SweepFacts {
  mode: SweepMode;
  /** The run's step is a `migrate` step (`core:migrate` attached by the lane). */
  migrateStep: boolean;
  /** Pull requests this run opened already. */
  openedByRun: number;
  /** The lane's `maxOpenPRs` and the policy ceiling; the lane's open pull requests now. */
  laneMaxOpenPRs: number;
  ceilingMaxOpenPRs: number;
  openInLane: number;
}

/**
 * True when the run may open one more pull request. The first one is the existing line's (the lane
 * slot check before the run started decided it). Another needs every condition of the one rule.
 */
export function sweepPrAllowed(f: SweepFacts): boolean {
  if (f.openedByRun === 0) return true;
  if (f.mode !== 'several-prs-per-run' || !f.migrateStep) return false;
  return f.openInLane < Math.min(f.laneMaxOpenPRs, f.ceilingMaxOpenPRs);
}

/**
 * CMP's switch from today's facts: on only with `core:migrate` attached to the accepting lane (no
 * lane field attaches a skill in wave 1) or a scan scheduled (CMP's scans, wave 2). Off by default.
 */
export function campaignsOn(i: {
  migrateAttached: boolean;
  scanSchedule: string | undefined;
  approveMergeMaxLines: number | null;
  ceilingMaxOpenPRs: number;
}): boolean {
  return (
    campaignSwitch({
      migrateAttached: i.migrateAttached,
      scanSchedule: i.scanSchedule,
      approveMerge: i.approveMergeMaxLines === null ? null : { maxLines: i.approveMergeMaxLines },
      ceilingMaxOpenPRs: i.ceilingMaxOpenPRs,
    }).state === 'on'
  );
}

export { planRun };
