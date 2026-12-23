// Pure mappings from GitHub REST shapes to the seam's shapes. Each mapping fails closed: an
// unknown state is never "success", "approved" or "no bypass".
import type { BranchRules, FailureAnnotation, ForgeCheckStatus, Pr, Review, ReviewState } from '@asf/seams';
import { FAILURE_ANNOTATION_LIMITS } from '@asf/seams';
import { isPersonLogin, isSha } from './names.js';
import { isoTime } from './v08.js';

// ---- checks ----

export interface CheckRunLike {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

export interface StatusLike {
  id?: number;
  context: string;
  state: string;
}

// ---- autonomy review fixes (S-L6) ----
/**
 * The factory's own status names (`factory/verify`, `factory/review-slot`): only the factory's App
 * writes them. A status or check run under this prefix from anyone else (a workflow's token, another
 * App, a person) is dropped before the latest one per name is chosen, so it can neither stand in
 * for the factory's verdict nor replace it.
 */
export const FACTORY_STATUS_PREFIX = 'factory/';

/** The App that wrote a row, as GitHub reports it: a status's `creator`, a check run's `app`. */
export interface Writer {
  /** The App's own numeric ID. */
  appId: number;
  /** The App's bot login (`<slug>[bot]`); null when it could not be read (then no status counts). */
  botLogin: string | null;
}

/** A status counts if its name is not the factory's, or the factory's App created it. */
export function statusCounts(s: { context: string; creator?: { login?: string | null } | null }, w: Writer): boolean {
  if (!s.context.startsWith(FACTORY_STATUS_PREFIX)) return true;
  const login = s.creator?.login;
  return w.botLogin !== null && typeof login === 'string' && login.toLowerCase() === w.botLogin.toLowerCase();
}

/** A check run counts if its name is not the factory's, or the factory's App created it. */
export function checkRunCounts(c: { name: string; app?: { id?: number | null } | null }, w: Writer): boolean {
  return !c.name.startsWith(FACTORY_STATUS_PREFIX) || c.app?.id === w.appId;
}
// ---- end S-L6 ----

/** A check run: anything not completed is pending; only `success` passes; skipped and neutral are neutral. */
export function checkRunStatus(c: { status: string; conclusion: string | null }): ForgeCheckStatus {
  if (c.status !== 'completed') return 'pending';
  switch (c.conclusion) {
    case 'success':
      return 'success';
    case 'neutral':
    case 'skipped':
      return 'neutral';
    case 'stale':
      return 'pending';
    default:
      // failure, cancelled, timed_out, action_required, startup_failure, null, unknown
      return 'failure';
  }
}

/** A commit status: `error` and anything unknown fail. */
export function commitStatusState(state: string): ForgeCheckStatus {
  switch (state) {
    case 'success':
      return 'success';
    case 'pending':
      return 'pending';
    default:
      return 'failure';
  }
}

const SEVERITY: Record<ForgeCheckStatus, number> = { success: 0, neutral: 1, pending: 2, failure: 3 };

/** The latest run per name (highest ID). */
function latestRuns(runs: CheckRunLike[]): Map<string, CheckRunLike> {
  const latest = new Map<string, CheckRunLike>();
  for (const r of runs) {
    const cur = latest.get(r.name);
    if (!cur || r.id > cur.id) latest.set(r.name, r);
  }
  return latest;
}

/** Item 3b: the runs `mergeChecks` gives as `failure`: the latest of its name, and failed. */
export function failedRuns(runs: CheckRunLike[]): CheckRunLike[] {
  return [...latestRuns(runs).values()].filter((r) => checkRunStatus(r) === 'failure');
}

/** One annotation of `GET /repos/{o}/{r}/check-runs/{id}/annotations`, the fields read. */
export interface AnnotationLike {
  path: string;
  start_line: number | null;
  annotation_level: string | null;
  title: string | null;
  message: string | null;
}

/**
 * Item 3b: the failures among one page of `check`'s annotations (warnings and notices left out), each
 * message cut. A cut message keeps the full limit: that length is how a reader knows it was cut. So
 * a surrogate pair split by the cut leaves U+FFFD, not a shorter text (Postgres refuses half a pair).
 * GitHub gives an empty title when the tool wrote none.
 */
export function mapFailures(check: string, rows: AnnotationLike[]): FailureAnnotation[] {
  return rows
    .filter((a) => a.annotation_level === 'failure')
    .map((a) => ({
      check,
      path: a.path,
      line: a.start_line ?? null,
      title: a.title || null,
      message: (a.message ?? '').slice(0, FAILURE_ANNOTATION_LIMITS.message).replace(/[\uD800-\uDBFF]$/, '\uFFFD'),
    }));
}

/**
 * One row per name. Check runs: the latest run per name (highest ID). Statuses arrive already the
 * latest per context (combined status). A name present as both keeps the worse of the two.
 */
export function mergeChecks(
  runs: CheckRunLike[],
  statuses: StatusLike[],
): { name: string; status: ForgeCheckStatus }[] {
  const out = new Map<string, ForgeCheckStatus>();
  for (const [name, r] of latestRuns(runs)) out.set(name, checkRunStatus(r));
  for (const s of statuses) {
    const st = commitStatusState(s.state);
    const cur = out.get(s.context);
    out.set(s.context, cur === undefined || SEVERITY[st] > SEVERITY[cur] ? st : cur);
  }
  return [...out.entries()].map(([name, status]) => ({ name, status })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- reviews ----

export interface ReviewLike {
  id: number;
  user: { id: number; login?: unknown } | null;
  state: string;
  commit_id: string | null;
  body: string | null;
  /** Console reviews (RV-4): for the card's history; each is kept only when well formed. */
  submitted_at?: unknown;
  html_url?: unknown;
}

/** An `https:` web address as GitHub gives one, or null. A label for a link, never followed here. */
export function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password ? v : null;
  } catch {
    return null;
  }
}

/**
 * `DISMISSED` keeps its own state: it neither approves nor blocks any more, and as its author's latest
 * decision it keeps an earlier review of theirs from counting again. GitHub does not say on the review
 * what it was. `PENDING` (a draft only its author sees) and reviews by a deleted user are dropped.
 */
export function mapReview(r: ReviewLike): Review | null {
  if (!r.user || !Number.isInteger(r.user.id)) return null;
  let state: ReviewState;
  switch (r.state) {
    case 'APPROVED':
      state = 'approved';
      break;
    case 'CHANGES_REQUESTED':
      state = 'changes_requested';
      break;
    case 'COMMENTED':
      state = 'commented';
      break;
    case 'DISMISSED':
      state = 'dismissed';
      break;
    default:
      return null;
  }
  const out: Review = { id: r.id, authorId: r.user.id, state, commitSha: r.commit_id ?? '', body: r.body ?? '' };
  // Console reviews (RV-4): labels for the card's history. Every decision reads `authorId`.
  if (isPersonLogin(r.user.login)) out.authorLogin = r.user.login;
  const at = isoTime(r.submitted_at);
  if (at !== null) out.submittedAt = at;
  const url = httpsUrl(r.html_url);
  if (url !== null) out.url = url;
  return out;
}

// ---- pull requests ----

export interface PullLike {
  number: number;
  title: string;
  state: string;
  merged?: boolean;
  merged_at: string | null;
  draft?: boolean;
  user: { id: number } | null;
  head: { ref: string; sha: string; repo?: { full_name?: string | null } | null };
  base: { sha: string; ref?: string };
  additions?: number;
  deletions?: number;
  mergeable?: boolean | null;
  /** The merge's own commit once merged; before that, GitHub's trial merge. */
  merge_commit_sha?: string | null;
}

export interface PullFileLike {
  filename: string;
  previous_filename?: string;
}

/**
 * `files` lists every path the change touches, a rename's old path too (path rules see both).
 * `baseSha` is the merge base of base and head (what the diff is against), not GitHub's `base.sha`.
 * Item 3b: `mergeSha` is set on a merged pull request only (a closed one keeps its last trial merge).
 */
export function mapPull(p: PullLike, files: PullFileLike[], mergeBase: string): Pr {
  const paths = new Set<string>();
  for (const f of files) {
    paths.add(f.filename);
    if (f.previous_filename) paths.add(f.previous_filename);
  }
  const merged = p.merged === true || p.merged_at !== null;
  const mergeSha = p.merge_commit_sha ?? '';
  return {
    number: p.number,
    title: p.title,
    headRef: p.head.ref,
    headSha: p.head.sha,
    baseSha: mergeBase,
    state: merged ? 'merged' : p.state === 'open' ? 'open' : 'closed',
    draft: p.draft === true,
    authorId: p.user?.id ?? 0,
    files: [...paths],
    additions: p.additions ?? 0,
    deletions: p.deletions ?? 0,
    mergeable: typeof p.mergeable === 'boolean' ? p.mergeable : null,
    ...(merged && isSha(mergeSha) ? { mergeSha } : {}),
    // Context auto-merge: where the pull request points and where its head lives (when GitHub says).
    ...(typeof p.base.ref === 'string' ? { baseRef: p.base.ref } : {}),
    ...(typeof p.head.repo?.full_name === 'string' ? { headRepo: p.head.repo.full_name } : {}),
  };
}

// ---- rules ----

export interface BranchRuleLike {
  type: string;
  ruleset_id?: number;
  parameters?: Record<string, unknown>;
}

/** `current_user_can_bypass` of a ruleset, as the caller (here: the App) sees it. */
export type BypassView = 'always' | 'pull_requests_only' | 'never' | 'exempt' | undefined;

/**
 * v0.5 §5: the status checks the `required_status_checks` rules require, by context name, sorted
 * and once each (several rulesets: the union). A check bound to one App (`integration_id`) is still
 * required by that name. Any such rule GitHub does not spell out in full (no parameters, a list
 * that is not one, an entry without a non-blank `context`) is unreadable, and one unreadable rule
 * makes the whole answer `null` ("the forge does not say"): a partial list could hide a check that
 * is in fact required, or name one that is not. Only required checks count, whoever may bypass them:
 * the owner on the bypass list may merge over red, and number 8 counts that trip (plan 3.4).
 */
export function requiredChecksOf(rules: BranchRuleLike[]): string[] | null {
  const names = new Set<string>();
  for (const r of rules) {
    if (r.type !== 'required_status_checks') continue;
    const list = r.parameters?.required_status_checks;
    if (!Array.isArray(list)) return null;
    for (const c of list as unknown[]) {
      const context = typeof c === 'object' && c !== null ? (c as { context?: unknown }).context : undefined;
      if (typeof context !== 'string' || context.trim().length === 0) return null;
      names.add(context);
    }
  }
  return [...names].sort();
}

/**
 * Rules from `GET /repos/{o}/{r}/rules/branches/{branch}` (every active ruleset, org ones too),
 * plus each pull-request ruleset's `current_user_can_bypass` as the App sees it. Several
 * pull-request rules: the strongest count wins. `approvals` is the fewest approvals GitHub asks
 * for: `require_last_push_approval` makes it at least 1 (issue #35). The Copilot-only
 * `require_extra_approval_for_unattributed_changes` is not read: it adds one approval only to a
 * pull request Copilot opens, never to the factory's, and does nothing when the count is 0. Any bypass, or an unknown answer, is reported
 * (`true` / `null`): the CI credential check refuses both. `requiredChecks`: `requiredChecksOf`.
 * `blocksForcePush` / `blocksDeletion` (decision 75): a `non_fast_forward` / `deletion` rule applies.
 */
export function mapBranchRules(rules: BranchRuleLike[], bypass: Map<number, BypassView>): BranchRules {
  const pr = rules.filter((r) => r.type === 'pull_request');
  let approvals = 0;
  let codeOwnerReview = false;
  let appCanBypass: boolean | null = false;
  for (const r of pr) {
    const p = r.parameters ?? {};
    const n = p.required_approving_review_count;
    if (typeof n === 'number' && Number.isInteger(n)) approvals = Math.max(approvals, n);
    // Issue #35: "the most recent reviewable push must be approved by someone other than the person
    // who pushed it" asks for an approval whatever the count says (0 included), so it is one.
    if (p.require_last_push_approval === true) approvals = Math.max(approvals, 1);
    if (p.require_code_owner_review === true) codeOwnerReview = true;
    const view = r.ruleset_id === undefined ? undefined : bypass.get(r.ruleset_id);
    if (view === 'never') continue;
    if (view === undefined) {
      if (appCanBypass === false) appCanBypass = null;
    } else {
      appCanBypass = true;
    }
  }
  return {
    requiresPR: pr.length > 0,
    approvals,
    codeOwnerReview,
    appCanBypass,
    requiredChecks: requiredChecksOf(rules),
    // Decision 75: presence only. A ruleset the App could bypass already fails §11 on its own.
    blocksForcePush: rules.some((r) => r.type === 'non_fast_forward'),
    blocksDeletion: rules.some((r) => r.type === 'deletion'),
  };
}

/** `GET /repos/{o}/{r}/branches/{branch}/protection`, the two fields read. */
export interface ClassicProtectionLike {
  allow_force_pushes?: { enabled?: unknown } | null;
  allow_deletions?: { enabled?: unknown } | null;
}

/**
 * Decision 75: what classic branch protection says about force-push and deletion. `none`: the branch
 * has no classic protection (blocks nothing). `unreadable`: protected, but the settings could not be
 * read (the App holds no Administration permission): null, "the forge does not say" (fail closed).
 * A setting GitHub does not spell out as a boolean is null too.
 */
export function classicBlocks(p: ClassicProtectionLike | 'none' | 'unreadable'): {
  forcePush: boolean | null;
  deletion: boolean | null;
} {
  if (p === 'none') return { forcePush: false, deletion: false };
  if (p === 'unreadable') return { forcePush: null, deletion: null };
  const blocks = (x: { enabled?: unknown } | null | undefined): boolean | null =>
    typeof x?.enabled === 'boolean' ? !x.enabled : null;
  return { forcePush: blocks(p.allow_force_pushes), deletion: blocks(p.allow_deletions) };
}

/** A block either source reports holds; otherwise classic protection's answer (false or null) stands. */
export function withClassicBlocks(
  rules: BranchRules,
  classic: { forcePush: boolean | null; deletion: boolean | null },
): BranchRules {
  return {
    ...rules,
    blocksForcePush: rules.blocksForcePush === true ? true : classic.forcePush,
    blocksDeletion: rules.blocksDeletion === true ? true : classic.deletion,
  };
}
