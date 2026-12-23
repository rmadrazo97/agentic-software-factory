// FakeForge (plan §4): temp bare git repos plus scriptable in-memory pull requests, checks,
// reviews and rules. The executable specification of the forge seam; it passes `forgeContract`.
// It also enforces what GitHub would: ruleset 1 on the default branch at merge (approvals on the
// head by someone other than the author, a code-owner approval), and ruleset 2 at the probe.
// v0.3 (plan-v0.3 §5): any number of repos (a second app repo, a pack repo), tags (the mirror
// holds them), `tamperPack`, and user tokens that expire (`expireUser`, or an `expiresAt`).
// v0.5 (plan-v0.5 §5): `BranchRules.requiredChecks` (default `[]`: the fake's ruleset names no
// check; script it with `setBranchRules`), and the `mergeGuard` (on by default): `merge` throws
// `MergeGuardTripped` on a head the owner has not approved, whatever the rules say (inv-43).
// v0.8 (plan-v0.8 §5): the five reads, scripted per repo (`setTeams`, `setReviewEvents`, `setEvents`,
// `setAdvisories`; `codeowners` reads the file from the repo at `ref`), and `failReads` to make any of
// them throw `ForgeError('unavailable')` (the fail-closed cases: forge down → non-member, no owner).
// Item 3b: `failureAnnotations` (`setAnnotations`, on checks set with `setCheck`), and `Pr.mergeSha`.
// Decision 60: `permission` (`setPermission`; unscripted, the repo's account owner is admin).
// Spec SA §4.2: `collaborators` (`setCollaborator`, which scripts `permission` to agree; unscripted,
// the repo's account owner alone, as admin), cut at `COLLABORATORS_LIMIT`.
// Console reviews (RV-3): review-client tokens kept apart from sign-in tokens (`addReviewUser`),
// `verifyReviewSession`, and `submitReview` (a person's review, listed by `reviews`; scripted
// refusals with `refuseReviews`).
// Remote MCP door (spec 5.2): a user token belongs to one client (`addUser`'s `client`, default
// `identity`); `verifyUserSession` accepts it only when that client is asked for by name.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuthorOf, GitHubRole, ItemComment } from '@asf/api';
import { isFactoryBranch, LOCKFILE_MAX_DEPTH, LOCKFILE_TABLE, type LockfileName } from '@asf/api';
import type { LockfileRef } from '../advisory.js';
import { ForgeError } from '../errors.js';
import { commitFiles, git, revParse } from '../git.js';
import { type ProtectedTree, readTreeAt } from '../protected-tree.js';
import { COLLABORATORS_LIMIT, FAILURE_ANNOTATION_LIMITS } from '../rules.js';
import type {
  BranchRules,
  ClosedPr,
  Collaborator,
  Collaborators,
  FailureAnnotation,
  Forge,
  ForgeAdvisory,
  ForgeCheckStatus,
  ForgeEvent,
  ForgeReviewEvent,
  ForgeTeam,
  OrgRoster,
  Pr,
  Repo,
  RepoAccess,
  RepoPermission,
  Review,
  ReviewState,
  ReviewSubmission,
  UserSessionClient,
} from '../types.js';

interface PrState {
  number: number;
  headRef: string;
  title: string;
  body: string;
  authorId: number;
  draft: boolean;
  state: 'open' | 'closed' | 'merged';
  /** Frozen at merge or close. */
  frozen?: Pr;
  mergeable?: boolean | null;
  /** Context auto-merge: a scripted base branch (`setPrBase`); absent: the default branch. */
  baseRef?: string;
  /** Context auto-merge: a scripted head repository (`setPrHeadRepo`, a fork); absent: this repo. */
  headRepo?: string;
}

interface RepoState {
  repo: Repo;
  origin: string;
  mirror: string;
  defaultBranch: string;
  prs: Map<number, PrState>;
  reviews: Map<number, Review[]>;
  comments: Map<number, string[]>;
  /** Comments by other authors (`addForeignComment`): never in `comments` or `ownComments`. */
  foreignComments: Map<number, string[]>;
  checks: Map<string, Map<string, ForgeCheckStatus>>;
  statusDescriptions: Map<string, Map<string, string>>;
  /** Item 3b: by commit, in the order scripted (`setAnnotations`). */
  annotations: Map<string, FakeAnnotation[]>;
  branchAuthors: Map<string, number | null>;
  rules: Map<string, BranchRules>;
  installation: { permissions: Record<string, string>; ownerId: number; private: boolean };
  refCreate: 'refused' | 'created';
}

/** Item 3b: one annotation on a check run, of any level; `failureAnnotations` gives the failures only. */
export interface FakeAnnotation extends FailureAnnotation {
  level: 'notice' | 'warning' | 'failure';
}

/** One `setStatus` call, as recorded by `FakeForge.statusWrites` (v0.2: "not rewritten when unchanged"). */
export interface FakeStatusWrite {
  repo: Repo;
  sha: string;
  context: string;
  state: 'pending' | 'success' | 'failure';
  description: string;
}

/**
 * v0.5 §5 (inv-43): `FakeForge.merge` was called on a head with no owner approval. Not a
 * `ForgeError`, so no caller can read it as an ordinary "not mergeable" and carry on: a test that
 * meets it has found a merge without the owner, the one thing report-only must never do.
 */
export class MergeGuardTripped extends Error {
  override readonly name = 'MergeGuardTripped';
  constructor(
    readonly repo: Repo,
    readonly prNumber: number,
  ) {
    super('merge guard: no owner approval on the head');
  }
}

export interface FakeForgeOptions {
  owner?: { login: string; id: number };
  /** The App's bot user ID: the author of every PR and branch the service pushes. */
  appId?: number;
  /** v0.3: the clock user-token expiry is checked against (default: the system clock). */
  now?: () => Date;
  /**
   * v0.5 §5: refuse (`MergeGuardTripped`) every `merge` of a head whose latest review by the owner
   * is not `approved` on that head, whatever the branch rules (under `OPEN_RULES` the ruleset check
   * passes anything). Default true; e2e keeps it on everywhere. Turn it off only to test the
   * ruleset check itself.
   */
  mergeGuard?: boolean;
  /**
   * Remote MCP door (spec 5.2): whether a remote door client is configured (GitHubForge's
   * `remoteDoorClientId`). Default true. False models the door off: every `remote-door` check is
   * refused without a call, whatever tokens were added.
   */
  remoteDoor?: boolean;
}

export const FAKE_DEFAULT_RULES: BranchRules = {
  requiresPR: true,
  approvals: 1,
  codeOwnerReview: true,
  appCanBypass: false,
  requiredChecks: [],
  // Ruleset 1 (`github/rulesets/1-default-branch.json`) blocks both (decision 75 reads them).
  blocksForcePush: true,
  blocksDeletion: true,
};
const OPEN_RULES: BranchRules = {
  requiresPR: false,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: [],
};

/**
 * #4: a tag (or branch) name GitHubForge accepts: forge-github's `isValidBranchName`, restated
 * because seams imports no adapter. The forge contract pins both to the same bad names.
 */
