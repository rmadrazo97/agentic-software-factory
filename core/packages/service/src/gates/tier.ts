// The merge tier of a pull request (plan §12 "Tier", invariant 12, decision D3). Pure.
//
// Approve-merge needs every one of: an approve-merge tier in the Policy, lines within `maxLines`,
// every `require` status green, at least one check, no never-auto-merge or always-human path, no
// `areas` cap, a complete diff and readable data. Anything else is full review, with every
// reason that applies. In v0.1 both tiers still wait for the owner's approval: nothing
// auto-merges (`mergeTiers.autoMerge` is refused by the spec subset).
//
// v0.3 (§3.2, §3.4): the item's route can only raise the tier. A Program run (specs only) and an
// onboarding pull request are always full review, with reason `program` or `onboarding`, whatever
// the Policy, the checks or the diff say.
import {
  ALWAYS_HUMAN_PATHS,
  CHECK_STATUSES,
  type CheckStatus,
  type EffectiveConfig,
  type ItemRoute,
  isFactoryStatusContext,
  matchAny,
  neverAutoMergeClass,
  pathSegments,
  TIER_REASONS,
  type TierReason,
} from '@asf/api';
import type { TierDecision } from '../context.js';

/** The pull request facts the tier reads (a subset of `Pr`). */
export interface TierPr {
  files: readonly string[];
  additions: number;
  deletions: number;
}

export interface TierInput {
  app: string;
  /** Null when the PR could not be read. */
  pr: TierPr | null;
  /** Checks and statuses on the head, merged; null when they could not be read. */
  checks: readonly { name: string; status: string }[] | null;
  /** The Policy to judge by; null when none could be read. */
  config: EffectiveConfig | null;
  diffTruncated: boolean;
  /** The work item's route (v0.3); absent or null for a session pull request or an older caller. */
  route?: ItemRoute | null;
}

const FULL = 'full-review' as const;

function isCheckStatus(s: string): s is CheckStatus {
  return (CHECK_STATUSES as readonly string[]).includes(s);
}

function ordered(reasons: Set<TierReason>): TierReason[] {
  return TIER_REASONS.filter((r) => reasons.has(r));
}

/** Changed lines as the tier counts them: additions plus deletions. */
export function changedLines(pr: TierPr): number {
  return pr.additions + pr.deletions;
}

/** Paths that force full review: the never-auto-merge list (security 3) and the always-human list. */
export function neverAutoMergeHits(files: readonly string[]): { path: string; class: string }[] {
  const hits: { path: string; class: string }[] = [];
  for (const path of files) {
    const cls = neverAutoMergeClass(path) ?? (matchAny(ALWAYS_HUMAN_PATHS, path) ? 'always-human' : null);
    if (cls) hits.push({ path, class: cls });
  }
  return hits;
}

/** Paths under an `areas` entry for this app whose `maxTier` is full review. */
export function areaCapHits(config: EffectiveConfig, app: string, files: readonly string[]): string[] {
  const capped = config.policy.areas.filter((a) => a.maxTier === FULL && (a.apps === null || a.apps.includes(app)));
  return files.filter((f) => capped.some((a) => matchAny(a.paths, f)));
}

/** The reason a route forces full review (v0.3 §3.2, §3.4), or null for a route the Policy decides. */
export function routeTierReason(route: ItemRoute | null | undefined): TierReason | null {
  if (route === 'program') return 'program';
  if (route === 'onboard') return 'onboarding';
  return null;
}

export function chooseTier(i: TierInput): TierDecision {
  const reasons = new Set<TierReason>();
  const forced = routeTierReason(i.route);
  if (forced) reasons.add(forced);
  if (!i.config) return { tier: FULL, reasons: ordered(reasons.add('no-policy')) };
  const approve = i.config.policy.approveMerge;
  if (!approve) reasons.add('no-approve-merge-tier');

  if (!i.pr || !i.checks) {
    reasons.add('data-unavailable');
  }
  if (i.pr) {
    const lines = changedLines(i.pr);
    if (!Number.isSafeInteger(lines) || lines < 0) reasons.add('data-unavailable');
    else if (approve && lines > approve.maxLines) reasons.add('too-many-lines');
    // A PR with changed lines but no file list (or an unsafe path) cannot be judged.
    if ((i.pr.files.length === 0 && lines > 0) || i.pr.files.some((f) => pathSegments(f) === null)) {
      reasons.add('data-unavailable');
    }
    if (neverAutoMergeHits(i.pr.files).length > 0) reasons.add('never-auto-merge-path');
    if (areaCapHits(i.config, i.app, i.pr.files).length > 0) reasons.add('area-cap');
  }
  if (i.checks) {
    // `factory/*` statuses (`factory/verify`, `factory/review-slot`) are the service's own, not
    // CI: they do not count as a check run (plan-v0.2 §3.2 step 4). A `require` entry still
    // names `factory/verify` explicitly below.
    if (!i.checks.some((c) => !isFactoryStatusContext(c.name))) reasons.add('no-checks');
    if (i.checks.some((c) => !isCheckStatus(c.status))) reasons.add('data-unavailable');
    for (const name of approve?.require ?? []) {
      const found = i.checks.filter((c) => c.name === name);
      if (found.length === 0) reasons.add('required-status-missing');
      // A clash (two entries for one name) counts as green only if every entry is.
      else if (!found.every((c) => c.status === 'success')) reasons.add('required-status-not-green');
    }
  }
  if (i.diffTruncated) reasons.add('diff-truncated');

  const list = ordered(reasons);
  return list.length === 0 ? { tier: 'approve-merge', reasons: [] } : { tier: FULL, reasons: list };
}

/** The more reviewed of several decisions (full review wins), with the union of their reasons. */
export function stricterTier(decisions: readonly TierDecision[]): TierDecision {
  if (decisions.length === 0) return { tier: FULL, reasons: ['no-policy'] };
  const reasons = new Set<TierReason>();
  for (const d of decisions) for (const r of d.reasons) reasons.add(r);
  const full = decisions.some((d) => d.tier === FULL);
  return full ? { tier: FULL, reasons: ordered(reasons) } : { tier: 'approve-merge', reasons: [] };
}

// ---- coverage (decision 44 as D3) ----

export interface CoverageFact {
  /** `unknown` unless the repo's own CI posts a coverage status. */
  status: CheckStatus | 'unknown';
  /** The check that carried it, or null. */
  name: string | null;
}

const COVERAGE_NAME = /(^|[^a-z])(coverage|codecov|coveralls)([^a-z]|$)/i;

/**
 * Coverage is read only as a status the repo's own CI posts (a check whose name says coverage);
 * otherwise it is `unknown`. Shown in the review brief; it never lowers the review, and in v0.1
 * nothing auto-merges, so it decides nothing.
 */
export function coverageFact(checks: readonly { name: string; status: string }[] | null): CoverageFact {
  const found = (checks ?? []).filter((c) => COVERAGE_NAME.test(c.name));
  if (found.length === 0) return { status: 'unknown', name: null };
  // Worst first: failure, pending, neutral, success; an unknown status reads as unknown.
  const rank: Record<string, number> = { failure: 0, pending: 1, neutral: 2, success: 3 };
  const worst = [...found].sort((a, b) => (rank[a.status] ?? -1) - (rank[b.status] ?? -1))[0];
  if (!worst || !isCheckStatus(worst.status)) return { status: 'unknown', name: worst?.name ?? null };
  return { status: worst.status, name: worst.name };
}
