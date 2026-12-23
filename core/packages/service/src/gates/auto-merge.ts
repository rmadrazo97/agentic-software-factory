// The auto-merge switch (decision 68): pure rules, facts in, reasons out. `review/auto-merge.ts`
// reads the facts again right before a merge and calls `tryMerge` only when `autoMergeRefusals`
// gives none.
//
// - The switch is the Policy's `mergeTiers.autoMerge.mode`. It is on only when every Policy the
//   head is judged by (the applied one, and on the control repo the merge base's) says `low-risk`;
//   one that cannot be read, or says anything else, keeps it off (report-only exactly as v0.5).
//   The applied Policy comes from the control repo's protected branch, so only a person's merged
//   pull request turns it on; a pack policy cannot (spec's combine floor), and the service never
//   merges a change to the factory's own files (`AUTO_MERGE_PROTECTED_PATHS`; the tier already
//   makes those full review).
// - A candidate is a run in the lowest-risk tier: `approve-merge`, with a report at the tier that
//   said "would". Every other run stays report-only: no reason is logged for it.
// - Every reason that applies is listed, in `AUTO_MERGE_REFUSALS` order; a fact that could not be
//   read is the worst case (fail closed).
// - Decision 75: the switch acts only on a repo every judging Policy marks
//   `apps.<name>.reviews: optional`. Any other repo stays report-only: the attempt is refused
//   `reviews-required` alone (expected there, not an error) and nothing else is read. On a marked
//   repo with relaxed reviews the branch's rules must still be the §11 ones for such a repo (a pull
//   request, required status checks, force-push and deletion blocked), or the refusal is
//   `branch-rules`; the App bypass refuses on every repo.
import {
  ALWAYS_HUMAN_PATHS,
  APP_REVIEWS_DEFAULT,
  AUTO_MERGE_MODE,
  AUTO_MERGE_REFUSALS,
  type AutoMergeRefusal,
  type AutoMergeSwitchView,
  CODE_HEALTH_STATUS,
  type EffectiveConfig,
  matchAny,
  type Run,
  takeoverClass,
} from '@asf/api';
import type { BranchRules, Review } from '@asf/seams';
import type { AutoMergeReport } from '../context.js';
import { relaxedRulesHold, reviewsRequiredBy } from './ci-check.js';

export { relaxedRulesHold } from './ci-check.js';

/** The one value that turns the switch on (decision 68). */
export const AUTO_MERGE_ON = 'low-risk' as const;

// ---- autonomy AU-5 ----
/**
 * Autonomy AU-5 (decision 89): `agent-reviewed` turns the switch on too, stricter than `low-risk`:
 * every `low-risk` refusal still holds, and the review agent must have approved the checked head,
 * the diff must have no check-weakening flag, `factory/verify` must have passed, and the item must
 * have been accepted by the owner or a standing rule.
 */
export const AUTO_MERGE_AGENT_REVIEWED = 'agent-reviewed' as const;
export type AutoMergeOnMode = typeof AUTO_MERGE_ON | typeof AUTO_MERGE_AGENT_REVIEWED;

/**
 * The switch's mode across the judging Policies: off (null) unless every one is readable and on;
 * `agent-reviewed` when any of them says so (the stricter mode wins).
 */
export function autoMergeModeOf(configs: readonly (EffectiveConfig | null)[]): AutoMergeOnMode | null {
  if (configs.length === 0) return null;
  let mode: AutoMergeOnMode = AUTO_MERGE_ON;
  for (const c of configs) {
    const m = c?.policy.autoMerge?.mode;
    if (m === AUTO_MERGE_AGENT_REVIEWED) mode = AUTO_MERGE_AGENT_REVIEWED;
    else if (m !== AUTO_MERGE_ON) return null;
  }
  return mode;
}

/** The facts only `agent-reviewed` reads; null where a read failed (refused, fail closed). */
export interface AgentReviewedFacts {
  /** The latest `review.agent` row for the checked head says `approve`. */
  approvedHead: boolean | null;
  /** The head's diff has a check-weakening flag (AU-6). */
  weakened: boolean | null;
  /** `factory/verify` is `success` on the checked head. */
  verifyPassed: boolean | null;
  /** The item's brief was accepted by the owner or a standing rule. */
  accepted: boolean | null;
}

function agentReviewedRefusals(a: AgentReviewedFacts, r: Set<AutoMergeRefusal>): void {
  if (a.approvedHead === null || a.weakened === null || a.verifyPassed === null || a.accepted === null) {
    r.add('data-unavailable');
  }
  if (a.approvedHead !== true) r.add('agent-review-missing');
  if (a.weakened !== false) r.add('check-weakening');
  if (a.verifyPassed !== true) r.add('checks-not-green');
  if (a.accepted !== true) r.add('not-accepted');
}
// ---- end AU-5 ----

/**
 * Paths only a person merges, whatever the switch and the Policy's `autoMerge.paths` say: the
 * always-human paths (the factory's own definition, the switch among it; the CI and its checks;
 * the owners), and GitHub's other CODEOWNERS place. The tier already makes them full review; this
 * holds even if a later rung changed that.
 */
