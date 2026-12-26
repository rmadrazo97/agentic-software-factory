// The review brief comment (plan §6 "Review brief"): the model's masked brief plus the facts
// the service computed itself (checks, lines, paths hit, tier and why, coverage), stamped with
// the key and run (or, v0.2, the session head it reviewed). Model text is data: it is masked, kept on one line per cell, and cannot
// mention anyone, open an HTML comment or hide text.
import {
  acceptedViaLine,
  type CheckWeakeningHit,
  mask,
  type ReviewBrief,
  type TierReason,
  VERIFY_STATUS_CONTEXT,
  type VerifyIncompleteCause,
} from '@asf/api';
import type { TierDecision } from '../context.js';
import type { CoverageFact } from '../gates/tier.js';
import type { Check } from './rules.js';

export interface ReviewFacts {
  key: string;
  /** The run whose pull request this is; null for a session pull request (plan-v0.2 §3.3). */
  runId: string | null;
  headSha: string;
  tier: TierDecision;
  checks: readonly Check[];
  additions: number;
  deletions: number;
  files: number;
  neverAutoMerge: readonly { path: string; class: string }[];
  areaCapped: readonly string[];
  coverage: CoverageFact;
  diffTruncated: boolean;
  /** What the service set on `factory/verify`; null when setting it failed. */
  verifyStatus: 'success' | 'failure' | null;
  /**
   * AU-1 (plan-autonomy §4.7): how the brief was accepted when the service accepted it on the
   * owner's behalf (a standing rule and its commit, or the owner on the item's issue). Absent or
   * null: a person accepted on the CLI or the page, and no line is added (today's comment).
   */
  accepted?: { via: 'rule'; rule: { index: number; commit: string } } | { via: 'tracker' } | null;
  /**
   * AU-16: the change's effective risk line (`riskLine`, fixed words) and whether a merge needs one
   * approval (above `autoMergeMaxRisk`). Absent or null: the brief is unclassified, no line.
   */
  risk?: { line: string; needsApproval: boolean } | null;
  /** Autonomy AU-6: the check-weakening flags of the diff (shown only when there is one). */
  weakening?: readonly CheckWeakeningHit[];
}

const TIER_REASON_TEXT: Record<TierReason, string> = {
  'no-policy': 'no Policy could be read',
  'no-approve-merge-tier': 'the Policy has no approve-merge tier',
  'too-many-lines': 'more lines than approveMerge.maxLines',
  'required-status-missing': 'a required status is missing',
  'required-status-not-green': 'a required status is not green',
  'no-checks': 'no checks ran',
  'never-auto-merge-path': 'a never-auto-merge path is changed',
  'area-cap': 'an area caps these paths at full review',
  'diff-truncated': 'the diff was too long to review whole',
  'data-unavailable': 'some data could not be read',
  // v0.3 (§3.2, §3.4): the route forces full review, whatever the Policy says.
  program: 'a Program run publishes specs only, and each becomes a work item on merge',
  onboarding: 'an onboarding pull request, which only a person merges',
  // autonomy AU-6
  'check-weakening': 'the change may weaken a check (see the flags below)',
  // GH-104
  'verify-incomplete': 'verify did not finish, so the change is reviewed by hand',
};

/** GH-104: each cause of an incomplete verify, in plain words (fixed text). */
const VERIFY_INCOMPLETE_TEXT: Record<VerifyIncompleteCause, string> = {
  'max-turns': 'it reached its turn limit (max-turns)',
  'time-limit': "it reached the run's time limit",
};

/**
 * GH-104: the comment of a parked run whose verify did not finish. Fixed text and service values
 * only: nothing from the step's output.
 */
export function renderVerifyIncompleteComment(f: { key: string; runId: string; cause: VerifyIncompleteCause }): string {
  return [
    `### Verify incomplete · ${f.key} · run ${f.runId}`,
    '',
    `Verify did not finish: ${VERIFY_INCOMPLETE_TEXT[f.cause]}, before it returned a review brief.`,
    'The change was built and CI passed, but nobody has checked it against the brief.',
    `Tier **full-review**: please review this pull request by hand. \`${VERIFY_STATUS_CONTEXT}\` is set to failure.`,
  ].join('\n');
}

/** Autonomy AU-6: what each check-weakening kind means, in the review brief. */
const WEAKENING_TEXT: Record<CheckWeakeningHit['kind'], string> = {
  'check-config': 'check configuration or a toolchain pin',
  suppression: 'a new suppression',
  'deleted-test': 'a deleted test',
  'outside-app': "outside the app's root",
  // AU fixes S-M2
  'weakened-test': 'a test edit that removes an assertion or a test, or shortens the file',
  'hidden-content': 'a file whose content the diff does not show, so nobody has read it: git takes it for binary',
};

