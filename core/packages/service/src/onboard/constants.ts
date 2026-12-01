// The onboarding module's own fixed values (plan-v0.8 3.5; onboarding §1, §3, §7). The contract it
// shares with the rest of the service (levels, triggers, aggregates, smoke, `history`) is `@asf/api`'s
// (request ahead-v08-onboard 1 to 3, folded at the v0.8 integration).

// ---- the history secret scan (onboarding §3; inv-77's third clause) ----

/** Fixed bounds of the history scan. Past them the scan is `truncated`, which must be acknowledged too. */
export const HISTORY_SCAN_LIMITS = {
  /** Distinct blobs read. */
  maxBlobs: 200_000,
  /** Bytes read in all. */
  maxBytes: 2 * 1024 * 1024 * 1024,
  /** Findings listed in the brief (the fingerprint covers all of them). */
  listed: 5,
} as const;

/** One finding of the history scan: rule, the commit that added the blob, its path, lines. Never a value. */
export interface HistoryFinding {
  rule: string;
  commit: string;
  path: string;
  count: number;
}

/**
 * Acknowledgement (onboarding §3: findings "block the PR until acknowledged"). *(ours)* The
 * onboarding estimate (`onboard` action) states the history scan's result as one fixed
 * acceptance line holding its fingerprint; accepting that brief (CLI only, the owner) is the
 * acknowledgement, bound by the brief's sha256. No new action, store method or wait kind.
 */
export const HISTORY_ACK_PREFIX = 'History secret scan:';

// ---- the control-repo pull request (plan-v0.8 3.5 step 5, `HANDOVER.md`) ----

/** The exit-checks record (delivery, "Record"): created by onboarding when the control repo has none. */
export const HANDOVER_PATH = 'HANDOVER.md';
/** Step 5's skill drafts in the control repo (onboarding §1, §7: drafts by PR, owners certify by merging). */
export const CONVENTIONS_SKILL_PATH = '.factory/skills/conventions/SKILL.md';
export const verifySkillPath = (app: string): string => `.factory/skills/verify-${app}/SKILL.md`;
/** Onboarding §1: hand-reviewable files only, under 400 lines per app (all service-written files together). */
export const CONTROL_PR_LINES_MAX = 400;