function isValidRefName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.startsWith('-')) return false;
  if (name.includes('@{') || name.includes('..') || name === '@' || name.endsWith('.')) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  for (const seg of name.split('/')) {
    if (seg === '' || seg === '.' || seg === '..' || seg.startsWith('.') || seg.endsWith('.lock')) return false;
  }
  return true;
}

export class FakeForge implements Forge {
  readonly owner: { login: string; id: number };
  readonly appId: number;
  private root: string | null = null;
  private readonly repos = new Map<string, RepoState>();
  private readonly users = new Map<
    string,
    { login: string; id: number; expiresAt: Date | null; client: UserSessionClient }
  >();
  private readonly now: () => Date;
  /** Repos whose mirror is rebuilt from scratch on the next `mirror` (after `tamperPack`). */
  private readonly staleMirrors = new Set<string>();
  private nextNumber = 1;
  private nextReviewId = 1;
  /** Every user token checked (counts only matter; never store real tokens here). */
  verifyCalls = 0;
  /** Every `setStatus` call, in order (statuses written by the service under test). */
  readonly statusWrites: FakeStatusWrite[] = [];
  /** v0.5: whether `merge` checks the owner's approval on the head (`FakeForgeOptions.mergeGuard`). */
  mergeGuard: boolean;
  /** Remote MCP door: whether a remote door client is configured (`FakeForgeOptions.remoteDoor`). */
  readonly remoteDoor: boolean;
  /** v0.5: every merge the guard refused (a test asserts this stays empty). */
  readonly mergeGuardTrips: { repo: Repo; prNumber: number }[] = [];
  /** v0.5: every merge that went through, in order (inv-43: one call site, owner-approved heads only). */
  readonly merges: { repo: Repo; prNumber: number; headSha: string }[] = [];
  /** v0.5: the merges the owner made by hand (`mergeByOwner`), also in `merges`. */
  readonly ownerMerges: { repo: Repo; prNumber: number; headSha: string }[] = [];

  constructor(opts: FakeForgeOptions = {}) {
    this.owner = opts.owner ?? { login: 'owner', id: 1001 };
    this.appId = opts.appId ?? 900001;
    this.now = opts.now ?? (() => new Date());
    this.mergeGuard = opts.mergeGuard ?? true;
    this.remoteDoor = opts.remoteDoor ?? true;
  }

  // ---- scripting (tests and e2e) ----

  /** Creates a repo whose default branch `main` holds `files`, authored by the owner. */
  async addRepo(
    repo: Repo,
    files: Record<string, string | Buffer>,
    opts: { private?: boolean } = {},
  ): Promise<{ sha: string }> {
    if (!this.root) this.root = await mkdtemp(join(tmpdir(), 'asf-fake-forge-'));
    const base = join(this.root, repo.owner, repo.name);
    await mkdir(base, { recursive: true });
    const origin = join(base, 'origin.git');
    await git(['init', '-q', '--bare', '-b', 'main', origin]);
    const sha = await commitFiles(origin, { parent: null, files, message: 'initial' });
    await git(['update-ref', 'refs/heads/main', sha], { gitDir: origin });
    this.repos.set(key(repo), {
      repo,
      origin,
      mirror: join(base, 'mirror.git'),
      defaultBranch: 'main',
      prs: new Map(),
      reviews: new Map(),
      comments: new Map(),
      foreignComments: new Map(),
      checks: new Map(),
      statusDescriptions: new Map(),
      annotations: new Map(),
      branchAuthors: new Map([['main', this.owner.id]]),
      rules: new Map([['main', { ...FAKE_DEFAULT_RULES }]]),
      installation: {
        permissions: { contents: 'write', pull_requests: 'write', statuses: 'write', checks: 'read', metadata: 'read' },
        ownerId: this.owner.id,
        private: opts.private ?? true,
      },
      refCreate: 'refused',
    });
    return { sha };
  }

  /**
   * A user token `verifyUserSession` accepts. v0.3: with `expiresAt`, only before then (the fake
   * IdP's tokens carry one). Remote MCP door: `client` is the client the token comes from (default
   * `identity`); it is accepted only when `verifyUserSession` asks for that client.
   */
  addUser(
    token: string,
    user: { login: string; id: number },
    opts: { expiresAt?: Date; client?: UserSessionClient } = {},
  ): void {
    if (this.reviewUsers.has(token)) throw new Error('a review token cannot also be a sign-in token');
    this.users.set(token, {
      login: user.login,
      id: user.id,
      expiresAt: opts.expiresAt ?? null,
      client: opts.client ?? 'identity',
    });
  }

  /** v0.3: the token stops being accepted now, as an expired GitHub user token. */
  expireUser(token: string): void {
    const u = this.users.get(token);
    if (u) u.expiresAt = new Date(0);
  }

  /** v0.3: a lightweight tag `refs/tags/<tag>` at `sha` (default: the default branch head). */
  async addTag(repo: Repo, tag: string, sha?: string): Promise<string> {
    const s = this.state(repo);
    const at = sha ?? (await this.defaultBranch(repo)).sha;
    await git(['update-ref', `refs/tags/${tag}`, at], { gitDir: s.origin });
    return at;
  }

  /**
   * v0.3: a pack repo (§3.5): `files` on `main`, tagged `tag` (e.g. `v0.3.0`). Install the App on
   * it as on any repo (the default installation). Returns the tagged commit.
   */
  async addPackRepo(repo: Repo, files: Record<string, string | Buffer>, tag: string): Promise<{ commit: string }> {
    const { sha } = await this.addRepo(repo, files, { private: true });
    await this.addTag(repo, tag, sha);
    return { commit: sha };
  }