export const AUTO_MERGE_PROTECTED_PATHS: readonly string[] = [...ALWAYS_HUMAN_PATHS, 'docs/CODEOWNERS'];

/**
 * Whether the switch is on: every judging Policy readable and set to `low-risk` (or, autonomy AU-5,
 * `agent-reviewed`: `autoMergeModeOf` says which).
 */
export function autoMergeSwitch(configs: readonly (EffectiveConfig | null)[]): boolean {
  return autoMergeModeOf(configs) !== null;
}

/**
 * Decision 75: whether `app`'s repo is marked review-optional by every judging Policy (readable
 * and `apps.<app>.reviews: optional` in each). Anything else is `required`: the switch refuses.
 * An app marked `untested` (onboarding level 1, no test baseline) counts as `required` here, so
 * auto-merge and an `/approve` never ship its change: a person merges it.
 */
export function reviewsOptional(configs: readonly (EffectiveConfig | null)[], app: string): boolean {
  return (
    configs.length > 0 &&
    configs.every((c) => {
      const gate = c !== null && Object.hasOwn(c.policy.apps, app) ? c.policy.apps[app] : undefined;
      return gate?.reviews === 'optional' && gate.untested !== true;
    })
  );
}

/**
 * Decisions 68 and 75 as the factory `status` and the digest show them: the applied Policy's switch
 * and, per listed app (name order), whether its repo is marked review-optional.
 */
export function autoMergeSwitchView(config: EffectiveConfig): AutoMergeSwitchView {
  return {
    // autonomy AU-5: the mode in force (`agent-reviewed` or `low-risk`), or report-only.
    mode: autoMergeModeOf([config]) ?? AUTO_MERGE_MODE,
    apps: Object.keys(config.apps)
      .sort()
      .map((app) => ({ app, reviews: reviewsOptional([config], app) ? 'optional' : APP_REVIEWS_DEFAULT })),
  };
}

/** A run in the lowest-risk tier: approve-merge, and "would" when its tier was chosen. */
export function isLowestTier(run: Pick<Run, 'tier' | 'wouldAutoMerge' | 'autoMergeBlockers'>): boolean {
  return (
    run.tier === 'approve-merge' &&
    run.wouldAutoMerge === true &&
    (run.autoMergeBlockers === undefined || run.autoMergeBlockers === null || run.autoMergeBlockers.length === 0)
  );
}

/**
 * Changed files only a person merges: the list above, and (case-folded, as the launcher's takeover
 * check reads them) every never-auto-merge, always-human and forbidden class, or a path that might
 * pass for one.
 */
export function protectedPathHits(files: readonly string[]): string[] {
  return files.filter((f) => matchAny(AUTO_MERGE_PROTECTED_PATHS, f) || takeoverClass(f) !== null);
}

/**
 * Whether the branch's rules are met on `headSha` (GitHub's reading): no reviewer's latest review
 * requests changes (a dismissed one neither requests nor approves, and an earlier review of its author
 * does not count again); at least `approvals` people other than the pull request's author approved this
 * head; with `codeOwnerReview`, one of them is a code owner. `codeOwnerIds` is who the service can
 * prove is one (the configured owner: §11 has CODEOWNERS name only them).
 */
export function reviewsMet(i: {
  rules: Pick<BranchRules, 'approvals' | 'codeOwnerReview'>;
  reviews: readonly Review[];
  headSha: string;
  prAuthorId: number;
  codeOwnerIds: ReadonlySet<number>;
}): boolean {
  const latest = new Map<number, Review>();
  for (const r of [...i.reviews].sort((a, b) => a.id - b.id)) {
    if (r.state !== 'commented') latest.set(r.authorId, r);
  }
  const all = [...latest.values()];
  if (all.some((r) => r.state === 'changes_requested')) return false;
  const approvers = all.filter(
    (r) => r.state === 'approved' && r.commitSha === i.headSha && r.authorId !== i.prAuthorId,
  );
  if (approvers.length < i.rules.approvals) return false;
  if (i.rules.codeOwnerReview && !approvers.some((r) => i.codeOwnerIds.has(r.authorId))) return false;
  return true;
}

/** Rules the service can rely on: read, a sane count, and the App cannot bypass them. */
function rulesUsable(rules: BranchRules | null): rules is BranchRules {
  return (
    rules !== null &&
    rules.appCanBypass === false &&
    Number.isSafeInteger(rules.approvals) &&
    rules.approvals >= 0 &&
    typeof rules.codeOwnerReview === 'boolean'
  );
}

