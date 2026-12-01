// The review module's decisions (plan §6 verify, §12 lifecycle, D16). Pure: facts in, a
// decision out. The poller reads the facts, applies the decision and logs it.
import { type CheckStatus, isFactoryStatusContext, type ReviewBrief } from '@asf/api';
import type { Review } from '@asf/seams';

/** At most two fix steps per run, for red checks and changes-requested reviews together (§12). */
export const MAX_FIX_STEPS = 2;

/** How long a head may show no check at all before the service treats it as "no checks" (CI may start late). */
export const NO_CHECKS_GRACE_MS = 10 * 60 * 1000;

export interface Check {
  name: string;
  status: CheckStatus;
}

/**
 * The repo's own CI: every check but the statuses the service sets itself (`factory/verify`,
 * v0.2's `factory/review-slot`: every `factory/*` context, plan-v0.2 §3.2 step 4), so a pending
 * slot status never reads as an unfinished check.
 */
export function ciChecks(all: readonly Check[]): Check[] {
  return all.filter((c) => !isFactoryStatusContext(c.name));
}

export type CiState =
  /** Some check has not finished. */
  | { kind: 'pending' }
  /** No check at all (yet). */
  | { kind: 'none' }
  | { kind: 'green' }
  /** Every check finished and at least one failed. */
  | { kind: 'red'; failed: Check[] };

/** Checks finish before anything is decided: red needs every check done (§12 "Checks finish"). */
export function ciState(checks: readonly Check[]): CiState {
  if (checks.length === 0) return { kind: 'none' };
  if (checks.some((c) => c.status === 'pending')) return { kind: 'pending' };
  const failed = checks.filter((c) => c.status === 'failure');
  if (failed.length > 0) return { kind: 'red', failed };
  return { kind: 'green' };
}

/** Green means at least one check, all finished, none failed. No checks is never green. */
export function ciGreen(checks: readonly Check[]): boolean {
  return ciState(checks).kind === 'green';
}

/** Whether another fix step fits the run's budget. */
export function fixAllowed(fixSteps: number): boolean {
  return fixSteps < MAX_FIX_STEPS;
}

/**
 * `factory/verify` is success only if the verdict is `pass`, every criterion of the brief is
 * met (`yes`), the diff was complete and CI is green (§6). Anything else is failure: a model can
 * only raise the review, never lower it.
 */
export function verifyStatus(i: {
  brief: ReviewBrief;
  /** The accepted brief's criteria count: the review must answer each one. */
  criteria: number;
  diffTruncated: boolean;
  ciGreen: boolean;
}): 'success' | 'failure' {
  const allMet = allCriteriaMet(i.brief, i.criteria);
  return i.brief.verdict === 'pass' && allMet && !i.diffTruncated && i.ciGreen ? 'success' : 'failure';
}

export function allCriteriaMet(brief: ReviewBrief, criteria: number): boolean {
  return brief.acceptance.length >= Math.max(1, criteria) && brief.acceptance.every((a) => a.met === 'yes');
}

export type ReviewAction =
  | { kind: 'merge'; review: Review }
  | { kind: 'fix'; review: Review }
  | { kind: 'none'; why: 'no-owner-review' | 'not-head' | 'handled' };

/**
 * What the owner's reviews ask for. Only the configured owner's reviews count (invariant 1): a
 * review by anyone else starts nothing. The owner's latest approve or request-changes review
 * decides: an approval counts only on the head; a request for changes starts one fix step once.
 */
export function reviewAction(i: {
  reviews: readonly Review[];
  ownerId: number;
  headSha: string;
  /** Review IDs the run already acted on (from its `review.received` rows). */
  handled: ReadonlySet<number>;
}): ReviewAction {
  const owners = i.reviews
    .filter((r) => r.authorId === i.ownerId && r.state !== 'commented')
    .sort((a, b) => a.id - b.id);
  const latest = owners[owners.length - 1];
  if (!latest) return { kind: 'none', why: 'no-owner-review' };
  if (latest.state === 'approved') {
    return latest.commitSha === i.headSha ? { kind: 'merge', review: latest } : { kind: 'none', why: 'not-head' };
  }
  return i.handled.has(latest.id) ? { kind: 'none', why: 'handled' } : { kind: 'fix', review: latest };
}