  /**
   * v0.3 (scenario (ah), install `--frozen`): the pack changes under its tag. A commit with one
   * byte changed in the first file (by path) replaces the tagged commit (same parent); the tag
   * and `main` are force-moved to it; the old commit is dropped from the repo, and the next
   * `mirror` holds exactly what the forge now serves. So a lock naming `previous` can no longer
   * be fetched, and the tag's new commit hashes differently from the old lock's content hash.
   */
  async tamperPack(repo: Repo, tag: string): Promise<{ previous: string; commit: string }> {
    const s = this.state(repo);
    const previous = await revParse(s.origin, `refs/tags/${tag}`);
    if (!previous) throw new ForgeError('not-found', 'no such tag');
    const parents = (await git(['rev-parse', `${previous}^@`], { gitDir: s.origin })).stdout
      .split('\n')
      .filter(Boolean);
    const first = (await git(['ls-tree', '-r', '--name-only', '-z', previous], { gitDir: s.origin })).stdout
      .split('\0')
      .filter(Boolean)
      .sort()[0];
    if (!first) throw new Error('the pack is empty');
    const blob = (await git(['cat-file', 'blob', `${previous}:${first}`], { gitDir: s.origin })).stdoutBuffer;
    const changed = Buffer.from(blob);
    if (changed.length === 0) changed.set([0x0a]);
    else changed[0] = (changed[0] as number) ^ 0x01;
    const commit = await commitFiles(s.origin, {
      parent: previous,
      files: { [first]: changed },
      message: 'tampered',
    });
    // Same parent as the tagged commit, so the old commit is no ancestor of the new one.
    const tree = (await git(['rev-parse', `${commit}^{tree}`], { gitDir: s.origin })).stdout.trim();
    const rewritten = (
      await git(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', 'tampered'], { gitDir: s.origin })
    ).stdout.trim();
    await git(['update-ref', `refs/tags/${tag}`, rewritten], { gitDir: s.origin });
    await git(['update-ref', `refs/heads/${s.defaultBranch}`, rewritten], { gitDir: s.origin });
    await git(['reflog', 'expire', '--expire=now', '--all'], { gitDir: s.origin });
    await git(['gc', '-q', '--prune=now'], { gitDir: s.origin });
    this.staleMirrors.add(key(repo));
    return { previous, commit: rewritten };
  }

  /** Commits `files`/`deletes` on `branch` (created from `from`, default the default branch) as `authorId`, like a person's push. */
  async pushAs(
    repo: Repo,
    branch: string,
    i: { authorId: number; files?: Record<string, string>; deletes?: string[]; from?: string; message?: string },
  ): Promise<string> {
    const s = this.state(repo);
    const current = await revParse(s.origin, `refs/heads/${branch}`);
    const parent = current ?? (await revParse(s.origin, i.from ?? `refs/heads/${s.defaultBranch}`));
    const sha = await commitFiles(s.origin, {
      parent,
      files: i.files,
      deletes: i.deletes,
      message: i.message ?? `push to ${branch}`,
    });
    await git(['update-ref', `refs/heads/${branch}`, sha], { gitDir: s.origin });
    s.branchAuthors.set(branch, i.authorId);
    return sha;
  }

  /** Opens a PR as a person (session PRs). */
  async openPrAs(
    repo: Repo,
    i: { branch: string; title: string; authorId: number; draft?: boolean; body?: string },
  ): Promise<Pr> {
    const s = this.state(repo);
    if (!(await revParse(s.origin, `refs/heads/${i.branch}`))) throw new ForgeError('not-found', 'no such branch');
    const n = this.nextNumber++;
    s.prs.set(n, {
      number: n,
      headRef: i.branch,
      title: i.title,
      body: i.body ?? '',
      authorId: i.authorId,
      draft: i.draft ?? false,
      state: 'open',
    });
    return this.getPR(repo, n);
  }

  /**
   * v0.2: marks an open PR draft or ready for review, as the author would on GitHub. A draft leaves
   * the session lane's count; `listOpenPRs` and `getPR` report the new `draft` at once.
   */
  setDraft(repo: Repo, n: number, draft: boolean): void {
    const p = this.pr(repo, n);
    if (p.state !== 'open') throw new ForgeError('not-found', 'pull request is not open');
    p.draft = draft;
  }

  /**
   * plan-ofs WP7a: the seam's `closePR` (the expected `factory/**` head, opened by the App; closed or
   * merged: left as it is).
   */
  async closePR(repo: Repo, n: number, expectHeadRef: string): Promise<void> {
    const p = this.pr(repo, n);
    if (p.state !== 'open') return;
    const cur = await this.getPR(repo, n);
    if (!cur.headRef.startsWith('factory/') || cur.headRef !== expectHeadRef || cur.authorId !== this.appId) {
      throw new ForgeError('refused-branch', 'the App closes only its own pull requests from factory/**');
    }
    await this.closePr(repo, n);
  }

  async closePr(repo: Repo, n: number): Promise<void> {
    const p = this.pr(repo, n);
    p.frozen = await this.getPR(repo, n);
    p.state = 'closed';
    p.frozen = { ...p.frozen, state: 'closed' };
  }

  addReview(
    repo: Repo,
    n: number,
    r: {
      authorId: number;
      state: ReviewState;
      commitSha?: string;
      body?: string;
      authorLogin?: string;
      submittedAt?: Date;
      url?: string;
    },
  ): Review {
    const s = this.state(repo);
    const p = this.pr(repo, n);
    const review: Review = {
      id: this.nextReviewId++,
      authorId: r.authorId,
      state: r.state,
      commitSha: r.commitSha ?? p.frozen?.headSha ?? '',
      body: r.body ?? '',
    };
    if (!review.commitSha) throw new Error('commitSha required');
    if (r.authorLogin !== undefined) review.authorLogin = r.authorLogin;
    if (r.submittedAt !== undefined) review.submittedAt = new Date(r.submittedAt);
    if (r.url !== undefined) review.url = r.url;
    s.reviews.set(n, [...(s.reviews.get(n) ?? []), review]);
    return review;
  }

  /** Dismisses review `id` in place, as GitHub does: its ID, author, commit and body stay. */
  dismissReview(repo: Repo, n: number, id: number): void {
    const review = this.state(repo)
      .reviews.get(n)
      ?.find((r) => r.id === id);
    if (review?.state !== 'approved' && review?.state !== 'changes_requested') {
      throw new Error('no approve or request-changes review to dismiss');
    }
    review.state = 'dismissed';
  }

  /** Sets a check run (CI) on a commit. */
  setCheck(repo: Repo, sha: string, name: string, status: ForgeCheckStatus): void {
    const s = this.state(repo);
    const m = s.checks.get(sha) ?? new Map<string, ForgeCheckStatus>();
    m.set(name, status);
    s.checks.set(sha, m);
  }

  /** Item 3b: every annotation on `sha`, as CI tools wrote them (replaces the earlier ones). */
  setAnnotations(repo: Repo, sha: string, annotations: FakeAnnotation[]): void {
    this.state(repo).annotations.set(
      sha,
      annotations.map((a) => ({ ...a })),
    );
  }

  setBranchRules(repo: Repo, branch: string, rules: BranchRules): void {
    this.state(repo).rules.set(branch, rules);
  }

  setInstallation(repo: Repo, inst: Partial<RepoState['installation']>): void {
    const s = this.state(repo);
    s.installation = { ...s.installation, ...inst };
  }

  /** What `probeRefCreate` finds (default `refused`, as ruleset 2 does). */
  setRefCreate(repo: Repo, result: 'refused' | 'created'): void {
    this.state(repo).refCreate = result;
  }

  /** Overrides computed mergeability (null: GitHub still computing). */
  /** Context auto-merge: the pull request targets `ref` instead of the default branch (as GitHub reports it). */
  setPrBase(repo: Repo, n: number, ref: string): void {
    this.pr(repo, n).baseRef = ref;
  }

  /** Context auto-merge: the pull request's head lives in `fullName` (a fork), as GitHub reports it. */
  setPrHeadRepo(repo: Repo, n: number, fullName: string): void {
    this.pr(repo, n).headRepo = fullName;
  }

  setMergeable(repo: Repo, n: number, m: boolean | null | undefined): void {
    this.pr(repo, n).mergeable = m;
  }

  /** The App's own comments on PR `n` (every `comment` call), oldest first. */
  comments(repo: Repo, n: number): string[] {
    return [...(this.state(repo).comments.get(n) ?? [])];
  }

  /** A comment by someone else (a person pasting a stamp): `ownComments` never returns it. */
  addForeignComment(repo: Repo, n: number, body: string): void {
    this.pr(repo, n);
    const s = this.state(repo);
    s.foreignComments.set(n, [...(s.foreignComments.get(n) ?? []), body]);
  }

  /** Every comment on PR `n`, the App's and others', in no particular order (tests). */
  allComments(repo: Repo, n: number): string[] {
    const s = this.state(repo);
    return [...(s.comments.get(n) ?? []), ...(s.foreignComments.get(n) ?? [])];
  }

  statusDescription(repo: Repo, sha: string, context: string): string | undefined {
    return this.state(repo).statusDescriptions.get(sha)?.get(context);
  }

  /** The bare origin repo (to inspect what was pushed). */
  originDir(repo: Repo): string {
    return this.state(repo).origin;
  }

  async cleanup(): Promise<void> {
    if (this.root) await rm(this.root, { recursive: true, force: true });
    this.root = null;
    this.repos.clear();
  }

  // ---- Forge ----

  private async freshMirror(r: Repo): Promise<RepoState> {
    const s = this.state(r);
    if (this.staleMirrors.delete(key(r))) await rm(s.mirror, { recursive: true, force: true });
    if (!existsSync(s.mirror)) {
      await git(['init', '-q', '--bare', s.mirror]);
      await git(['config', 'core.hooksPath', '/dev/null'], { gitDir: s.mirror });
    }
    return s;
  }

  async mirror(r: Repo): Promise<{ gitDir: string }> {
    const s = await this.freshMirror(r);
    // Branch heads only, as GitHubForge fetches (#4): a commit only a tag reaches comes in through
    // `mirrorCommit`.
    await git(['fetch', '-q', '--prune', s.origin, '+refs/heads/*:refs/heads/*'], { gitDir: s.mirror });
    return { gitDir: s.mirror };
  }

  /** #4: whether the fake refuses a fetch by SHA, as a forge serving only advertised refs would. */
  private shaFetchRefused = false;

  /** #4 (tests): makes `mirrorCommit`'s fetch by SHA fail, so only its tag fallback can succeed. */
  refuseShaFetch(on = true): void {
    this.shaFetchRefused = on;
  }

  async mirrorCommit(r: Repo, commit: string, o: { tag?: string } = {}): Promise<{ gitDir: string }> {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new ForgeError('not-found', 'not a commit SHA');
    if (o.tag !== undefined && !isValidRefName(o.tag)) {
      throw new ForgeError('not-found', 'not a tag name');
    }
    const s = await this.freshMirror(r);
    if ((await revParse(s.mirror, commit)) === commit) return { gitDir: s.mirror };
    const bySha = this.shaFetchRefused
      ? 1
      : (await git(['fetch', '-q', '--no-tags', s.origin, commit], { gitDir: s.mirror, check: false })).code;
    if (bySha !== 0 && o.tag !== undefined) {
      await git(['fetch', '-q', '--no-tags', s.origin, `refs/tags/${o.tag}`], { gitDir: s.mirror, check: false });
    }
    if ((await revParse(s.mirror, commit)) !== commit) throw new ForgeError('not-found', 'commit not in the mirror');
    return { gitDir: s.mirror };
  }

  async defaultBranch(r: Repo): Promise<{ name: string; sha: string }> {
    const s = this.state(r);
    const sha = await revParse(s.origin, `refs/heads/${s.defaultBranch}`);
    if (!sha) throw new ForgeError('not-found', 'empty repository');
    return { name: s.defaultBranch, sha };
  }

  async readProtected(r: Repo, paths: string[]): Promise<{ commit: string; files: Map<string, Buffer | null> }> {
    const s = this.state(r);
    const { sha } = await this.defaultBranch(r);
    const files = new Map<string, Buffer | null>();
    for (const p of paths) {
      const res = await git(['cat-file', 'blob', `${sha}:${p}`], { gitDir: s.origin, check: false });
      files.set(p, res.code === 0 ? res.stdoutBuffer : null);
    }
    return { commit: sha, files };
  }

  /** plan-ofs WP6b: the files under `prefix` at the head, or at `at` (which must be in the repo). */
  async resolveTag(r: Repo, tag: string): Promise<string> {
    const s = this.state(r);
    if (!isValidRefName(tag)) throw new ForgeError('not-found', 'not a tag name');
    const sha = await git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], {
      gitDir: s.origin,
      check: false,
    });
    const commit = sha.stdout.trim();
    if (sha.code !== 0 || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
      throw new ForgeError('not-found', 'no such tag');
    }
    return commit;
  }

  async readProtectedTree(r: Repo, prefix: string, at?: string): Promise<ProtectedTree> {
    const s = this.state(r);
    let commit: string;
    if (at === undefined) commit = (await this.defaultBranch(r)).sha;
    else {
      if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(at) || (await revParse(s.origin, at)) !== at) {
        throw new ForgeError('not-found', 'commit not in the repository');
      }
      commit = at;
    }
    return { commit, entries: await readTreeAt(s.origin, commit, prefix) };
  }

  async push(r: Repo, gitDir: string, commit: string, branch: string, expectHead: string | null): Promise<void> {
    const s = this.state(r);
    if (!isFactoryBranch(branch)) throw new ForgeError('refused-branch', 'the App pushes only to factory/**');
    const current = await revParse(s.origin, `refs/heads/${branch}`);
    if (current !== expectHead) throw new ForgeError('head-moved', 'the branch head moved');
    if (current) {
      const ff = await git(['merge-base', '--is-ancestor', current, commit], { gitDir, check: false });
      if (ff.code !== 0) throw new ForgeError('not-fast-forward', 'not a fast-forward');
    }
    const res = await git(['push', '-q', s.origin, `${commit}:refs/heads/${branch}`], { gitDir, check: false });
    if (res.code !== 0) throw new ForgeError('not-fast-forward', 'push refused');
    s.branchAuthors.set(branch, this.appId);
  }

  async openOrUpdatePR(r: Repo, i: { branch: string; title: string; body: string }): Promise<Pr> {
    const s = this.state(r);
    if (!(await revParse(s.origin, `refs/heads/${i.branch}`))) throw new ForgeError('not-found', 'no such branch');
    const open = [...s.prs.values()].find((p) => p.headRef === i.branch && p.state === 'open');
    if (open) {
      open.title = i.title;
      open.body = i.body;
      return this.getPR(r, open.number);
    }
    const n = this.nextNumber++;
    s.prs.set(n, {
      number: n,
      headRef: i.branch,
      title: i.title,
      body: i.body,
      authorId: this.appId,
      draft: false,
      state: 'open',
    });
    return this.getPR(r, n);
  }

  /** The PR's title and body as last set (`Pr` carries the title only). */
  prText(r: Repo, n: number): { title: string; body: string } {
    const p = this.pr(r, n);
    return { title: p.title, body: p.body };
  }

  async getPR(r: Repo, n: number): Promise<Pr> {
    const s = this.state(r);
    const p = this.pr(r, n);
    if (p.frozen) return { ...p.frozen };
    const headSha = await revParse(s.origin, `refs/heads/${p.headRef}`);
    const main = await revParse(s.origin, `refs/heads/${s.defaultBranch}`);
    if (!headSha || !main) throw new ForgeError('not-found', 'branch gone');
    const baseSha = (await git(['merge-base', main, headSha], { gitDir: s.origin })).stdout.trim();
    const numstat = (await git(['diff', '--numstat', '-z', baseSha, headSha], { gitDir: s.origin })).stdout;
    const { files, additions, deletions } = parseNumstat(numstat);
    let mergeable: boolean | null;
    if (p.mergeable !== undefined) mergeable = p.mergeable;
    else
      mergeable =
        (await git(['merge-tree', '--write-tree', main, headSha], { gitDir: s.origin, check: false })).code === 0;
    return {
      number: n,
      title: p.title,
      headRef: p.headRef,
      headSha,
      baseSha,
      state: p.state,
      draft: p.draft,
      authorId: p.authorId,
      files,
      additions,
      deletions,
      mergeable,
      baseRef: p.baseRef ?? s.defaultBranch,
      headRepo: p.headRepo ?? `${s.repo.owner}/${s.repo.name}`,
    };
  }

  async listOpenPRs(r: Repo): Promise<Pr[]> {
    const s = this.state(r);
    const out: Pr[] = [];
    for (const p of s.prs.values()) if (p.state === 'open') out.push(await this.getPR(r, p.number));
    return out;
  }

  async listBranches(r: Repo): Promise<{ name: string; sha: string; authorId: number | null }[]> {
    const s = this.state(r);
    const raw = (
      await git(['for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/heads'], { gitDir: s.origin })
    ).stdout;
    return raw
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [name, sha] = l.split(' ') as [string, string];
        return { name, sha, authorId: s.branchAuthors.get(name) ?? null };
      });
  }

  async closedPRs(r: Repo, branch: string): Promise<ClosedPr[]> {
    const out: ClosedPr[] = [];
    for (const p of this.state(r).prs.values()) {
      if (p.headRef !== branch || p.state === 'open' || !p.frozen) continue;
      out.push({ number: p.number, headSha: p.frozen.headSha, merged: p.state === 'merged' });
    }
    return out.sort((a, b) => b.number - a.number);
  }

  async checks(r: Repo, sha: string): Promise<{ name: string; status: ForgeCheckStatus }[]> {
    const m = this.state(r).checks.get(sha);
    return m ? [...m.entries()].map(([name, status]) => ({ name, status })) : [];
  }

  async failureAnnotations(r: Repo, sha: string): Promise<FailureAnnotation[]> {
    this.down('failureAnnotations');
    const s = this.state(r);
    const checks = s.checks.get(sha);
    return (s.annotations.get(sha) ?? [])
      .filter((a) => a.level === 'failure' && checks?.get(a.check) === 'failure')
      .slice(0, FAILURE_ANNOTATION_LIMITS.max)
      .map(({ check, path, line, title, message }) => ({
        check,
        path,
        line,
        title,
        message: message.slice(0, FAILURE_ANNOTATION_LIMITS.message),
      }));
  }

  async setStatus(
    r: Repo,
    sha: string,
    context: string,
    state: 'pending' | 'success' | 'failure',
    description: string,
  ): Promise<void> {
    // Statuses come back from `checks` for that SHA, the latest per context (as GitHub's combined view).
    this.setCheck(r, sha, context, state);
    this.statusWrites.push({ repo: { ...r }, sha, context, state, description });
    const s = this.state(r);
    const d = s.statusDescriptions.get(sha) ?? new Map<string, string>();
    d.set(context, description);
    s.statusDescriptions.set(sha, d);
  }

  async reviews(r: Repo, n: number): Promise<Review[]> {
    this.pr(r, n);
    return [...(this.state(r).reviews.get(n) ?? [])].map((x) =>
      x.submittedAt === undefined ? { ...x } : { ...x, submittedAt: new Date(x.submittedAt) },
    );
  }

  async merge(r: Repo, n: number, expectHeadSha: string, title: string, message?: string): Promise<{ sha: string }> {
    return this.mergeIn(r, n, expectHeadSha, title, this.mergeGuard, message);
  }

  /**
   * v0.5 (scripting): a merge the owner makes by hand, on the forge (a person's own merge, not a
   * call of the service). The merge guard watches the service's `merge` calls only, so this skips
   * it; the ruleset check still applies. Recorded in `merges` and in `ownerMerges`.
   */
  async mergeByOwner(r: Repo, n: number, expectHeadSha: string, title: string): Promise<{ sha: string }> {
    const out = await this.mergeIn(r, n, expectHeadSha, title, false);
    this.ownerMerges.push({ repo: r, prNumber: n, headSha: expectHeadSha });
    return out;
  }

  private async mergeIn(
    r: Repo,
    n: number,
    expectHeadSha: string,
    title: string,
    guard: boolean,
    message?: string,
  ): Promise<{ sha: string }> {
    const s = this.state(r);
    const p = this.pr(r, n);
    if (p.state !== 'open') throw new ForgeError('not-mergeable', 'pull request is not open');
    const pr = await this.getPR(r, n);
    if (pr.headSha !== expectHeadSha) throw new ForgeError('head-mismatch', 'head moved');
    if (pr.mergeable !== true) throw new ForgeError('not-mergeable', 'not mergeable');
    if (guard && !this.ownerApprovedHead(s, n, pr.headSha)) {
      this.mergeGuardTrips.push({ repo: r, prNumber: n });
      throw new MergeGuardTripped(r, n);
    }
    const rules = s.rules.get(s.defaultBranch) ?? OPEN_RULES;
    if (rules.requiresPR) {
      // A dismissed review stays its author's latest: it neither approves nor blocks.
      const latest = new Map<number, Review>();
      for (const rv of s.reviews.get(n) ?? []) if (rv.state !== 'commented') latest.set(rv.authorId, rv);
      const approvers = [...latest.values()].filter(
        (rv) => rv.state === 'approved' && rv.commitSha === pr.headSha && rv.authorId !== pr.authorId,
      );
      const blocked = [...latest.values()].some((rv) => rv.state === 'changes_requested');
      if (blocked || approvers.length < rules.approvals) throw new ForgeError('not-mergeable', 'review required');
      if (rules.codeOwnerReview && !approvers.some((rv) => rv.authorId === s.installation.ownerId)) {
        throw new ForgeError('not-mergeable', 'code owner review required');
      }
    }
    const main = await revParse(s.origin, `refs/heads/${s.defaultBranch}`);
    const tree = (await git(['rev-parse', `${pr.headSha}^{tree}`], { gitDir: s.origin })).stdout.trim();
    const sha = (
      await git(
        ['commit-tree', tree, '-p', main as string, '-m', title, ...(message !== undefined ? ['-m', message] : [])],
        {
          gitDir: s.origin,
        },
      )
    ).stdout.trim();
    await git(['update-ref', `refs/heads/${s.defaultBranch}`, sha, main as string], { gitDir: s.origin });
    p.frozen = { ...pr, state: 'merged', mergeSha: sha };
    p.state = 'merged';
    this.merges.push({ repo: r, prNumber: n, headSha: pr.headSha });
    return { sha };
  }

  /** The owner's latest non-comment review of `n` is `approved` (not dismissed since), on `headSha`. */
  private ownerApprovedHead(s: RepoState, n: number, headSha: string): boolean {
    let latest: Review | undefined;
    for (const rv of s.reviews.get(n) ?? []) {
      if (rv.authorId === s.installation.ownerId && rv.state !== 'commented') latest = rv;
    }
    return latest?.state === 'approved' && latest.commitSha === headSha;
  }

  async comment(r: Repo, n: number, body: string): Promise<void> {
    this.pr(r, n);
    const s = this.state(r);
    s.comments.set(n, [...(s.comments.get(n) ?? []), body]);
  }

  /** Autonomy AU-4: the App's COMMENT reviews (`postReview`), in order; also listed by `reviews`. */
  readonly appReviews: { repo: Repo; n: number; commitSha: string; body: string }[] = [];

  async postReview(r: Repo, n: number, i: { commitSha: string; body: string }): Promise<void> {
    this.pr(r, n);
    const s = this.state(r);
    this.appReviews.push({ repo: r, n, commitSha: i.commitSha, body: i.body });
    const review: Review = {
      id: this.nextReviewId++,
      authorId: this.appId,
      state: 'commented',
      commitSha: i.commitSha,
      body: i.body,
    };
    s.reviews.set(n, [...(s.reviews.get(n) ?? []), review]);
  }

  async ownComments(r: Repo, n: number): Promise<string[]> {
    this.pr(r, n);
    return this.comments(r, n);
  }

  // ---- AU-2: the pull request conversation as `prComments` reads it ----
  private readonly prTalk = new Map<string, { id: number; author: AuthorOf; createdAt: Date; body: string }[]>();
  private nextTalkId = 9_000_001;
  /** AU-2: the next `prComments` calls throw `ForgeError('unavailable')`. */
  prCommentsFail = false;

  /**
   * AU-2: a comment on PR `n`'s conversation, at the fake's clock: by a person (`forgeId`), a bot,
   * or through an App (`app`: ours or another's; never a person). Returns its ID.
   */
  addPrComment(
    r: Repo,
    n: number,
    author: { kind: 'person'; forgeId: number } | { kind: 'bot' } | { kind: 'app' },
    body: string,
  ): number {
    this.pr(r, n);
    const id = this.nextTalkId++;
    const judged: AuthorOf =
      author.kind === 'person'
        ? { forgeId: author.forgeId, reason: 'user' }
        : { forgeId: null, reason: author.kind === 'bot' ? 'bot' : 'app' };
    const k = `${r.owner}/${r.name}#${n}`.toLowerCase();
    this.prTalk.set(k, [...(this.prTalk.get(k) ?? []), { id, author: judged, createdAt: this.now(), body }]);
    return id;
  }

  async prComments(r: Repo, n: number, since: Date): Promise<ItemComment[]> {
    if (this.prCommentsFail) throw new ForgeError('unavailable', 'forge unavailable');
    this.pr(r, n);
    const rows = this.prTalk.get(`${r.owner}/${r.name}#${n}`.toLowerCase()) ?? [];
    return rows
      .filter((c) => c.createdAt.getTime() >= since.getTime())
      .map((c) => ({ ...c, createdAt: new Date(c.createdAt), truncated: false }));
  }

  async verifyUserSession(
    userToken: string,
    o?: { client?: UserSessionClient },
  ): Promise<{ login: string; id: number }> {
    const client = o?.client ?? 'identity';
    // Refused without a call, as GitHubForge does: an unknown client, or the remote door when off.
    if (client !== 'identity' && client !== 'remote-door') {
      throw new ForgeError('bad-token', 'the user session was not accepted');
    }
    if (client === 'remote-door' && !this.remoteDoor) {
      throw new ForgeError('bad-token', 'the user session was not accepted');
    }
    this.verifyCalls += 1;
    const u = typeof userToken === 'string' && userToken ? this.users.get(userToken) : undefined;
    if (!u || u.client !== client) throw new ForgeError('bad-token', 'the user session was not accepted');
    if (u.expiresAt !== null && u.expiresAt.getTime() <= this.now().getTime()) {
      throw new ForgeError('bad-token', 'the user session was not accepted');
    }
    return { login: u.login, id: u.id };
  }

  // ---- console reviews (RV-3) ----

  /** Review-client tokens: kept apart from `users`, so neither kind passes as the other. */
  private readonly reviewUsers = new Map<string, { login: string; id: number }>();
  /** Every `verifyReviewSession` call (counts only; never store real tokens here). */
  reviewVerifyCalls = 0;
  /** Every `submitReview` call, accepted or not (counts only). */
  reviewSubmitCalls = 0;
  /** Every review `submitReview` accepted, in order. No token is kept. */
  readonly submittedReviews: {
    repo: Repo;
    n: number;
    id: number;
    authorId: number;
    event: ReviewSubmission['event'];
    commitSha: string;
    body: string;
  }[] = [];
  /** Repo key → the scripted refusal of every `submitReview` on that repo (`refuseReviews`). */
  private readonly reviewRefusals = new Map<string, 'review-rejected' | 'not-accessible' | 'unavailable'>();

  /** A review-client token `verifyReviewSession` and `submitReview` accept, for `user`. */
  addReviewUser(token: string, user: { login: string; id: number }): void {
    if (this.users.has(token)) throw new Error('a sign-in token cannot also be a review token');
    this.reviewUsers.set(token, { login: user.login, id: user.id });
  }

  /** The review token stops being accepted now, as one revoked at the forge. */
  revokeReviewUser(token: string): void {
    this.reviewUsers.delete(token);
  }

  /**
   * Scripts every next `submitReview` on `repo` to throw `code` (`review-rejected`: the forge said
   * no; `not-accessible`: the review App is not installed there; `unavailable`: an outage), or
   * clears it (null).
   */
  refuseReviews(repo: Repo, code: 'review-rejected' | 'not-accessible' | 'unavailable' | null): void {
    if (code === null) this.reviewRefusals.delete(key(repo));
    else this.reviewRefusals.set(key(repo), code);
  }

  async verifyReviewSession(reviewToken: string): Promise<{ login: string; id: number }> {
    this.reviewVerifyCalls += 1;
    const u = typeof reviewToken === 'string' && reviewToken ? this.reviewUsers.get(reviewToken) : undefined;
    if (!u) throw new ForgeError('bad-token', 'the review session was not accepted');
    return { login: u.login, id: u.id };
  }

  /**
   * As GitHub: the token must be a review token; the pull request must be open and not the
   * person's own; `commitSha` must be a commit of the pull request (reachable from its head, not
   * from the default branch); a request for changes needs a body. The review is the person's: it is
   * listed by `reviews` and counts for the merge guard and the rules like any person's review.
   */
  async submitReview(r: Repo, n: number, i: ReviewSubmission): Promise<{ id: number; url: string }> {
    this.reviewSubmitCalls += 1;
    const u = typeof i.token === 'string' && i.token ? this.reviewUsers.get(i.token) : undefined;
    if (!u) throw new ForgeError('bad-token', 'the review session was not accepted');
    const s = this.state(r);
    const refusal = this.reviewRefusals.get(key(r));
    if (refusal === 'not-accessible')
      throw new ForgeError('not-accessible', 'the review client cannot reach the repository');
    if (refusal === 'unavailable') throw new ForgeError('unavailable', 'forge unavailable');
    const p = this.pr(r, n);
    const rejected = (): ForgeError => new ForgeError('review-rejected', 'the forge refused the review');
    if (refusal === 'review-rejected' || p.state !== 'open') throw rejected();
    if (u.id === p.authorId) throw rejected();
    if (i.event !== 'APPROVE' && i.event !== 'REQUEST_CHANGES') throw rejected();
    const body = i.body ?? '';
    if (i.event === 'REQUEST_CHANGES' && body.trim() === '') throw rejected();
    if (typeof i.commitSha !== 'string' || !/^[0-9a-f]{40}$/.test(i.commitSha)) throw rejected();
    const known = await git(['cat-file', '-e', `${i.commitSha}^{commit}`], { gitDir: s.origin, check: false });
    if (known.code !== 0) throw rejected();
    const head = await revParse(s.origin, `refs/heads/${p.headRef}`);
    const main = await revParse(s.origin, `refs/heads/${s.defaultBranch}`);
    const reaches = async (tip: string): Promise<boolean> =>
      (await git(['merge-base', '--is-ancestor', i.commitSha, tip], { gitDir: s.origin, check: false })).code === 0;
    if (!head || !(await reaches(head)) || (main && (await reaches(main)))) throw rejected();
    const id = this.nextReviewId++;
    const url = `https://forge.invalid/${r.owner}/${r.name}/pull/${n}#pullrequestreview-${id}`;
    const review: Review = {
      id,
      authorId: u.id,
      state: i.event === 'APPROVE' ? 'approved' : 'changes_requested',
      commitSha: i.commitSha,
      body,
      authorLogin: u.login,
      submittedAt: this.now(),
      url,
    };
    s.reviews.set(n, [...(s.reviews.get(n) ?? []), review]);
    this.submittedReviews.push({ repo: r, n, id, authorId: u.id, event: i.event, commitSha: i.commitSha, body });
    return { id, url };
  }

  async installation(r: Repo): Promise<{ permissions: Record<string, string>; ownerId: number; private: boolean }> {
    const i = this.state(r).installation;
    return { permissions: { ...i.permissions }, ownerId: i.ownerId, private: i.private };
  }

  async branchRules(r: Repo, branch: string): Promise<BranchRules> {
    return { ...(this.state(r).rules.get(branch) ?? OPEN_RULES) };
  }

  async probeRefCreate(r: Repo, ref: string): Promise<'refused' | 'created'> {
    const s = this.state(r);
    if (isFactoryBranch(ref) || s.refCreate === 'refused') return 'refused';
    const { sha } = await this.defaultBranch(r);
    const name = `refs/heads/${ref}`;
    await git(['update-ref', name, sha], { gitDir: s.origin });
    await git(['update-ref', '-d', name], { gitDir: s.origin });
    return 'created';
  }

  // ---- internals ----

  private state(r: Repo): RepoState {
    const s = this.repos.get(key(r));
    if (!s) throw new ForgeError('not-found', 'repository not found');
    return s;
  }

  private pr(r: Repo, n: number): PrState {
    const p = this.state(r).prs.get(n);
    if (!p) throw new ForgeError('not-found', 'pull request not found');
    return p;
  }

  // ---- v0.8 (plan-v0.8 §5): the five reads ----

  private readonly rosters = new Map<string, OrgRoster>();
  private readonly reviewEventsByPr = new Map<string, ForgeReviewEvent[]>();
  private readonly eventsByRepo = new Map<string, ForgeEvent[]>();
  private readonly advisoriesByRepo = new Map<string, ForgeAdvisory[]>();
  /** Reads that throw `ForgeError('unavailable')` until cleared (`failReads(new Set())`). */
  private failing = new Set<FakeForgeRead>();
  /** Decision 60: scripted repository access by `<repo>#<user id>`. */
  private readonly permissions = new Map<string, RepoAccess>();

  /**
   * Scripts `permission(repo, userId)`: the role of the same name (`none`: no role). Unscripted:
   * the repo's account owner (its installation's owner ID) is `admin`, anyone else `none`. Does
   * not change `collaborators`: script anyone who must be listed there with `setCollaborator`.
   */
  setPermission(repo: Repo, userId: number, p: RepoPermission): void {
    this.setAccess(repo, userId, { permission: p, roleName: p === 'none' ? null : p });
  }

  /**
   * GitHub sign-in, plan item 5: scripts both fields, for the roles `setPermission` cannot say
   * (`triage`, `maintain`) and for an account that reads a public repo with no role
   * (`{ permission: 'read', roleName: null }`). Does not change `collaborators`: script anyone
   * who must be listed there, or an owner demoted there, with `setCollaborator`.
   */
  setAccess(repo: Repo, userId: number, access: RepoAccess): void {
    this.state(repo);
    this.permissions.set(`${key(repo)}#${userId}`, { ...access });
  }

  /** Scripts `teams(org, only)`. An org never set throws `not-found` (no roster, nobody a member). */
  setRoster(roster: OrgRoster): void {
    this.rosters.set(roster.org.toLowerCase(), {
      org: roster.org,
      members: [...roster.members],
      teams: roster.teams.map((t) => ({ slug: t.slug, memberIds: [...t.memberIds] })),
    });
  }

  setReviewEvents(repo: Repo, n: number, events: ForgeReviewEvent[]): void {
    this.state(repo);
    this.reviewEventsByPr.set(
      `${key(repo)}#${n}`,
      events.map((e) => ({ ...e })),
    );
  }

  /** Scripts `events(repo, since)`: the list is filtered by time (`completedAt` for checks; pulls always). */
  setEvents(repo: Repo, events: ForgeEvent[]): void {
    this.state(repo);
    this.eventsByRepo.set(key(repo), [...events]);
  }

  setAdvisories(repo: Repo, advisories: ForgeAdvisory[]): void {
    this.state(repo);
    this.advisoriesByRepo.set(key(repo), [...advisories]);
  }

  /** Makes the named reads throw `ForgeError('unavailable')` (replaces the earlier set). */
  failReads(reads: ReadonlySet<FakeForgeRead>): void {
    this.failing = new Set(reads);
  }

  private down(read: FakeForgeRead): void {
    if (this.failing.has(read)) throw new ForgeError('unavailable', 'forge unavailable');
  }

  async teams(org: string, only: readonly string[]): Promise<OrgRoster> {
    this.down('teams');
    const r = this.rosters.get(org.toLowerCase());
    if (!r) throw new ForgeError('not-found', 'no such organisation');
    const wanted = new Set(only.map((s) => s.toLowerCase()));
    const seen = new Set<string>();
    const teams: ForgeTeam[] = [];
    for (const t of r.teams) {
      const slug = t.slug.toLowerCase();
      if (!wanted.has(slug) || seen.has(slug)) continue;
      seen.add(slug);
      teams.push({ slug: t.slug, memberIds: [...t.memberIds] });
    }
    return { org: r.org, members: [...r.members], teams };
  }

  async codeowners(r: Repo, ref: string): Promise<string | null> {
    this.down('codeowners');
    const s = this.state(r);
    for (const p of CODEOWNERS_PATHS) {
      const res = await git(['cat-file', 'blob', `${ref}:${p}`], { gitDir: s.origin, check: false });
      if (res.code === 0) return res.stdoutBuffer.toString('utf8');
    }
    return null;
  }

  async reviewEvents(r: Repo, n: number): Promise<ForgeReviewEvent[]> {
    this.down('reviewEvents');
    this.pr(r, n);
    return (this.reviewEventsByPr.get(`${key(r)}#${n}`) ?? []).map((e) => ({ ...e }));
  }

  async events(r: Repo, since: Date): Promise<ForgeEvent[]> {
    this.down('events');
    this.state(r);
    return (this.eventsByRepo.get(key(r)) ?? []).filter((e) => e.type === 'pull' || e.completedAt >= since);
  }

  async advisories(r: Repo): Promise<ForgeAdvisory[]> {
    this.down('advisories');
    this.state(r);
    return [...(this.advisoriesByRepo.get(key(r)) ?? [])];
  }

  /**
   * v0.8 agentic defence: the tree at `ref` (`git ls-tree`), filtered by `LOCKFILE_TABLE` base names
   * and `LOCKFILE_MAX_DEPTH`. `failReads(['lockfiles'])` makes it throw `unavailable`; an unknown ref
   * throws `not-found` (as a 404 would).
   */
  async lockfiles(r: Repo, ref: string): Promise<LockfileRef[]> {
    this.down('lockfiles');
    const s = this.state(r);
    const res = await git(['ls-tree', '-r', '-z', '--name-only', ref], { gitDir: s.origin, check: false });
    if (res.code !== 0) throw new ForgeError('not-found', 'no such ref');
    const out: LockfileRef[] = [];
    for (const path of res.stdoutBuffer.toString('utf8').split('\0')) {
      if (path === '') continue;
      const parts = path.split('/');
      const base = parts[parts.length - 1] as string;
      if (parts.length - 1 > LOCKFILE_MAX_DEPTH || !Object.hasOwn(LOCKFILE_TABLE, base)) continue;
      // As `GitHubForge` (`lockfilesOf`): no unsafe tree path, no vendored dependency's own lockfile.
      if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) continue;
      if (parts.some((p) => p === '' || p === '.' || p === '..')) continue;
      if (parts.slice(0, -1).includes('node_modules')) continue;
      out.push({ path, ecosystem: LOCKFILE_TABLE[base as LockfileName] });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  async permission(r: Repo, userId: number): Promise<RepoAccess> {
    this.down('permission');
    const s = this.state(r);
    const set = this.permissions.get(`${key(r)}#${userId}`);
    if (set) return { ...set };
    return userId === s.installation.ownerId
      ? { permission: 'admin', roleName: 'admin' }
      : { permission: 'none', roleName: null };
  }

  // ---- spec SA §4.2: the people with a role on a repo ----

  /** Repo key → forge user ID → the person `collaborators` lists. Absent: the account owner alone. */
  private readonly collaboratorsByRepo = new Map<string, Map<number, Collaborator>>();

  /**
   * Scripts `collaborators(repo)`: gives `user` the role `roleName` on `repo` (`null`: removes them),
   * and scripts `permission` for them to agree, as GitHub's two answers do (`triage` reads `read`,
   * `maintain` reads `write`; removed reads `none`). The account owner stays listed as admin unless
   * scripted otherwise. The first call on a repo copies the owner's row as it stands then: a later
   * change of the installation's owner ID is not reflected in the list.
   */
  setCollaborator(repo: Repo, user: { login: string; id: number }, roleName: GitHubRole | null): void {
    const s = this.state(repo);
    const k = key(repo);
    const m = this.collaboratorsByRepo.get(k) ?? new Map(this.defaultCollaborators(repo, s).map((c) => [c.id, c]));
    if (roleName === null) m.delete(user.id);
    else m.set(user.id, { id: user.id, login: user.login, roleName });
    this.collaboratorsByRepo.set(k, m);
    const permission: RepoPermission =
      roleName === null ? 'none' : roleName === 'triage' ? 'read' : roleName === 'maintain' ? 'write' : roleName;
    this.setAccess(repo, user.id, { permission, roleName });
  }

  private defaultCollaborators(repo: Repo, s: RepoState): Collaborator[] {
    const ownerId = s.installation.ownerId;
    const login = ownerId === this.owner.id ? this.owner.login : repo.owner;
    return [{ id: ownerId, login, roleName: 'admin' }];
  }

  async collaborators(r: Repo): Promise<Collaborators> {
    this.down('collaborators');
    const s = this.state(r);
    const all = [...(this.collaboratorsByRepo.get(key(r))?.values() ?? this.defaultCollaborators(r, s))].sort(
      (a, b) => a.id - b.id,
    );
    return { people: all.slice(0, COLLABORATORS_LIMIT).map((c) => ({ ...c })), more: all.length > COLLABORATORS_LIMIT };
  }

  // ---- v1.x ASK (V1x contracts design §3): read access ----

  /** Repo key → forge user ID → login, for each user who may read the repo. */
  private readonly readers = new Map<string, Map<number, string>>();

  /** Scripts `canRead`: grants (or, with `allowed` false, revokes) read access to `repo` for `user`. */
  allowRead(repo: Repo, user: { login: string; id: number }, allowed = true): void {
    this.state(repo);
    const m = this.readers.get(key(repo)) ?? new Map<number, string>();
    if (allowed) m.set(user.id, user.login.toLowerCase());
    else m.delete(user.id);
    this.readers.set(key(repo), m);
  }

  async canRead(r: Repo, user: { login: string; id: number }): Promise<boolean> {
    this.down('canRead');
    this.state(r);
    return this.readers.get(key(r))?.get(user.id) === user.login.toLowerCase();
  }
}

/**
 * The v0.8 reads (and v1.x's `canRead`, item 3b's `failureAnnotations`, spec SA's `collaborators`)
 * `FakeForge.failReads` can take down.
 */
export type FakeForgeRead =
  | 'teams'
  | 'codeowners'
  | 'reviewEvents'
  | 'events'
  | 'advisories'
  | 'permission'
  | 'lockfiles'
  | 'canRead'
  | 'failureAnnotations'
  | 'collaborators';

/** Where GitHub looks for `CODEOWNERS`, in its order. */
const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

function key(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

function parseNumstat(z: string): { files: string[]; additions: number; deletions: number } {
  const files: string[] = [];
  let additions = 0;
  let deletions = 0;
  for (const rec of z.split('\0').filter(Boolean)) {
    const [a, d, ...rest] = rec.split('\t');
    files.push(rest.join('\t'));
    additions += a === '-' ? 0 : Number(a);
    deletions += d === '-' ? 0 : Number(d);
  }
  return { files, additions, deletions };
}

/** A fresh repo name for tests. */
export function fakeRepo(owner = 'owner'): Repo {
  return { owner, name: `app-${randomUUID().slice(0, 8)}` };
}
