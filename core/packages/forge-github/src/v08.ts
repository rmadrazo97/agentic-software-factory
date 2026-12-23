// Pure mapping for v0.8's five reads (plan-v0.8 §5): GitHub's REST answers, read as untrusted input.
// Every field the seam carries is type-checked; an answer off its shape is `unavailable` (fail
// closed: never a partial roster, never a silently dropped event). Free text (names, titles,
// bodies, summaries) is carried as the seam's raw fields only: the service never copies it (inv-81).
import type {
  Collaborator,
  ForgeAdvisory,
  ForgeCheckEvent,
  ForgePullEvent,
  ForgeReviewEvent,
  ForgeTeam,
  OrgRoster,
  Repo,
  RepoAccess,
  RepoPermission,
} from '@asf/seams';
import { ForgeError, PULL_FILES_MAX, REPO_PERMISSIONS } from '@asf/seams';
import { isPersonLogin, isSha } from './names.js';

/** GitHub lists at most this many files of a pull request (`@asf/seams`); a list this long may be cut. */
export { PULL_FILES_MAX };
/** Commits of the default branch whose check runs `events` reads (the head first). */
export const EVENT_COMMITS = 10;
/** Pages of recently updated pull requests `events` reads (100 each). */
export const EVENT_PULL_PAGES = 3;
/** GitHub ignores a `CODEOWNERS` file larger than this (so it names nobody). */
export const CODEOWNERS_MAX_BYTES = 3 * 1024 * 1024;
/** Where GitHub looks for `CODEOWNERS`, in its order. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ADVISORY_STATES = ['open', 'dismissed', 'fixed', 'auto_dismissed'] as const;

export function malformed(what: string): ForgeError {
  return new ForgeError('unavailable', `GitHub: ${what} answer is malformed`);
}

/** One page of check runs. A body without the list throws: "no checks" would hide a failed one. */
export function checkRunsOf<T>(data: unknown): T[] {
  const runs = (data as { check_runs?: unknown } | null)?.check_runs;
  if (!Array.isArray(runs)) throw malformed('check runs');
  return runs;
}

/**
 * Decision 60: GitHub's `permission` field (`admin`, `write`, `read`, `none`; `maintain` and
 * `triage` are folded into `write` and `read` there). Anything else is malformed (fail closed).
 */
export function permissionOf(v: unknown): RepoPermission {
  if (typeof v === 'string' && (REPO_PERMISSIONS as readonly string[]).includes(v)) return v as RepoPermission;
  throw malformed('permission');
}

/**
 * GitHub sign-in, plan item 5 (spike §1): the base role from the permission answer's
 * `user.permissions` booleans, strongest first (`admin`, `maintain`, `push` is write, `triage`,
 * `pull` is read). Never from `role_name` (a custom role's own name) or `permission` (it folds
 * maintain and triage away). Booleans missing or off their shape: no role (`null`, fail closed),
 * never a throw: the `permission` field beside it is read as before.
 */