/** What the comment says about merging: who merges this pull request, if anyone. */
function mergeLine(f: ReviewFacts): string {
  // A session pull request is never merged by the service (plan-v0.2 §3.3): its owner merges it.
  if (f.runId === null) return 'the factory never merges a session pull request';
  // Nor an onboarding one (v0.3 §3.4 step 5).
  if (f.tier.reasons.includes('onboarding')) return 'the factory never merges an onboarding pull request';
  return 'nothing merges without your approval on this head';
}

/**
 * One line of untrusted text: masked, no line breaks, no HTML, no mentions, no table breaks.
 * AU fixes S-L1: `&` is escaped first, so a spelled entity (`&#64;x`, `&#35;1`, `http&#58;//`)
 * shows as typed and never renders as a mention, a reference or a link.
 */
export function inline(text: string, max = 1000): string {
  const one = mask(text)
    .replace(/\s+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;'))
    .replace(/@/g, '＠')
    .replace(/\|/g, '\\|')
    .trim();
  const cps = [...one];
  return cps.length <= max ? one : `${cps.slice(0, max - 1).join('')}…`;
}

/** A path from the forge, shown as code. */
export function code(path: string): string {
  return `\`${inline(path, 300).replace(/`/g, "'")}\``;
}

export function renderReviewComment(brief: ReviewBrief, f: ReviewFacts): string {
  const tierName = f.tier.tier === 'approve-merge' ? 'approve-merge' : 'full review';
  const why = f.tier.reasons.map((r) => TIER_REASON_TEXT[r]).join('; ');
  const stamp = f.runId === null ? 'session pull request' : `run ${f.runId}`;
  const merges = mergeLine(f);
  const lines: string[] = [
    `### Review brief · ${f.key} · ${stamp}`,
    '',
    `Head \`${f.headSha.slice(0, 12)}\` · tier **${tierName}**${why ? ` (${why})` : ''} · ${merges}.`,
    '',
    `**Verdict (model; it can only raise the review):** ${brief.verdict}`,
    '',
    `> ${inline(brief.summary, 1500)}`,
    '',
    '| Criterion | Met | Evidence |',
    '|---|---|---|',
    ...brief.acceptance.map((a) => `| ${inline(a.criterion, 300)} | ${a.met} | ${inline(a.evidence, 1000)} |`),
    '',
  ];
  if (brief.risks.length > 0) lines.push('**Risks**', ...brief.risks.map((r) => `- ${inline(r, 300)}`), '');
  if (brief.focus.length > 0) lines.push('**Look at**', ...brief.focus.map((r) => `- ${inline(r, 300)}`), '');

  const counts = new Map<string, number>();
  for (const c of f.checks) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
  const summary = [...counts.entries()].map(([s, n]) => `${n} ${s}`).join(', ');
  lines.push(
    '**Facts computed by the service (not by the model)**',
    `- Checks: ${f.checks.length === 0 ? 'none' : `${f.checks.length} (${summary})`}`,
    ...f.checks.filter((c) => c.status !== 'success').map((c) => `  - ${inline(c.name, 200)}: ${c.status}`),
    `- Lines: +${f.additions} −${f.deletions} in ${f.files} file${f.files === 1 ? '' : 's'}`,
    `- Never-auto-merge paths: ${f.neverAutoMerge.length === 0 ? 'none' : f.neverAutoMerge.map((h) => `${code(h.path)} (${h.class})`).join(', ')}`,
    `- Area caps: ${f.areaCapped.length === 0 ? 'none' : f.areaCapped.map(code).join(', ')}`,
    `- Coverage: ${f.coverage.status === 'unknown' ? 'unknown (no coverage status from CI)' : `${f.coverage.status} (${inline(f.coverage.name ?? '', 200)})`}`,
    `- Diff given to verify: ${f.diffTruncated ? 'truncated' : 'complete'}`,
    `- \`${VERIFY_STATUS_CONTEXT}\`: ${f.verifyStatus ?? 'not set'}`,
  );
  // AU-1: the audit line of an accept the service made for the owner (fixed words, a hex commit).
  if (f.accepted) {
    lines.push(
      `- Brief: ${f.accepted.via === 'rule' ? acceptedViaLine('rule', f.accepted.rule) : acceptedViaLine('tracker')}`,
    );
  }
  // AU-16: the risk, and the one-tap approval when the merge waits for one (fixed words).
  if (f.risk) {
    lines.push(
      `- Risk: ${f.risk.line}${f.risk.needsApproval ? ' — above the auto-merge risk limit: an authorized person comments `/approve` here or on the issue to ship this head' : ''}`,
    );
  }
  // autonomy AU-6: the flags, when there is one (the service never merges such a change by itself).
  if (f.weakening && f.weakening.length > 0) {
    const shown = f.weakening.slice(0, 20);
    lines.push(
      `- Check-weakening flags (full review; never auto-merged): ${shown
        .map((h) => `${code(h.path)} (${WEAKENING_TEXT[h.kind]}${h.detail ? `: ${inline(h.detail, 40)}` : ''})`)
        .join(', ')}${f.weakening.length > shown.length ? `, and ${f.weakening.length - shown.length} more` : ''}`,
    );
  }
  return lines.join('\n');
}