/** The facts read right before a merge; null where a read failed. */
export interface AutoMergeFacts {
  /** The run as stored (its tier and its report at the tier). */
  run: Pick<Run, 'tier' | 'wouldAutoMerge' | 'autoMergeBlockers' | 'headSha'>;
  /** The auto-merge report judged again on the facts below (blockers in api order). */
  report: AutoMergeReport;
  /** The head the checks were read on. */
  checkedSha: string;
  /** The repo's own CI on `checkedSha` (no `factory/*` status); null: unreadable. */
  ci: readonly { name: string; status: string }[] | null;
  /** Every check and status on `checkedSha` (`code-health` among them); null: unreadable. */
  all: readonly { name: string; status: string }[] | null;
  /** The pull request's changed files and author. */
  files: readonly string[];
  prAuthorId: number;
  /** Decision 75: the repo is marked review-optional by every judging Policy (`reviewsOptional`). */
  reviewsOptional: boolean;
  rules: BranchRules | null;
  reviews: readonly Review[] | null;
  codeOwnerIds: ReadonlySet<number>;
  /**
   * Decision 75: on a review-optional repo whose branch requires code-owner review, whether the
   * pull request touches a path the default branch's CODEOWNERS gives the owner (GitHub asks the
   * code owner only then). Null: the changed files or CODEOWNERS could not be read (fail closed).
   * Absent: every pull request needs the code owner, as before.
   */
  ownerPathTouched?: boolean | null;
  /** The head and mergeable flag read again after everything else; null: unreadable. */
  now: { headSha: string; mergeable: boolean | null; state: string } | null;
  /** Paused, killed, or the app killed; null: unreadable (read as killed). */
  killed: boolean | null;
  /**
   * v0.8 agentic defence (inv-86): the run's `runs.cooldown_version` read again right before the
   * merge; a version refuses `report-blocked` (its report carries `cooldown-exception`). Absent: a
   * caller from before VS-3, whose stored report at the tier already holds the blocker.
   */
  cooldownVersion?: string | null;
  /** Autonomy AU-5: present in `agent-reviewed` mode only (absent: `low-risk`, as before). */
  agentReviewed?: AgentReviewedFacts;
}

const green = (checks: readonly { name: string; status: string }[]) =>
  checks.length > 0 && checks.every((c) => c.status === 'success' || c.status === 'neutral');

/** Every reason not to merge, in `AUTO_MERGE_REFUSALS` order; empty: merge. */
export function autoMergeRefusals(f: AutoMergeFacts): AutoMergeRefusal[] {
  const r = new Set<AutoMergeRefusal>();
  if (!f.report.would || f.report.blockers.length > 0) r.add('report-blocked');
  if (f.cooldownVersion !== undefined && f.cooldownVersion !== null) r.add('report-blocked');
  if (!isLowestTier(f.run)) r.add('not-lowest-tier');

  if (f.ci === null) r.add('data-unavailable');
  // The repo's CI as §12 reads it: at least one check, all finished, none failed.
  if (f.ci === null || !green(f.ci)) r.add('checks-not-green');
  if (f.all === null) r.add('data-unavailable');
  const health = (f.all ?? []).filter((c) => c.name === CODE_HEALTH_STATUS);
  if (health.length === 0 || !health.every((c) => c.status === 'success')) r.add('code-health-not-green');

  if (protectedPathHits(f.files).length > 0) r.add('protected-path');

  // Decision 75: an unmarked repo keeps one approval and a code owner's review (decision 49).
  if (!f.reviewsOptional) r.add('reviews-required');
  if (!rulesUsable(f.rules)) {
    r.add('branch-rules');
    r.add('reviews-required');
  } else {
    // A marked repo whose reviews are relaxed must keep the guards §11 still wants there.
    if (f.reviewsOptional && !reviewsRequiredBy(f.rules) && !relaxedRulesHold(f.rules)) r.add('branch-rules');
    // Decision 75: GitHub asks a code owner only for a change to a path CODEOWNERS gives one.
    const ownerNeeded = !f.reviewsOptional || f.ownerPathTouched !== false;
    if (f.reviewsOptional && f.rules.codeOwnerReview && f.ownerPathTouched === null) {
      r.add('data-unavailable');
      r.add('reviews-required');
    }
    if (f.reviews === null) {
      r.add('data-unavailable');
      r.add('reviews-required');
    } else if (
      !reviewsMet({
        rules: { approvals: f.rules.approvals, codeOwnerReview: f.rules.codeOwnerReview && ownerNeeded },
        reviews: f.reviews,
        headSha: f.checkedSha,
        prAuthorId: f.prAuthorId,
        codeOwnerIds: f.codeOwnerIds,
      })
    ) {
      r.add('reviews-required');
    }
  }

  if (f.now === null) {
    r.add('data-unavailable');
    r.add('head-moved');
  } else {
    if (f.now.headSha !== f.checkedSha || f.run.headSha !== f.checkedSha) r.add('head-moved');
    if (f.now.state !== 'open' || f.now.mergeable !== true) r.add('not-mergeable');
  }
  if (f.killed !== false) r.add('killed');
  // autonomy AU-5
  if (f.agentReviewed !== undefined) agentReviewedRefusals(f.agentReviewed, r);
  return AUTO_MERGE_REFUSALS.filter((x) => r.has(x));
}