export function roleOfBooleans(v: unknown): RepoAccess['roleName'] {
  const p = obj(v);
  if (!p) return null;
  for (const [flag, role] of [
    ['admin', 'admin'],
    ['maintain', 'maintain'],
    ['push', 'write'],
    ['triage', 'triage'],
    ['pull', 'read'],
  ] as const) {
    if (p[flag] === true) return role;
  }
  return null;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** An ISO 8601 UTC time as GitHub writes it; null for anything else. */
export function isoTime(v: unknown): Date | null {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** A team slug the adapter may ask for; anything else is never sent (it reads as absent). */
export function isTeamSlug(s: unknown): s is string {
  return typeof s === 'string' && SLUG_RE.test(s);
}

/** Member IDs of a member listing. Any row without a numeric ID fails the whole read. */
export function memberIds(rows: readonly unknown[], what: string): number[] {
  const out = new Set<number>();
  for (const row of rows) {
    const id = posInt(obj(row)?.id);
    if (id === null) throw malformed(what);
    out.add(id);
  }
  return [...out].sort((a, b) => a - b);
}

export function roster(org: string, members: readonly number[], teams: readonly ForgeTeam[]): OrgRoster {
  return { org, members: [...members], teams: teams.map((t) => ({ slug: t.slug, memberIds: [...t.memberIds] })) };
}

/**
 * Spec SA §4.2: one page of `GET /repos/{o}/{r}/collaborators` as the people it names. The role is
 * the base role from the `permissions` booleans (`roleOfBooleans`: a custom role counts as its base
 * role), never `role_name` or the folded legacy field. Only the ID, login and role are kept. A row
 * whose `type` is not `User` is no person and is left out; any other row off its shape, or a
 * person whose booleans name no role, fails the whole read (never a partial list).
 */
export function collaboratorsOf(data: unknown): Collaborator[] {
  if (!Array.isArray(data)) throw malformed('collaborators');
  const out: Collaborator[] = [];
  for (const row of data) {
    const r = obj(row);
    if (!r || typeof r.type !== 'string') throw malformed('collaborators');
    if (r.type !== 'User') continue;
    const id = posInt(r.id);
    const roleName = roleOfBooleans(r.permissions);
    if (id === null || !isPersonLogin(r.login) || roleName === null) throw malformed('collaborators');
    out.push({ id, login: r.login, roleName });
  }
  return out;
}

/**
 * A person's row (review, review comment, issue comment): the user's ID and time, or null when the
 * author is no person (a bot, an App, a deleted account). A person's row without a readable time
 * fails the read.
 */
function personAt(row: unknown, timeKey: string, what: string): { userId: number; at: Date } | null {
  const r = obj(row);
  if (!r) throw malformed(what);
  if (obj(r.performed_via_github_app)) return null;
  const u = obj(r.user);
  if (u?.type !== 'User') return null;
  const userId = posInt(u.id);
  const at = isoTime(r[timeKey]);
  if (userId === null || at === null) throw malformed(what);
  return { userId, at };
}

/**
 * Review events by persons (heartbeat 7): submitted reviews (pending ones are drafts), review
 * comments and conversation comments. User ID, kind and time only; oldest first.
 */
export function reviewEventsOf(i: {
  reviews: readonly unknown[];
  reviewComments: readonly unknown[];
  issueComments: readonly unknown[];
}): ForgeReviewEvent[] {
  const out: ForgeReviewEvent[] = [];
  for (const row of i.reviews) {
    if (obj(row)?.state === 'PENDING') continue;
    const p = personAt(row, 'submitted_at', 'reviews');
    if (p) out.push({ userId: p.userId, kind: 'review', at: p.at });
  }
  for (const row of i.reviewComments) {
    const p = personAt(row, 'created_at', 'review comments');
    if (p) out.push({ userId: p.userId, kind: 'comment', at: p.at });
  }
  for (const row of i.issueComments) {
    const p = personAt(row, 'created_at', 'comments');
    if (p) out.push({ userId: p.userId, kind: 'comment', at: p.at });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** A completed check run on `branch` at or after `since`; null for any other run. */
export function checkEventOf(repo: Repo, branch: string, row: unknown, since: Date): ForgeCheckEvent | null {
  const r = obj(row);
  if (!r) throw malformed('check runs');
  if (r.status !== 'completed') return null;
  const checkRunId = posInt(r.id);
  const completedAt = isoTime(r.completed_at);
  const headSha = r.head_sha;
  if (checkRunId === null || completedAt === null || typeof headSha !== 'string' || !isSha(headSha)) {
    throw malformed('check runs');
  }
  // A completed run always has a conclusion; without one it cannot be red.
  if (typeof r.conclusion !== 'string') return null;
  if (completedAt.getTime() < since.getTime()) return null;
  return {
    type: 'check',
    repo: { owner: repo.owner, name: repo.name },
    branch,
    headSha,
    checkRunId,
    name: text(r.name),
    conclusion: r.conclusion,
    completedAt,
  };
}

/** A pull request from a listing, with its changed paths; its `updated_at` is returned beside it. */
export function pullEventOf(
  repo: Repo,
  row: unknown,
  files: readonly unknown[],
): { event: ForgePullEvent; updatedAt: Date } {
  const r = obj(row);
  if (!r) throw malformed('pull requests');
  const number = posInt(r.number);
  const updatedAt = isoTime(r.updated_at);
  const head = obj(r.head);
  const base = obj(r.base);
  const headSha = head?.sha;
  if (number === null || updatedAt === null || typeof headSha !== 'string' || !isSha(headSha)) {
    throw malformed('pull requests');
  }
  if (typeof head?.ref !== 'string' || typeof base?.ref !== 'string') throw malformed('pull requests');
  let state: ForgePullEvent['state'];
  if (typeof r.merged_at === 'string') state = 'merged';
  else if (r.state === 'open' || r.state === 'closed') state = r.state;
  else throw malformed('pull requests');
  const u = obj(r.user);
  const changedPaths: string[] = [];
  for (const f of files) {
    const name = obj(f)?.filename;
    if (typeof name !== 'string' || name.length === 0) throw malformed('pull request files');
    changedPaths.push(name);
  }
  return {
    updatedAt,
    event: {
      type: 'pull',
      repo: { owner: repo.owner, name: repo.name },
      number,
      authorId: posInt(u?.id),
      headSha,
      baseBranch: base.ref,
      headBranch: head.ref,
      title: text(r.title),
      body: text(r.body),
      changedPaths,
      changedPathsTruncated: changedPaths.length >= PULL_FILES_MAX,
      state,
    },
  };
}

/** One Dependabot alert (GitHub's REST shape). */
export function advisoryOf(repo: Repo, row: unknown): ForgeAdvisory {
  const r = obj(row);
  if (!r) throw malformed('alerts');
  const alertNumber = posInt(r.number);
  const adv = obj(r.security_advisory);
  const vuln = obj(r.security_vulnerability);
  const pkg = obj(obj(r.dependency)?.package) ?? obj(vuln?.package);
  const state = r.state;
  if (
    alertNumber === null ||
    !adv ||
    typeof adv.ghsa_id !== 'string' ||
    typeof state !== 'string' ||
    !(ADVISORY_STATES as readonly string[]).includes(state)
  ) {
    throw malformed('alerts');
  }
  const severity = typeof adv.severity === 'string' ? adv.severity : text(vuln?.severity);
  return {
    repo: { owner: repo.owner, name: repo.name },
    alertNumber,
    ghsaId: adv.ghsa_id,
    cveId: typeof adv.cve_id === 'string' ? adv.cve_id : null,
    severity,
    ecosystem: text(pkg?.ecosystem),
    packageName: text(pkg?.name),
    summary: text(adv.summary),
    description: text(adv.description),
    state: state as ForgeAdvisory['state'],
  };
}
