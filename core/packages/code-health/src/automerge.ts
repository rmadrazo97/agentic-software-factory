// "Would auto-merge": the report-only evaluation of plan-v0.5 3.6. Pure; it decides nothing.
//
// Inputs are service-computed facts (the pull request, its checks, the Policy, the tier the
// service already chose, the item's origin, run or session) plus one model output: the
// `factory/verify` status. Invariant 42, "a model can raise a change to more review, never lower
// it", holds by construction:
// - the report takes the tier as given and never computes one, so nothing here can lower it;
// - a full-review tier always blocks (`not-approve-merge`);
// - every status is read as "green only if every entry of that name is `success`", so a model's
//   verdict (or any other status) can add a blocker and remove none; a green status the Policy
//   does not list (a vendor's approval) is never read at all.
// Missing or unreadable facts add `data-unavailable` and are otherwise read as the worst case.
import { CHECK_STATUSES, type CheckStatus, matchAny, pathSegments, VERIFY_STATUS_CONTEXT } from '@asf/api';
import {
  AUTO_MERGE_BLOCKERS,
  type AutoMergeBlocker,
  type AutoMergeReport,
  DEPENDENCY_MANIFEST_PATHS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  type ItemOrigin,
  type TierDecision,
} from './proposed-contract.js';

/** The pull request facts the report reads (a subset of `Pr`, as the tier's `TierPr`). */
export interface AutoMergePr {
  files: readonly string[];
  additions: number;
  deletions: number;
}

export interface AutoMergeInput {
  app: string;
  /** Null when the pull request could not be read. */
  pr: AutoMergePr | null;
  /** Checks and statuses on the head, merged; null when they could not be read. */
  checks: readonly { name: string; status: string }[] | null;
  /**
   * The Policy to judge by (only `policy.autoMerge` is read); null when none could be read. An
   * absent `autoMerge` (a config built before v0.5) reads as null: no auto-merge tier.
   */
  config: { policy: { autoMerge?: EffectiveAutoMerge | null } } | null;
  diffTruncated: boolean;
  /** The tier the service chose for this head (v0.1's tier function). Taken as given. */
  tier: TierDecision;
  origin: ItemOrigin;
  /** False for a session pull request: only runs are evaluated. */
  isRun: boolean;
}

/** Changed files that are dependency manifests or lockfiles (the `dependency-manifest` blocker). */
export function dependencyManifestHits(files: readonly string[]): string[] {
  return files.filter((f) => matchAny(DEPENDENCY_MANIFEST_PATHS, f));
}

function isCheckStatus(s: string): s is CheckStatus {
  return (CHECK_STATUSES as readonly string[]).includes(s);
}

/**
 * The state of one named status: `missing` when no entry has the name; `green` only when every
 * entry with the name is `success` (a clash of two entries is green only if both are).
 */
export function namedStatus(
  checks: readonly { name: string; status: string }[],
  name: string,
): 'missing' | 'green' | 'not-green' {
  const found = checks.filter((c) => c.name === name);
  if (found.length === 0) return 'missing';
  return found.every((c) => c.status === 'success') ? 'green' : 'not-green';
}

function validPolicy(p: EffectiveAutoMerge): boolean {
  return (
    Number.isSafeInteger(p.maxLines) &&
    p.maxLines >= 0 &&
    Array.isArray(p.paths) &&
    Array.isArray(p.require) &&
    (p.apps === null || Array.isArray(p.apps))
  );
}

export function autoMergeReport(i: AutoMergeInput): AutoMergeReport {
  const b = new Set<AutoMergeBlocker>();
  const policy = i.config?.policy.autoMerge ?? null;
  if (!i.config) b.add('data-unavailable');
  if (!policy) b.add('no-auto-merge-tier');
  else if (!validPolicy(policy)) b.add('data-unavailable');

  if (i.tier.tier !== 'approve-merge' || i.tier.reasons.length > 0) b.add('not-approve-merge');

  if (policy && policy.apps !== null && !policy.apps.includes(i.app)) b.add('app-not-listed');

  if (!i.pr) {
    b.add('data-unavailable');
  } else {
    const lines = i.pr.additions + i.pr.deletions;
    if (!Number.isSafeInteger(lines) || lines < 0 || i.pr.additions < 0 || i.pr.deletions < 0) {
      b.add('data-unavailable');
    } else if (policy && lines > policy.maxLines) {
      b.add('too-many-lines');
    }
    if ((i.pr.files.length === 0 && lines !== 0) || i.pr.files.some((f) => pathSegments(f) === null)) {
      b.add('data-unavailable');
    }
    if (policy && i.pr.files.some((f) => !matchAny(policy.paths, f))) b.add('path-outside');
    if (dependencyManifestHits(i.pr.files).length > 0) b.add('dependency-manifest');
  }

  // Unreadable checks are read as none at all (worst case) and flagged.
  const checks = i.checks ?? [];
  if (!i.checks) b.add('data-unavailable');
  if (checks.some((c) => !isCheckStatus(c.status))) b.add('data-unavailable');

  for (const name of policy?.require ?? []) {
    const s = namedStatus(checks, name);
    if (s === 'missing') b.add('required-status-missing');
    else if (s === 'not-green') b.add('required-status-not-green');
  }
  // Built in, listed in `require` or not (plan-v0.5 3.5, 3.6).
  if (namedStatus(checks, VERIFY_STATUS_CONTEXT) !== 'green') b.add('verify-not-pass');
  const coverage = namedStatus(checks, DIFF_COVERAGE_STATUS);
  if (coverage === 'missing') b.add('coverage-unknown');
  else if (coverage === 'not-green') b.add('coverage-red');

  if (i.origin !== 'person') b.add('agent-raised');
  if (!i.isRun) b.add('not-a-run');
  if (i.diffTruncated) b.add('diff-truncated');

  const blockers = AUTO_MERGE_BLOCKERS.filter((x) => b.has(x));
  return { would: blockers.length === 0, blockers };
}
