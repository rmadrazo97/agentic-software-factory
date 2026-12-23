// The GitHub App forge adapter (C9, plan §4, §11). REST through Octokit as the App's
// installation (one token per repository); git over HTTPS for the mirror and `factory/**` pushes.
// The service polls: there is no webhook (the App's webhook is inactive).
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  BranchRules,
  ClosedPr,
  Collaborators,
  FailureAnnotation,
  Forge,
  ForgeAdvisory,
  ForgeCheckStatus,
  ForgeEvent,
  ForgeReviewEvent,
  ForgeTeam,
  LockfileRef,
  OrgRoster,
  Pr,
  ProtectedTree,
  Repo,
  RepoAccess,
  Review,
  ReviewSubmission,
  UserSessionClient,
} from '@asf/seams';
import { COLLABORATORS_LIMIT, FAILURE_ANNOTATION_LIMITS, ForgeError, git, readTreeAt, revParse } from '@asf/seams';
import { AppAuth, type Kit, makeKit, type TokenClass } from './auth.js';
import { ConditionalCache, type ConditionalStats, nextLink, type ReadRequest } from './conditional.js';
import { lockfilesOf, unwatchedLockfilesOf } from './dependencies.js';
import { CutAnswer, call, githubMessage, isHttpFailure, isRateLimited, statusOf, toForgeError } from './errors.js';
import { GitTransport } from './git-transport.js';
import {
  type BypassView,
  type CheckRunLike,
  type ClassicProtectionLike,
  checkRunCounts,
  classicBlocks,
  FACTORY_STATUS_PREFIX,
  failedRuns,
  httpsUrl,
  mapBranchRules,
  mapFailures,
  mapPull,
  mapReview,
  mergeChecks,
  type StatusLike,
  statusCounts,
  withClassicBlocks,
} from './mapping.js';
import { checkOrg, checkRepo, isFactoryBranch, isPersonLogin, isSha, isTreePath, isValidBranchName } from './names.js';
import {
  type GitHubForgeOptions,
  REMOTE_DOOR_TOKEN_PREFIX,
  REVIEW_TOKEN_PREFIX,
  type ResolvedOptions,
  resolveOptions,
} from './options.js';
import {
  advisoryOf,
  CODEOWNERS_MAX_BYTES,
  CODEOWNERS_PATHS,
  checkEventOf,
  checkRunsOf,
  collaboratorsOf,
  EVENT_COMMITS,
  EVENT_PULL_PAGES,
  isoTime,
  isTeamSlug,
  malformed,
  memberIds,
  PULL_FILES_MAX,
  permissionOf,
  pullEventOf,
  reviewEventsOf,
  roleOfBooleans,
  roster,
} from './v08.js';

/** GitHub's limits on text fields; longer text is cut, not refused (the service masks before). */
export const TEXT_LIMITS = { title: 256, body: 65536, statusDescription: 140, commitTitle: 250 } as const;
/** At most this many pages (100 each) of activity are read to find who pushed a branch. */
const ACTIVITY_PAGES = 3;
/**
 * Item 3b: the most requests one `failureAnnotations` makes, all failed checks together: one for each
 * failure it may give, and as many again for warnings. CI on the change under test writes the
 * annotations, so without it the change decides how much of the App's rate limit a read costs.
 */
const ANNOTATION_REQUESTS = 2 * FAILURE_ANNOTATION_LIMITS.max;
/**
 * Review M3: a pull request listed with the same `updated_at`, head and base as when it was last
 * read in full is reused for at most this long; then it is read again (its `mergeable` can change
 * when the base moves, which `updated_at` does not show).
 */
export const PR_REUSE_MAX_MS = 10 * 60 * 1000;
/** Most pull requests, commit authors and merge bases remembered (each map). */
const MEMO_MAX = 4000;

/** A bounded memo: the oldest entry goes first. */
function memoSet<K, V>(m: Map<K, V>, k: K, v: V): void {
  m.delete(k);
  m.set(k, v);
  while (m.size > MEMO_MAX) {
    const oldest = m.keys().next().value;
    if (oldest === undefined) break;
    m.delete(oldest);
  }
}

function repoKeyOf(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

interface ListedPull {
  number: number;
  updated_at?: string | null;
  head: { sha: string };
  base: { sha: string };
}

function cut(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n);
}

const TOKEN_RE = /^[A-Za-z0-9_]{8,255}$/;

/** Console reviews (RV-4): a review token's shape, checked before any call: `ghu_` and sane characters. */
function isReviewTokenShape(t: unknown): t is string {
  return typeof t === 'string' && TOKEN_RE.test(t) && t.startsWith(REVIEW_TOKEN_PREFIX);
}

/** How long one request of a role read (`permission`) may take, its wait for a turn included. */
export const ROLE_READ_TIMEOUT_MS = 4_000;

/** How long a role read waits before its second try (as Octokit's retry plugin before its first). */
export const ROLE_READ_AGAIN_MS = 1_000;

/**
 * One request of a role read, ended after `ROLE_READ_TIMEOUT_MS`. Octokit sends at most ten calls at a
 * time for the whole process and its own retry keeps its place, so role reads left hanging would stop
 * every other call. The signal ends the request, which gives its place back; one still waiting for a
 * place ends as soon as it gets it. The race is for the caller, who may be waiting for a token the
 * signal does not reach.
 *
 * `again`: a quick 5xx or network failure is tried once more within the same limit, as a new request
 * that holds no place in between. Never after a timeout, a 4xx or a rate limit.
 */
async function roleRead<T>(send: (request: ReadRequest) => Promise<T>, again: boolean): Promise<T> {
  const signal = AbortSignal.timeout(ROLE_READ_TIMEOUT_MS);
  const late = new Promise<never>((_, reject) => {
    const end = () => reject(new ForgeError('unavailable', 'GitHub: the role read took too long'));
    signal.addEventListener('abort', end, { once: true });
  });
  const tries = async (): Promise<T> => {
    try {
      return await send({ signal, retries: 0 });
    } catch (e) {
      // Octokit gives a network failure the status 500.
      if (!again || signal.aborted || (statusOf(e) ?? 0) < 500) throw e;
    }
    await delay(ROLE_READ_AGAIN_MS, undefined, { signal });
    return send({ signal, retries: 0 });
  };
  return Promise.race([tries(), late]);
}

/** Console reviews (RV-4): how long one call with a person's review token may take before it is dropped. */
const REVIEW_CALL_TIMEOUT_MS = 30_000;

/**
 * Console reviews (RV-4): a failed `POST .../reviews` with the person's token, as a fixed-text
 * `ForgeError`. 401: the token. A rate limit. 422: GitHub refused the review. 404, or 403 "Resource
 * not accessible by integration" (the pull request was just read with the App's token, so it
 * exists): the review App cannot reach the repository. Any other 403 (an SSO or IP allow-list, a
 * blocked person, access lost): GitHub refused the review. Anything else, a network failure or the
 * timeout: `unavailable`.
 */
function reviewFailure(e: unknown): ForgeError {
  const s = statusOf(e);
  if (s === 401) return new ForgeError('bad-token', 'the review session was not accepted');
  if (isHttpFailure(e) && isRateLimited(e))
    return new ForgeError('rate-limited', 'GitHub: POST review was rate limited');
  if (s === 422) return new ForgeError('review-rejected', 'GitHub: the review was refused');
  if (s === 404 || (s === 403 && /^Resource not accessible by integration/i.test(githubMessage(e)))) {
    return new ForgeError('not-accessible', 'GitHub: the review App cannot reach the repository');
  }
  if (s === 403) return new ForgeError('review-rejected', 'GitHub: the review was refused');
  return new ForgeError('unavailable', `GitHub: POST review failed${s === null ? '' : ` (HTTP ${s})`}`);
}

export class GitHubForge implements Forge {
  private readonly o: ResolvedOptions;
  private readonly auth: AppAuth;
  private readonly transport: GitTransport;
  private readonly userKit: Kit;
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Review M3: polled reads are conditional (ETag); unchanged answers cost no rate limit. */
  private readonly conditional = new ConditionalCache();
  /** Review M3: pull requests read in full, by `<repo>#<number>`, reused while unchanged. */
  private readonly pulls = new Map<
    string,
    { updatedAt: string; headSha: string; baseSha: string; pr: Pr; at: number }
  >();
  /** A commit's author never changes: `<repo>@<sha>` → GitHub user ID (null: none). */
  private readonly commitAuthors = new Map<string, number | null>();
  /** The merge base of two commits never changes: `<repo>@<base>...<head>` → SHA. */
  private readonly mergeBases = new Map<string, string>();

  /** Review M3: polled reads answered fresh (rate limit used) and not modified (free). */
  get readStats(): Readonly<ConditionalStats> {
    return this.conditional.stats;
  }

  constructor(options: GitHubForgeOptions) {
    this.o = resolveOptions(options);
    this.auth = new AppAuth(this.o);
    this.transport = new GitTransport(this.o);
    // A user token is tried once: no retry, no throttling queue holding it.
    this.userKit = makeKit({ ...this.o, retries: 0, throttle: false }, null);
  }

  /** Read-only unless the call names a write class (review m5). */
  private kit(r: Repo, cls: TokenClass = 'read'): Kit {
    return this.auth.repoKit(checkRepo(r), cls);
  }

  /** `roleRead`, with its second try unless the adapter runs with no retries. */
  private roleRead<T>(send: (request: ReadRequest) => Promise<T>): Promise<T> {
    return roleRead(send, this.o.retries > 0);
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, settled);
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === settled) this.locks.delete(key);
    }
  }

  // ---- git ----

  private mirrorDir(r: Repo): string {
    return join(this.o.mirrorRoot, r.owner.toLowerCase(), `${r.name.toLowerCase()}.git`);
  }

  async mirror(r: Repo): Promise<{ gitDir: string }> {
    checkRepo(r);
    const gitDir = this.mirrorDir(r);
    return this.withLock(gitDir, async () => {
      if (!existsSync(gitDir)) await mkdir(dirname(gitDir), { recursive: true, mode: 0o700 });
      // Re-applied on every call: a mirror's config is never trusted to have kept hooks off.
      await this.transport.initBare(gitDir);
      await this.transport.fetchHeads(r, gitDir, await this.auth.installationToken(r, 'read'));
      return { gitDir };
    });
  }

  /**
   * #4: the mirror holding `commit`, which no branch may reach (a pinned pack commit only its tag
   * reaches, or one whose branch was deleted). By SHA first; when the forge refuses an unadvertised
   * SHA, through `refs/tags/<tag>`. Either way the commit itself must then be in the mirror: a tag
   * moved to another commit brings that one, and the check below still fails.
   */
  async mirrorCommit(r: Repo, commit: string, o: { tag?: string } = {}): Promise<{ gitDir: string }> {
    checkRepo(r);
    if (!isSha(commit)) throw new ForgeError('not-found', 'not a commit SHA');
    if (o.tag !== undefined && !isValidBranchName(o.tag)) {
      throw new ForgeError('not-found', 'not a tag name');
    }
    const gitDir = this.mirrorDir(r);
    if (existsSync(gitDir) && (await revParse(gitDir, commit)) === commit) return { gitDir };
    return this.withLock(gitDir, async () => {
      if (!existsSync(gitDir)) await mkdir(dirname(gitDir), { recursive: true, mode: 0o700 });
      await this.transport.initBare(gitDir);
      const token = await this.auth.installationToken(r, 'read');
      if (!(await this.transport.fetchCommit(r, gitDir, commit, token)) && o.tag !== undefined) {
        await this.transport.fetchTag(r, gitDir, o.tag, token);
      }
      if ((await revParse(gitDir, commit)) !== commit) throw new ForgeError('not-found', 'commit not in the mirror');
      return { gitDir };
    });
  }

  /** Makes sure `sha` is in the mirror (fetching it if needed) and returns the mirror. */
  private async mirrorWith(r: Repo, sha: string): Promise<string> {
    const gitDir = this.mirrorDir(r);
    if (existsSync(gitDir) && (await revParse(gitDir, sha)) === sha) return gitDir;
    await this.mirror(r);
    if ((await revParse(gitDir, sha)) === sha) return gitDir;
    const ok = await this.withLock(gitDir, async () =>
      this.transport.fetchCommit(r, gitDir, sha, await this.auth.installationToken(r, 'read')),
    );
    if (!ok || (await revParse(gitDir, sha)) !== sha) throw new ForgeError('not-found', 'commit not in the mirror');
    return gitDir;
  }

  async defaultBranch(r: Repo): Promise<{ name: string; sha: string }> {
    const kit = this.kit(r);
    // Review M3: both reads are conditional; `needsYou` asks for the default branch on every answer.
    const repo = await this.conditional.one<{ default_branch: string }>(
      kit,
      'GET repository',
      'GET /repos/{owner}/{repo}',
      {
        owner: r.owner,
        repo: r.name,
      },
    );
    const name = repo.default_branch;
    const sha = await this.refSha(r, name);
    if (!sha) throw new ForgeError('not-found', 'empty repository');
    return { name, sha };
  }

  /** The commit `refs/heads/<branch>` points at, or null when the branch does not exist. */
  private async refSha(r: Repo, branch: string): Promise<string | null> {
    const kit = this.kit(r);
    try {
      // Conditional (review M3): GitHub answers 304 only when the ref did not move, so a push's
      // head check stays exact.
      const { url } = kit.rest.git.getRef.endpoint({ owner: r.owner, repo: r.name, ref: `heads/${branch}` });
      const data = await this.conditional.oneAt<
        | { ref: string; object: { sha: string; type: string } }
        | { ref: string; object: { sha: string; type: string } }[]
      >(kit, 'GET ref', url, { rawErrors: true });
      // A prefix match answers with a list; only an exact ref counts.
      if (Array.isArray(data)) return null;
      if (data.ref !== `refs/heads/${branch}` || data.object.type !== 'commit') return null;
      return data.object.sha;
    } catch (e) {
      // 404: no such ref. 409: the repository is empty.
      if (statusOf(e) === 404 || statusOf(e) === 409) return null;
      throw toForgeError(e, 'GET ref');
    }
  }

  async readProtected(r: Repo, paths: string[]): Promise<{ commit: string; files: Map<string, Buffer | null> }> {
    const { sha } = await this.defaultBranch(r);
    const gitDir = await this.mirrorWith(r, sha);
    const files = new Map<string, Buffer | null>();
    for (const p of paths) {
      if (!isTreePath(p)) {
        files.set(p, null);
        continue;
      }
      const res = await git(['cat-file', 'blob', `${sha}:${p}`], { gitDir, check: false });
      files.set(p, res.code === 0 ? res.stdoutBuffer : null);
    }
    return { commit: sha, files };
  }

  /**
   * plan-ofs WP6b (§9): the files under `prefix` at the default head (or at `at`), read from the
   * mirror with plumbing only; a link or submodule under the folder refuses the read.
   */
  /** plan-ofs WP6b (§8.1): `git ls-remote` of the one tag, asked of GitHub now (no mirror copy). */
  async resolveTag(r: Repo, tag: string): Promise<string> {
    checkRepo(r);
    if (!isValidBranchName(tag)) throw new ForgeError('not-found', 'not a tag name');
    const commit = await this.transport.lsRemoteTag(r, tag, await this.auth.installationToken(r, 'read'));
    if (commit === null || !isSha(commit)) throw new ForgeError('not-found', 'no such tag');
    return commit;
  }

  async readProtectedTree(r: Repo, prefix: string, at?: string): Promise<ProtectedTree> {
    checkRepo(r);
    if (at !== undefined && !isSha(at)) throw new ForgeError('not-found', 'not a commit SHA');
    const sha = at ?? (await this.defaultBranch(r)).sha;
    const gitDir = await this.mirrorWith(r, sha);
    return { commit: sha, entries: await readTreeAt(gitDir, sha, prefix) };
  }

  async push(r: Repo, gitDir: string, commit: string, branch: string, expectHead: string | null): Promise<void> {
    checkRepo(r);
    if (!isFactoryBranch(branch)) throw new ForgeError('refused-branch', 'the App pushes only to factory/**');
    const sha = await revParse(gitDir, commit);
    if (!sha) throw new ForgeError('not-found', 'commit not in the given repository');
    const current = await this.refSha(r, branch);
    if (current !== expectHead) throw new ForgeError('head-moved', 'the branch head moved');
    if (current) {
      const ff = await git(['merge-base', '--is-ancestor', current, sha], { gitDir, check: false });
      if (ff.code !== 0) throw new ForgeError('not-fast-forward', 'not a fast-forward');
    }
    const outcome = await this.transport.push(r, gitDir, sha, branch, await this.auth.installationToken(r, 'push'));
    switch (outcome) {
      case 'ok':
        return;
      case 'rejected-non-fast-forward':
        // Our own check passed, so the branch moved between the check and the push.
        throw new ForgeError('head-moved', 'the branch head moved');
      case 'rejected-other':
        throw new ForgeError('refused-branch', 'GitHub refused the push');
      default:
        throw new ForgeError('unavailable', 'push failed');
    }
  }

  // ---- pull requests ----

  private async findOpenPr(r: Repo, branch: string): Promise<number | null> {
    const kit = this.kit(r);
    const { data } = await call('GET pull requests', () =>
      kit.rest.pulls.list({ owner: r.owner, repo: r.name, state: 'open', head: `${r.owner}:${branch}`, per_page: 10 }),
    );
    const own = data.filter((p) => p.head.ref === branch);
    return own.length > 0 ? Math.min(...own.map((p) => p.number)) : null;
  }

  async openOrUpdatePR(r: Repo, i: { branch: string; title: string; body: string }): Promise<Pr> {
    checkRepo(r);
    if (!isFactoryBranch(i.branch))
      throw new ForgeError('refused-branch', 'the App opens pull requests only from factory/**');
    const kit = this.kit(r, 'pr');
    const title = cut(i.title, TEXT_LIMITS.title);
    const body = cut(i.body, TEXT_LIMITS.body);
    // The pull request is open by now, so an answer cut on the way back is asked for once more.
    const opened = (n: number): Promise<Pr> =>
      this.getPR(r, n).catch((e) => {
        if (e instanceof CutAnswer) return this.getPR(r, n);
        throw e;
      });
    const update = async (n: number): Promise<Pr> => {
      await call('PATCH pull request', () =>
        kit.rest.pulls.update({ owner: r.owner, repo: r.name, pull_number: n, title, body }),
      );
      return opened(n);
    };
    const existing = await this.findOpenPr(r, i.branch);
    if (existing !== null) return update(existing);
    const { name: base } = await this.defaultBranch(r);
    try {
      const { data } = await kit.rest.pulls.create({
        owner: r.owner,
        repo: r.name,
        head: i.branch,
        base,
        title,
        body,
        draft: false,
        maintainer_can_modify: false,
      });
      return opened(data.number);
    } catch (e) {
      // 422 when a pull request for the branch appeared meanwhile: update that one.
      if (statusOf(e) === 422) {
        const again = await this.findOpenPr(r, i.branch);
        if (again !== null) return update(again);
        throw new ForgeError('not-found', 'GitHub refused the pull request (no such branch?)');
      }
      throw toForgeError(e, 'POST pull request');
    }
  }

  async getPR(r: Repo, n: number): Promise<Pr> {
    const kit = this.kit(r);
    const c = this.conditional;
    const base = { owner: r.owner, repo: r.name };
    const pull = await c.one<Parameters<typeof mapPull>[0] & ListedPull>(
      kit,
      'GET pull request',
      'GET /repos/{owner}/{repo}/pulls/{pull_number}',
      { ...base, pull_number: n },
    );
    const files = await c.list<Parameters<typeof mapPull>[1][number]>(
      kit,
      'GET pull request files',
      'GET /repos/{owner}/{repo}/pulls/{pull_number}/files',
      { ...base, pull_number: n, per_page: 100 },
    );
    const basehead = `${pull.base.sha}...${pull.head.sha}`;
    const memo = `${repoKeyOf(r)}@${basehead}`;
    let mergeBase = this.mergeBases.get(memo);
    if (mergeBase === undefined) {
      const { data: cmp } = await call('GET compare', () =>
        kit.rest.repos.compareCommitsWithBasehead({ ...base, basehead, per_page: 1 }),
      );
      mergeBase = cmp.merge_base_commit.sha;
      memoSet(this.mergeBases, memo, mergeBase);
    }
    return mapPull(pull, files, mergeBase);
  }

  /**
   * Review M3: the list is one conditional request (free when nothing changed); a pull request
   * is read in full again only when its `updated_at`, head or base changed, or its last full read
   * is older than `PR_REUSE_MAX_MS`.
   */
  async listOpenPRs(r: Repo): Promise<Pr[]> {
    const kit = this.kit(r);
    const pulls = await this.conditional.list<ListedPull>(kit, 'GET pull requests', 'GET /repos/{owner}/{repo}/pulls', {
      owner: r.owner,
      repo: r.name,
      state: 'open',
      per_page: 100,
    });
    const out: Pr[] = [];
    const now = Date.now();
    for (const p of pulls) {
      const k = `${repoKeyOf(r)}#${p.number}`;
      const known = this.pulls.get(k);
      const updatedAt = typeof p.updated_at === 'string' ? p.updated_at : null;
      if (
        known !== undefined &&
        updatedAt !== null &&
        known.updatedAt === updatedAt &&
        known.headSha === p.head.sha &&
        known.baseSha === p.base.sha &&
        now - known.at < PR_REUSE_MAX_MS
      ) {
        out.push(known.pr);
        continue;
      }
      const pr = await this.getPR(r, p.number);
      if (updatedAt !== null && pr.headSha === p.head.sha) {
        memoSet(this.pulls, k, { updatedAt, headSha: p.head.sha, baseSha: p.base.sha, pr, at: now });
      }
      out.push(pr);
    }
    return out;
  }

  async listBranches(r: Repo): Promise<{ name: string; sha: string; authorId: number | null }[]> {
    const kit = this.kit(r);
    // The branch pages and the activity pages are read at the same time (they do not depend on each other).
    const [branches, pushers] = await Promise.all([
      this.conditional.list<{ name: string; commit: { sha: string } }>(
        kit,
        'GET branches',
        'GET /repos/{owner}/{repo}/branches',
        { owner: r.owner, repo: r.name, per_page: 100 },
      ),
      this.pushers(r),
    ]);
    const out: { name: string; sha: string; authorId: number | null }[] = [];
    for (const b of branches) {
      const ref = `refs/heads/${b.name}`;
      let authorId = pushers.get(`${ref} ${b.commit.sha}`) ?? null;
      if (authorId === null) authorId = await this.commitAuthor(r, b.commit.sha);
      out.push({ name: b.name, sha: b.commit.sha, authorId });
    }
    return out;
  }

  /**
   * Issue #64: one conditional list (a 304 costs no rate limit), filtered on the head again here:
   * the `head` query names `<owner>:<branch>`, and only a pull request from `r` itself counts.
   * Merged is read from `merged_at` (the list answer carries no `merged` flag).
   */
  async closedPRs(r: Repo, branch: string): Promise<ClosedPr[]> {
    const kit = this.kit(r);
    const pulls = await this.conditional.list<{
      number: number;
      merged_at?: string | null;
      head: { ref: string; sha: string; repo?: { full_name?: string } | null };
    }>(kit, 'GET closed pull requests', 'GET /repos/{owner}/{repo}/pulls', {
      owner: r.owner,
      repo: r.name,
      state: 'closed',
      head: `${r.owner}:${branch}`,
      per_page: 100,
    });
    const full = `${r.owner}/${r.name}`.toLowerCase();
    return pulls
      .filter((p) => p.head.ref === branch && (p.head.repo?.full_name ?? full).toLowerCase() === full)
      .map((p) => ({ number: p.number, headSha: p.head.sha, merged: typeof p.merged_at === 'string' }))
      .sort((a, b) => b.number - a.number);
  }

  /**
   * Who pushed each branch head: `"<ref> <after sha>"` → actor ID, from the repository activity
   * list (newest first). *(verify: the activity API with an installation token.)* Unreadable
   * activity gives an empty map, and the commit author is used instead.
   */
  private async pushers(r: Repo): Promise<Map<string, number>> {
    const kit = this.kit(r);
    const out = new Map<string, number>();
    try {
      const activity = await this.conditional.list<{
        activity_type: string;
        ref: string;
        after: string;
        actor: { id: number } | null;
      }>(
        kit,
        'GET activity',
        'GET /repos/{owner}/{repo}/activity',
        { owner: r.owner, repo: r.name, per_page: 100, direction: 'desc' },
        { maxPages: ACTIVITY_PAGES, rawErrors: true },
      );
      for (const a of activity) {
        if (a.activity_type === 'branch_deletion' || !a.actor) continue;
        const k = `${a.ref} ${a.after}`;
        if (!out.has(k)) out.set(k, a.actor.id);
      }
    } catch (e) {
      const s = statusOf(e);
      if (s !== 403 && s !== 404) throw toForgeError(e, 'GET activity');
    }
    return out;
  }

  /** A commit's author, remembered: it never changes (review M3). */
  private async commitAuthor(r: Repo, sha: string): Promise<number | null> {
    const memo = `${repoKeyOf(r)}@${sha}`;
    if (this.commitAuthors.has(memo)) return this.commitAuthors.get(memo) ?? null;
    const kit = this.kit(r);
    const { data } = await call('GET commit', () =>
      kit.rest.repos.getCommit({ owner: r.owner, repo: r.name, ref: sha }),
    );
    const id = data.author && typeof data.author.id === 'number' ? data.author.id : null;
    memoSet(this.commitAuthors, memo, id);
    return id;
  }

  // ---- checks and statuses ----

  /** Every check run on `sha` that counts (S-L6: a `factory/*` one only when this App wrote it). */
  private async checkRuns(r: Repo, sha: string): Promise<CheckRunLike[]> {
    const kit = this.kit(r);
    const runs = await this.conditional.list<{
      id: number;
      name: string;
      status: string;
      conclusion: string | null;
      app?: { id?: number | null } | null;
    }>(
      kit,
      'GET check runs',
      'GET /repos/{owner}/{repo}/commits/{ref}/check-runs',
      { owner: r.owner, repo: r.name, ref: sha, filter: 'latest', per_page: 100 },
      { items: checkRunsOf },
    );
    return runs
      .filter((c) => checkRunCounts(c, { appId: this.o.appId, botLogin: null }))
      .map((c) => ({ id: c.id, name: c.name, status: c.status, conclusion: c.conclusion }));
  }

  async checks(r: Repo, sha: string): Promise<{ name: string; status: ForgeCheckStatus }[]> {
    if (!isSha(sha)) throw new ForgeError('not-found', 'not a commit SHA');
    const kit = this.kit(r);
    // Review M3: both conditional; an unchanged head costs no rate limit.
    const runs = await this.checkRuns(r, sha);
    const statuses = await this.conditional.list<{
      id: number;
      context: string;
      state: string;
      creator?: { login?: string | null } | null;
    }>(kit, 'GET statuses', 'GET /repos/{owner}/{repo}/commits/{ref}/statuses', {
      owner: r.owner,
      repo: r.name,
      ref: sha,
      per_page: 100,
    });
    // Autonomy review fixes (S-L6): a `factory/*` status or check run (`checkRuns`) counts only when
    // this App wrote it; anyone else's is dropped before the latest per name is chosen.
    const ours = statuses.some((s) => s.context.startsWith(FACTORY_STATUS_PREFIX));
    const writer = { appId: this.o.appId, botLogin: ours ? await this.botLogin() : null };
    const latest = new Map<string, StatusLike>();
    for (const s of statuses) {
      if (!statusCounts(s, writer)) continue;
      const cur = latest.get(s.context);
      if (!cur || (cur.id ?? 0) < s.id) latest.set(s.context, { id: s.id, context: s.context, state: s.state });
    }
    return mergeChecks(runs, [...latest.values()]);
  }

  /**
   * Item 3b: one failed check after the other, page by page, stopped at the limit. Past
   * `ANNOTATION_REQUESTS` it throws, so a list under the limit is always all of them. Not
   * conditional: a fix reads a finished run once, so no page is worth remembering.
   */
  async failureAnnotations(r: Repo, sha: string): Promise<FailureAnnotation[]> {
    if (!isSha(sha)) throw new ForgeError('not-found', 'not a commit SHA');
    const kit = this.kit(r);
    const { max } = FAILURE_ANNOTATION_LIMITS;
    const out: FailureAnnotation[] = [];
    let requests = 0;
    for (const run of failedRuns(await this.checkRuns(r, sha))) {
      for (let page = 1; out.length < max; page += 1) {
        if (requests === ANNOTATION_REQUESTS) {
          throw new ForgeError('unavailable', `GitHub: GET annotations: more than ${ANNOTATION_REQUESTS} requests`);
        }
        requests += 1;
        const query = { owner: r.owner, repo: r.name, check_run_id: run.id, per_page: 100, page };
        const res = await call('GET annotations', () => kit.rest.checks.listAnnotations(query));
        out.push(...mapFailures(run.name, res.data));
        if (nextLink(res.headers.link) === null) break;
      }
    }
    return out.slice(0, max);
  }

  /** S-L6: the App's bot login (`<slug>[bot]`, `GET /app` as the App), read once. Unreadable: throws. */
  private botLoginRead: Promise<string> | null = null;
  private async botLogin(): Promise<string> {
    if (!this.botLoginRead) {
      this.botLoginRead = call('GET app', () => this.auth.appKit.rest.apps.getAuthenticated()).then(({ data }) => {
        const slug = (data as { slug?: unknown } | null)?.slug;
        if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/i.test(slug)) {
          throw new ForgeError('unavailable', 'GitHub: the App has no readable slug');
        }
        return `${slug}[bot]`;
      });
      // A failed read is tried again on the next call (fail closed meanwhile: `checks` throws).
      this.botLoginRead.catch(() => {
        this.botLoginRead = null;
      });
    }
    return this.botLoginRead;
  }

  async setStatus(
    r: Repo,
    sha: string,
    context: string,
    state: 'pending' | 'success' | 'failure',
    description: string,
  ): Promise<void> {
    if (!isSha(sha)) throw new ForgeError('not-found', 'not a commit SHA');
    const kit = this.kit(r, 'status');
    await call('POST status', () =>
      kit.rest.repos.createCommitStatus({
        owner: r.owner,
        repo: r.name,
        sha,
        state,
        context,
        description: cut(description, TEXT_LIMITS.statusDescription),
      }),
    );
  }

  // ---- reviews, merge, comments ----

  async reviews(r: Repo, n: number): Promise<Review[]> {
    const kit = this.kit(r);
    // Review M3: conditional; `needsYou` reads every session pull request's reviews on each answer.
    const rows = await this.conditional.list<{
      id: number;
      user: { id: number; login?: unknown } | null;
      state: string;
      commit_id: string | null;
      body: string;
      submitted_at?: unknown;
      html_url?: unknown;
    }>(kit, 'GET reviews', 'GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
      owner: r.owner,
      repo: r.name,
      pull_number: n,
      per_page: 100,
    });
    const out: Review[] = [];
    for (const row of rows) {
      const m = mapReview({
        id: row.id,
        user: row.user ? { id: row.user.id, login: row.user.login } : null,
        state: row.state,
        commit_id: row.commit_id,
        body: row.body,
        submitted_at: row.submitted_at,
        html_url: row.html_url,
      });
      if (m) out.push(m);
    }
    return out;
  }

  async merge(r: Repo, n: number, expectHeadSha: string, title: string, message?: string): Promise<{ sha: string }> {
    const kit = this.kit(r, 'merge');
    const { data: pull } = await call('GET pull request', () =>
      kit.rest.pulls.get({ owner: r.owner, repo: r.name, pull_number: n }),
    );
    if (pull.state !== 'open' || pull.merged) throw new ForgeError('not-mergeable', 'pull request is not open');
    if (pull.head.sha !== expectHeadSha) throw new ForgeError('head-mismatch', 'head moved');
    try {
      const { data } = await kit.rest.pulls.merge({
        owner: r.owner,
        repo: r.name,
        pull_number: n,
        sha: expectHeadSha,
        merge_method: 'squash',
        commit_title: cut(title, TEXT_LIMITS.commitTitle),
        // Given: the squash body, whatever the repo's "default squash commit message" setting (a
        // take-back's `This reverts commit <sha>.` line must land). Absent: GitHub's default, as before.
        ...(message !== undefined ? { commit_message: cut(message, TEXT_LIMITS.body) } : {}),
      });
      if (!data.merged || !isSha(data.sha)) throw new ForgeError('not-mergeable', 'GitHub did not merge');
      return { sha: data.sha };
    } catch (e) {
      if (e instanceof ForgeError) throw e;
      const s = statusOf(e);
      // 409: the head is no longer `sha`. 405: not mergeable (rules, conflicts, state).
      if (s === 409) throw new ForgeError('head-mismatch', 'head moved');
      if (s === 405 || s === 422) throw new ForgeError('not-mergeable', 'GitHub refused the merge');
      throw toForgeError(e, 'PUT merge');
    }
  }

  async comment(r: Repo, n: number, body: string): Promise<void> {
    const kit = this.kit(r, 'pr');
    await call('POST comment', () =>
      kit.rest.issues.createComment({
        owner: r.owner,
        repo: r.name,
        issue_number: n,
        body: cut(body, TEXT_LIMITS.body),
      }),
    );
  }

  /**
   * plan-ofs WP7a (§7.4): closes an open pull request whose head is `expectHeadRef`, a `factory/**`
   * branch of this repository (never a fork's, never a person's branch), opened by the App (its bot
   * user); closed or merged: left as it is.
   */
  async closePR(r: Repo, n: number, expectHeadRef: string): Promise<void> {
    checkRepo(r);
    const kit = this.kit(r, 'pr');
    const { data } = await call('GET pull request', () =>
      kit.rest.pulls.get({ owner: r.owner, repo: r.name, pull_number: n }),
    );
    if (data.state !== 'open') return;
    const sameRepo = data.head.repo?.full_name?.toLowerCase() === `${r.owner}/${r.name}`.toLowerCase();
    if (!sameRepo || !isFactoryBranch(data.head.ref) || data.head.ref !== expectHeadRef) {
      throw new ForgeError('refused-branch', 'the App closes only pull requests from factory/**');
    }
    const author = data.user as { login?: unknown; type?: unknown } | null | undefined;
    if (author?.type !== 'Bot' || author.login !== (await this.botLogin())) {
      throw new ForgeError('refused-branch', 'the App closes only pull requests it opened');
    }
    await call('PATCH pull request', () =>
      kit.rest.pulls.update({ owner: r.owner, repo: r.name, pull_number: n, state: 'closed' }),
    );
  }

  /** Autonomy AU-4: a COMMENT review at `commitSha` (never APPROVE or REQUEST_CHANGES). */
  async postReview(r: Repo, n: number, i: { commitSha: string; body: string }): Promise<void> {
    const kit = this.kit(r, 'pr');
    await call('POST review', () =>
      kit.rest.pulls.createReview({
        owner: r.owner,
        repo: r.name,
        pull_number: n,
        commit_id: i.commitSha,
        body: cut(i.body, TEXT_LIMITS.body),
        event: 'COMMENT',
      }),
    );
  }

  /**
   * v0.3 §3.3 (request V3-11): the App's own comments on PR `n`, oldest first. GitHub marks a
   * comment written with an installation token with `performed_via_github_app`; only those of this
   * App (`appId`) count, so a person who pastes a stamp, or another App, never suppresses one.
   */
  async ownComments(r: Repo, n: number): Promise<string[]> {
    if (!Number.isSafeInteger(n) || n <= 0) throw new ForgeError('not-found', 'pull request not found');
    const kit = this.kit(r);
    const rows = await this.conditional.list<{
      body?: string | null;
      performed_via_github_app?: { id?: number | null } | null;
    }>(kit, 'GET comments', 'GET /repos/{owner}/{repo}/issues/{issue_number}/comments', {
      owner: r.owner,
      repo: r.name,
      issue_number: n,
      per_page: 100,
    });
    const out: string[] = [];
    for (const row of rows) {
      if (row.performed_via_github_app?.id !== this.o.appId) continue;
      if (typeof row.body === 'string') out.push(row.body);
    }
    return out;
  }

  // ---- identity, installation, rules ----

  /**
   * The device-flow check (plan §10, inv 13; review M1, m1). The token must come from the
   * identity-only client, which can do nothing but prove who signed in. Local first: the prefix
   * of that client's kind, sane characters. Then one `GET /user` with it, no retry. Refused when
   * no identity client is configured, when GitHub does not name the client (`x-oauth-client-id`
   * missing: fail closed), names another one (the factory App included), or reports any OAuth
   * scope. The token is never stored, logged or put into an error, and goes nowhere but `/user`.
   *
   * Sign-in audit SA-2: only GitHub's `401` (and the checks after a `200`) says the token is bad.
   * A rate limit (`429`, or `403` with a rate-limit signal) is `rate-limited`; an outage, a
   * timeout, a network failure or any other status is `unavailable`. Neither says anything about
   * the token, so callers refuse with a retryable fault and keep the sign-in (fail closed).
   */
  async verifyUserSession(
    userToken: string,
    o?: { client?: UserSessionClient },
  ): Promise<{ login: string; id: number }> {
    const bad = (): ForgeError => new ForgeError('bad-token', 'the user session was not accepted');
    const client = o?.client ?? 'identity';
    if (client === 'remote-door') return this.verifyRemoteDoorSession(userToken);
    if (client !== 'identity') throw bad();
    const identity = this.o.identityClient;
    if (identity === null) throw bad();
    if (typeof userToken !== 'string' || !TOKEN_RE.test(userToken)) throw bad();
    if (!this.o.userTokenPrefixes.some((p) => userToken.startsWith(p))) throw bad();
    let res: Awaited<ReturnType<Kit['rest']['users']['getAuthenticated']>>;
    try {
      res = await this.userKit.rest.users.getAuthenticated({ headers: { authorization: `token ${userToken}` } });
    } catch (e) {
      if (statusOf(e) === 401) throw bad();
      if (isHttpFailure(e) && isRateLimited(e))
        throw new ForgeError('rate-limited', 'GitHub: GET /user was rate limited');
      throw new ForgeError('unavailable', 'GitHub: GET /user failed');
    }
    const clientId = res.headers['x-oauth-client-id'];
    if (typeof clientId !== 'string' || clientId !== identity.clientId) throw bad();
    if (this.o.clientId !== null && clientId === this.o.clientId) throw bad();
    if (this.o.reviewClientId !== null && clientId === this.o.reviewClientId) throw bad();
    // An OAuth App token always names its scopes; the identity client is asked for none. A GitHub
    // App user token has no scopes (the header is absent or empty).
    const scopes = res.headers['x-oauth-scopes'];
    if (scopes !== undefined && (typeof scopes !== 'string' || scopes.trim() !== '')) throw bad();
    if (identity.kind === 'oauth-app' && scopes === undefined) throw bad();
    const { id, login } = res.data;
    if (!Number.isInteger(id) || id <= 0 || typeof login !== 'string' || login.length === 0) throw bad();
    return { login, id };
  }

  /**
   * Remote MCP door (spec 5.2): `verifyUserSession` asked for the remote door client by name. The
   * token must be a GitHub App user token (`ghu_`) of the configured remote door App. Local first:
   * the prefix, sane characters. Then one `GET /user` with it, no retry. Refused when no remote door
   * client is configured, when GitHub does not name the client (`x-oauth-client-id` missing: fail
   * closed), names another one (the identity client and the factory App included), or reports any
   * OAuth scope (`offline_access` too: GitHub has not been shown to report it on such a token, so it
   * is refused like any other until a live check shows otherwise). The token is never stored, logged
   * or put into an error, and goes nowhere but `/user`.
   *
   * As the identity path (sign-in audit SA-2): only GitHub's `401` (and the checks after a `200`)
   * says the token is bad. A rate limit is `rate-limited`; an outage, a timeout, a network failure
   * or any other status is `unavailable`. The door answers those `unavailable` and keeps the token
   * in its re-check lane, so a GitHub blip does not drop a token that passed.
   */
  private async verifyRemoteDoorSession(userToken: string): Promise<{ login: string; id: number }> {
    const bad = (): ForgeError => new ForgeError('bad-token', 'the user session was not accepted');
    const remoteDoor = this.o.remoteDoorClientId;
    if (remoteDoor === null) throw bad();
    if (typeof userToken !== 'string' || !TOKEN_RE.test(userToken)) throw bad();
    if (!userToken.startsWith(REMOTE_DOOR_TOKEN_PREFIX)) throw bad();
    let res: Awaited<ReturnType<Kit['rest']['users']['getAuthenticated']>>;
    try {
      res = await this.userKit.rest.users.getAuthenticated({ headers: { authorization: `token ${userToken}` } });
    } catch (e) {
      if (statusOf(e) === 401) throw bad();
      if (isHttpFailure(e) && isRateLimited(e))
        throw new ForgeError('rate-limited', 'GitHub: GET /user was rate limited');
      throw new ForgeError('unavailable', 'GitHub: GET /user failed');
    }
    const clientId = res.headers['x-oauth-client-id'];
    if (typeof clientId !== 'string' || clientId !== remoteDoor) throw bad();
    if (this.o.clientId !== null && clientId === this.o.clientId) throw bad();
    if (this.o.identityClient !== null && clientId === this.o.identityClient.clientId) throw bad();
    if (this.o.reviewClientId !== null && clientId === this.o.reviewClientId) throw bad();
    // A GitHub App user token has no scopes: the header is absent or empty.
    const scopes = res.headers['x-oauth-scopes'];
    if (scopes !== undefined && (typeof scopes !== 'string' || scopes.trim() !== '')) throw bad();
    const { id, login } = res.data;
    if (!Number.isInteger(id) || id <= 0 || typeof login !== 'string' || login.length === 0) throw bad();
    return { login, id };
  }

  /**
   * Console reviews (RV-4): the twin of `verifyUserSession` for the review client. The token must be
   * a GitHub App user token (`ghu_`) of the configured review App. Local first: the prefix, sane
   * characters. Then one `GET /user` with it, no retry, dropped after 30 s. Refused (`bad-token`) on any failure: when no
   * review client is configured (without a call), when GitHub does not name the client
   * (`x-oauth-client-id` missing: fail closed), names another one (the factory App, the identity
   * client and the remote door client included), or reports any OAuth scope. A review token is never
   * accepted as identity, and an identity token never as a review token. The token is never stored,
   * logged or put into an error, and goes nowhere but `/user` and `submitReview`'s one call.
   */
  async verifyReviewSession(reviewToken: string): Promise<{ login: string; id: number }> {
    const bad = (): ForgeError => new ForgeError('bad-token', 'the review session was not accepted');
    const review = this.o.reviewClientId;
    if (review === null) throw bad();
    if (!isReviewTokenShape(reviewToken)) throw bad();
    let res: Awaited<ReturnType<Kit['rest']['users']['getAuthenticated']>>;
    try {
      res = await this.userKit.rest.users.getAuthenticated({
        headers: { authorization: `token ${reviewToken}` },
        request: { signal: AbortSignal.timeout(REVIEW_CALL_TIMEOUT_MS) },
      });
    } catch {
      throw bad();
    }
    const clientId = res.headers['x-oauth-client-id'];
    if (typeof clientId !== 'string' || clientId !== review) throw bad();
    if (this.o.clientId !== null && clientId === this.o.clientId) throw bad();
    if (this.o.identityClient !== null && clientId === this.o.identityClient.clientId) throw bad();
    if (this.o.remoteDoorClientId !== null && clientId === this.o.remoteDoorClientId) throw bad();
    // A GitHub App user token has no scopes: the header is absent or empty.
    const scopes = res.headers['x-oauth-scopes'];
    if (scopes !== undefined && (typeof scopes !== 'string' || scopes.trim() !== '')) throw bad();
    const { id, login } = res.data;
    if (!Number.isInteger(id) || id <= 0 || typeof login !== 'string' || login.length === 0) throw bad();
    return { login, id };
  }

  /**
   * Console reviews (RV-4): `POST /repos/{o}/{r}/pulls/{n}/reviews` with the person's review token,
   * `commit_id` = `i.commitSha` and `event` APPROVE or REQUEST_CHANGES, once (no retry, no
   * throttling queue holding the token, dropped after 30 s). The note is sent as written: never cut (it goes out under
   * the person's name), refused when over GitHub's limit. Before it, one read of the pull request with
   * the App's own token: missing is `not-found`, not open is `review-rejected`; so a later 404 on the
   * person's call means their review App cannot see the repository (`not-accessible`, as a 403
   * "Resource not accessible by integration" does on a public one). GitHub's 422 (a commit not in the
   * pull request, the person's own pull request, a request for changes without a note) is
   * `review-rejected`. The error never holds the token, the note or GitHub's message.
   */
  async submitReview(r: Repo, n: number, i: ReviewSubmission): Promise<{ id: number; url: string }> {
    checkRepo(r);
    const bad = (): ForgeError => new ForgeError('bad-token', 'the review session was not accepted');
    const rejected = (): ForgeError => new ForgeError('review-rejected', 'GitHub: the review was refused');
    if (this.o.reviewClientId === null || !isReviewTokenShape(i.token)) throw bad();
    if (!Number.isSafeInteger(n) || n <= 0) throw new ForgeError('not-found', 'pull request not found');
    if (i.event !== 'APPROVE' && i.event !== 'REQUEST_CHANGES') throw rejected();
    if (!isSha(i.commitSha)) throw rejected();
    const body = i.body ?? '';
    if (typeof body !== 'string' || body.length > TEXT_LIMITS.body) throw rejected();
    if (i.event === 'REQUEST_CHANGES' && body.trim() === '') throw rejected();
    const kit = this.kit(r);
    const { data: pull } = await call('GET pull request', () =>
      kit.rest.pulls.get({ owner: r.owner, repo: r.name, pull_number: n }),
    );
    if (pull.state !== 'open' || pull.merged) throw rejected();
    let data: { id?: unknown; html_url?: unknown };
    try {
      ({ data } = await this.userKit.request('POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
        owner: r.owner,
        repo: r.name,
        pull_number: n,
        commit_id: i.commitSha,
        event: i.event,
        ...(body !== '' ? { body } : {}),
        headers: { authorization: `token ${i.token}` },
        request: { signal: AbortSignal.timeout(REVIEW_CALL_TIMEOUT_MS) },
      }));
    } catch (e) {
      // Fixed text only: Octokit's error holds the request, with the token and the note.
      throw reviewFailure(e);
    }
    const url = httpsUrl(data.html_url);
    if (typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id <= 0 || url === null) {
      throw new ForgeError('unavailable', 'GitHub: POST review answered off its shape');
    }
    return { id: data.id, url };
  }

  async installation(r: Repo): Promise<{ permissions: Record<string, string>; ownerId: number; private: boolean }> {
    checkRepo(r);
    const { data: inst } = await call('GET installation', () =>
      this.auth.appKit.rest.apps.getRepoInstallation({ owner: r.owner, repo: r.name }),
    );
    const kit = this.kit(r);
    // Conditional: the tracker's privacy guard asks before every poll, and the answer is as fresh.
    const repo = await this.conditional.one<{ owner: { id: number }; private: boolean }>(
      kit,
      'GET repository',
      'GET /repos/{owner}/{repo}',
      { owner: r.owner, repo: r.name },
    );
    const permissions: Record<string, string> = {};
    for (const [k, v] of Object.entries(inst.permissions ?? {})) if (typeof v === 'string') permissions[k] = v;
    return { permissions, ownerId: repo.owner.id, private: repo.private };
  }

  async branchRules(r: Repo, branch: string): Promise<BranchRules> {
    if (!isValidBranchName(branch)) throw new ForgeError('not-found', 'not a branch name');
    const kit = this.kit(r);
    // These reads are conditional: the review poller asks on every tick before an automatic merge.
    const rules = await this.conditional.list<{
      type: string;
      ruleset_id?: number;
      parameters?: Record<string, unknown>;
    }>(kit, 'GET branch rules', 'GET /repos/{owner}/{repo}/rules/branches/{branch}', {
      owner: r.owner,
      repo: r.name,
      branch,
      per_page: 100,
    });
    const ids = new Set<number>();
    for (const rule of rules)
      if (rule.type === 'pull_request' && typeof rule.ruleset_id === 'number') ids.add(rule.ruleset_id);
    const bypass = new Map<number, BypassView>();
    for (const id of ids) bypass.set(id, await this.bypassView(r, id));
    const mapped = mapBranchRules(
      rules.map((x) => ({ type: x.type, ruleset_id: x.ruleset_id, parameters: x.parameters })),
      bypass,
    );
    // Decision 75: rulesets answered both blocks; otherwise classic branch protection may hold them.
    if (mapped.blocksForcePush === true && mapped.blocksDeletion === true) return mapped;
    return withClassicBlocks(mapped, classicBlocks(await this.classicProtection(r, branch)));
  }

  /**
   * Classic branch protection's force-push and deletion settings. `none`: the branch is missing or
   * not protected. `unreadable`: protected, but the settings are not shown to the App (they need
   * Administration read, which the App does not hold). Any other failure throws.
   */
  private async classicProtection(r: Repo, branch: string): Promise<ClassicProtectionLike | 'none' | 'unreadable'> {
    const kit = this.kit(r);
    let isProtected: boolean;
    try {
      const data = await this.conditional.one<{ protected?: boolean }>(
        kit,
        'GET branch',
        'GET /repos/{owner}/{repo}/branches/{branch}',
        { owner: r.owner, repo: r.name, branch },
        { rawErrors: true },
      );
      isProtected = data.protected === true;
    } catch (e) {
      if (statusOf(e) === 404) return 'none';
      throw toForgeError(e, 'GET branch');
    }
    if (!isProtected) return 'none';
    try {
      return await this.conditional.one<ClassicProtectionLike>(
        kit,
        'GET branch protection',
        'GET /repos/{owner}/{repo}/branches/{branch}/protection',
        { owner: r.owner, repo: r.name, branch },
        { rawErrors: true },
      );
    } catch (e) {
      const s = statusOf(e);
      if (s === 403 || s === 404) return 'unreadable';
      throw toForgeError(e, 'GET branch protection');
    }
  }

  /** `current_user_can_bypass` of one ruleset as the App sees it; undefined when GitHub does not say. */
  private async bypassView(r: Repo, id: number): Promise<BypassView> {
    const kit = this.kit(r);
    try {
      const data = await this.conditional.one<{ current_user_can_bypass?: unknown }>(
        kit,
        'GET ruleset',
        'GET /repos/{owner}/{repo}/rulesets/{ruleset_id}',
        { owner: r.owner, repo: r.name, ruleset_id: id, includes_parents: true },
        { rawErrors: true },
      );
      const v = data.current_user_can_bypass;
      return v === 'always' || v === 'pull_requests_only' || v === 'never' || v === 'exempt' ? v : undefined;
    } catch (e) {
      const s = statusOf(e);
      if (s === 403 || s === 404) return undefined;
      throw toForgeError(e, 'GET ruleset');
    }
  }

  /**
   * Tries to create `refs/heads/<ref>` at the default head as the App (CI credential check, rule 3).
   * `refused` only on GitHub's refusal (403, or 422 naming a rule); any other failure throws, so a
   * broken probe never reads as a pass. A created ref is deleted again.
   */
  async probeRefCreate(r: Repo, ref: string): Promise<'refused' | 'created'> {
    if (isFactoryBranch(ref)) return 'refused';
    if (!isValidBranchName(ref)) throw new ForgeError('not-found', 'not a branch name');
    const { sha } = await this.defaultBranch(r);
    // A write token, as a real push would have: a read token's refusal would prove nothing.
    const kit = this.kit(r, 'push');
    try {
      await kit.rest.git.createRef({ owner: r.owner, repo: r.name, ref: `refs/heads/${ref}`, sha });
    } catch (e) {
      const s = statusOf(e);
      const msg = githubMessage(e);
      if (s === 403 && !/rate limit/i.test(msg)) return 'refused';
      if (s === 422 && /rule|restrict|protect|cannot create/i.test(msg) && !/already exists/i.test(msg))
        return 'refused';
      // GitHub's REST API answers a ruleset-blocked creation with a bare 422 "Reference update
      // failed" (seen on the first real install, 2026-12-04). That text alone proves nothing, so it
      // counts as refused only when GitHub's own rules for the probe branch include `creation`.
      if (s === 422 && /reference update failed/i.test(msg) && (await this.creationRuled(r, ref))) return 'refused';
      throw toForgeError(e, 'POST ref (probe)');
    }
    try {
      await kit.rest.git.deleteRef({ owner: r.owner, repo: r.name, ref: `heads/${ref}` });
    } catch {
      // The answer stands; a leftover probe ref is visible in the branch list.
    }
    return 'created';
  }

  /** True when an active ruleset's `creation` rule applies to `branch` (any read failure: false). */
  private async creationRuled(r: Repo, branch: string): Promise<boolean> {
    try {
      const kit = this.kit(r);
      const rules = await kit.paginate(kit.rest.repos.getBranchRules, {
        owner: r.owner,
        repo: r.name,
        branch,
        per_page: 100,
      });
      return rules.some((x) => x.type === 'creation');
    } catch {
      return false;
    }
  }

  // ---- v0.8 (plan-v0.8 §5): the five reads. Each throws `ForgeError` on any failure, never a
  // partial or empty answer for "unknown": callers read a throw as the worst case (no level, nobody
  // named, no event). The App's three v0.8 permissions (members read, security alerts read; issues
  // is the tracker's) are asked for only by the read that needs them. ----

  /**
   * The organisation's members and the teams named in `only`, child teams' members included
   * (GitHub lists them with the parent). An unknown slug, or one that is not a slug, is absent.
   * Read with the organisation's members-only token.
   */
  async teams(org: string, only: readonly string[]): Promise<OrgRoster> {
    checkOrg(org);
    const kit = this.auth.orgKit(org);
    const members = memberIds(
      await this.conditional.list<unknown>(kit, 'GET org members', 'GET /orgs/{org}/members', { org, per_page: 100 }),
      'org members',
    );
    const slugs = [...new Set(only.filter(isTeamSlug).map((s) => s.toLowerCase()))].sort();
    const teams: ForgeTeam[] = [];
    for (const slug of slugs) {
      let rows: unknown[];
      try {
        rows = await this.conditional.list<unknown>(
          kit,
          'GET team members',
          'GET /orgs/{org}/teams/{team_slug}/members',
          { org, team_slug: slug, per_page: 100 },
          { rawErrors: true },
        );
      } catch (e) {
        if (statusOf(e) === 404) continue;
        throw toForgeError(e, 'GET team members');
      }
      // v0.8 security review 9: GitHub lists a team's members with every child team's members, so a
      // child of a Ship team would silently hold Ship. A level is held by direct members only: the
      // child teams' members are taken out (a person both direct and in a child loses it: fail closed).
      const children = await this.conditional.list<unknown>(
        kit,
        'GET child teams',
        'GET /orgs/{org}/teams/{team_slug}/teams',
        { org, team_slug: slug, per_page: 100 },
      );
      const inChildren = new Set<number>();
      for (const child of children) {
        const childSlug = (child as { slug?: unknown }).slug;
        if (typeof childSlug !== 'string' || !isTeamSlug(childSlug)) {
          throw new ForgeError('unavailable', 'child team answer out of shape');
        }
        const childRows = await this.conditional.list<unknown>(
          kit,
          'GET team members',
          'GET /orgs/{org}/teams/{team_slug}/members',
          { org, team_slug: childSlug.toLowerCase(), per_page: 100 },
        );
        for (const id of memberIds(childRows, 'team members')) inChildren.add(id);
      }
      teams.push({ slug, memberIds: memberIds(rows, 'team members').filter((id) => !inChildren.has(id)) });
    }
    return roster(org, members, teams);
  }

  /**
   * The raw `CODEOWNERS` at `ref` (a commit SHA or a branch), in GitHub's order, read from the
   * mirror. Null when no file exists, or when the first one found is larger than GitHub reads (it
   * then names nobody). An unknown ref throws `not-found`.
   */
  async codeowners(r: Repo, ref: string): Promise<string | null> {
    checkRepo(r);
    let sha: string;
    if (isSha(ref)) sha = ref;
    else if (isValidBranchName(ref)) {
      const at = await this.refSha(r, ref);
      if (!at) throw new ForgeError('not-found', 'no such branch');
      sha = at;
    } else throw new ForgeError('not-found', 'not a commit SHA or branch name');
    const gitDir = await this.mirrorWith(r, sha);
    for (const p of CODEOWNERS_PATHS) {
      const res = await git(['cat-file', 'blob', `${sha}:${p}`], { gitDir, check: false });
      if (res.code !== 0) continue;
      return res.stdoutBuffer.length > CODEOWNERS_MAX_BYTES ? null : res.stdoutBuffer.toString('utf8');
    }
    return null;
  }

  /** Review events by persons on pull request `n`: reviews, review comments, conversation comments. */
  async reviewEvents(r: Repo, n: number): Promise<ForgeReviewEvent[]> {
    if (!Number.isSafeInteger(n) || n <= 0) throw new ForgeError('not-found', 'pull request not found');
    const kit = this.kit(r);
    const base = { owner: r.owner, repo: r.name, per_page: 100 };
    const c = this.conditional;
    const reviews = await c.list<unknown>(kit, 'GET reviews', 'GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
      ...base,
      pull_number: n,
    });
    const reviewComments = await c.list<unknown>(
      kit,
      'GET review comments',
      'GET /repos/{owner}/{repo}/pulls/{pull_number}/comments',
      { ...base, pull_number: n },
    );
    const issueComments = await c.list<unknown>(
      kit,
      'GET comments',
      'GET /repos/{owner}/{repo}/issues/{issue_number}/comments',
      { ...base, issue_number: n },
    );
    return reviewEventsOf({ reviews, reviewComments, issueComments });
  }

  /**
   * `sre`'s poll (plan 3.6): completed check runs since `since` on the newest `EVENT_COMMITS`
   * commits of the default branch (read from the mirror), and pull requests updated since `since`
   * (newest `EVENT_PULL_PAGES` pages), oldest first. Every read is conditional.
   */
  async events(r: Repo, since: Date): Promise<ForgeEvent[]> {
    if (!(since instanceof Date) || Number.isNaN(since.getTime())) throw new ForgeError('not-found', 'not a time');
    const kit = this.kit(r);
    const { name: branch, sha: head } = await this.defaultBranch(r);
    const gitDir = await this.mirrorWith(r, head);
    const log = await git(['rev-list', `--max-count=${EVENT_COMMITS}`, head], { gitDir, check: false });
    if (log.code !== 0) throw new ForgeError('unavailable', 'GitHub: the default branch could not be read');
    const timed: { at: number; seq: number; event: ForgeEvent }[] = [];
    const seen = new Set<number>();
    for (const sha of log.stdout.split('\n').filter(isSha)) {
      const runs = await this.conditional.list<unknown>(
        kit,
        'GET check runs',
        'GET /repos/{owner}/{repo}/commits/{ref}/check-runs',
        { owner: r.owner, repo: r.name, ref: sha, filter: 'latest', per_page: 100 },
        { items: checkRunsOf },
      );
      for (const row of runs) {
        const e = checkEventOf(r, branch, row, since);
        if (!e || seen.has(e.checkRunId)) continue;
        seen.add(e.checkRunId);
        timed.push({ at: e.completedAt.getTime(), seq: timed.length, event: e });
      }
    }
    const pulls = await this.conditional.list<unknown>(
      kit,
      'GET pull requests',
      'GET /repos/{owner}/{repo}/pulls',
      { owner: r.owner, repo: r.name, state: 'all', sort: 'updated', direction: 'desc', per_page: 100 },
      { maxPages: EVENT_PULL_PAGES },
    );
    for (const row of pulls) {
      const at = isoTime((row as { updated_at?: unknown } | null)?.updated_at);
      if (at === null) throw malformed('pull requests');
      if (at.getTime() < since.getTime()) continue;
      const n = (row as { number?: unknown }).number;
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) throw malformed('pull requests');
      const files = await this.conditional.list<unknown>(
        kit,
        'GET pull request files',
        'GET /repos/{owner}/{repo}/pulls/{pull_number}/files',
        { owner: r.owner, repo: r.name, pull_number: n, per_page: 100 },
        { maxPages: PULL_FILES_MAX / 100 },
      );
      const { event, updatedAt } = pullEventOf(r, row, files);
      timed.push({ at: updatedAt.getTime(), seq: timed.length, event });
    }
    return timed.sort((a, b) => a.at - b.at || a.seq - b.seq).map((t) => t.event);
  }

  /**
   * v0.8 agentic defence (plan-v0.8-security §4; DW-1's fallback): the lockfiles at `ref` (a commit
   * SHA or a branch), read from the mirror's tree (`git ls-tree`, no REST call past the ref), kept by
   * `lockfilesOf` (`LOCKFILE_TABLE` base names, `LOCKFILE_MAX_DEPTH`). An unknown ref is
   * `not-found`; a tree the mirror cannot list is `unavailable` (the watch shows "not watched").
   */
  async lockfiles(r: Repo, ref: string): Promise<LockfileRef[]> {
    return lockfilesOf(await this.treePaths(r, ref));
  }

  /**
   * Security review 9 (beside `Forge.lockfiles`, request defence-fix §3): the lockfiles at `ref` the
   * watch cannot read (`unwatchedLockfilesOf`: a table name too deep, a lockfile no scanner reads),
   * so each is shown as "not watched". Same reads and errors as `lockfiles`.
   */
  async unwatchedLockfiles(r: Repo, ref: string): Promise<string[]> {
    return unwatchedLockfilesOf(await this.treePaths(r, ref));
  }

  /** Every path of the tree at `ref` (a commit SHA or a branch), from the mirror. */
  private async treePaths(r: Repo, ref: string): Promise<string[]> {
    checkRepo(r);
    let sha: string;
    if (isSha(ref)) sha = ref;
    else if (isValidBranchName(ref)) {
      const at = await this.refSha(r, ref);
      if (!at) throw new ForgeError('not-found', 'no such branch');
      sha = at;
    } else throw new ForgeError('not-found', 'not a commit SHA or branch name');
    const gitDir = await this.mirrorWith(r, sha);
    const res = await git(['ls-tree', '-r', '-z', '--full-tree', '--name-only', sha], { gitDir, check: false });
    if (res.code !== 0) throw new ForgeError('unavailable', 'GitHub: the tree could not be listed');
    return res.stdoutBuffer.toString('utf8').split('\0');
  }

  /** Open Dependabot alerts, read with a token that holds the alerts permission only. */
  async advisories(r: Repo): Promise<ForgeAdvisory[]> {
    const kit = this.kit(r, 'alerts');
    const rows = await this.conditional.list<unknown>(
      kit,
      'GET alerts',
      'GET /repos/{owner}/{repo}/dependabot/alerts',
      {
        owner: r.owner,
        repo: r.name,
        state: 'open',
        per_page: 100,
      },
    );
    return rows.map((row) => advisoryOf(r, row));
  }

  /**
   * v0.8 (decision 60): the user's permission on `r`. GitHub names the collaborator by login, so
   * the ID is resolved first (`GET /user/{id}`) and the answer's `user.id` must be that ID again (a
   * renamed login never answers for someone else). An unknown user is `none`; an answer off its
   * shape throws (fail closed). Both reads are conditional: a level is asked for on every poll.
   *
   * GitHub sign-in, plan item 5: `roleName` from the same answer's `user.permissions` booleans
   * (`roleOfBooleans`). A public repository answers `pull` for any account (spike §1), so a bare
   * `read` stands only when `GET /repos/{o}/{r}/collaborators/{login}` answers 204; a 404 is `null`,
   * and any other answer throws: a check that failed says nothing about the person.
   * A role above `read` needs no check: being public can only make an account look like a reader.
   */
  async permission(r: Repo, userId: number): Promise<RepoAccess> {
    checkRepo(r);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new ForgeError('not-found', 'not a user ID');
    const none: RepoAccess = { permission: 'none', roleName: null };
    const kit = this.kit(r);
    let login: unknown;
    try {
      const data = await this.roleRead((request) =>
        this.conditional.one<{ id?: unknown; login?: unknown }>(
          kit,
          'GET user',
          'GET /user/{account_id}',
          { account_id: userId },
          { rawErrors: true, request },
        ),
      );
      if (data.id !== userId) throw malformed('user');
      login = data.login;
    } catch (e) {
      if (statusOf(e) === 404) return none;
      throw toForgeError(e, 'GET user');
    }
    if (!isPersonLogin(login)) throw malformed('user');
    let data: { permission?: unknown; user?: { id?: unknown; permissions?: unknown } | null };
    try {
      data = await this.roleRead((request) =>
        this.conditional.one<typeof data>(
          kit,
          'GET permission',
          'GET /repos/{owner}/{repo}/collaborators/{username}/permission',
          { owner: r.owner, repo: r.name, username: login as string },
          { rawErrors: true, request },
        ),
      );
    } catch (e) {
      // Never `none`: GitHub answers 200 with `none` for a person with no role. A 404 is a repository
      // the App cannot see, or a login that is no user here (gone since the read above, or `Copilot`).
      throw toForgeError(e, 'GET permission');
    }
    if (data.user?.id !== userId) throw malformed('permission');
    const permission = permissionOf(data.permission);
    if (permission === 'none') return none;
    let roleName = roleOfBooleans(data.user?.permissions);
    if (roleName === 'read' && !(await this.isCollaborator(kit, r, login))) roleName = null;
    return { permission, roleName };
  }

  /**
   * `GET /repos/{o}/{r}/collaborators/{login}`: true on 204, false on 404 (not a collaborator: on a
   * public repository, someone who reads only because it is public). Anything else throws.
   */
  private async isCollaborator(kit: Kit, r: Repo, login: string): Promise<boolean> {
    try {
      const { status } = await this.roleRead((request) =>
        kit.request('GET /repos/{owner}/{repo}/collaborators/{username}', {
          owner: r.owner,
          repo: r.name,
          username: login,
          request,
        }),
      );
      if (status !== 204) throw malformed('collaborator');
      return true;
    } catch (e) {
      if (statusOf(e) === 404) return false;
      throw toForgeError(e, 'GET collaborator');
    }
  }

  /**
   * Spec SA §4.2: `GET /repos/{o}/{r}/collaborators?affiliation=all&per_page=100` with the App's
   * installation token (metadata read). Every page is conditional, so an unchanged list costs no
   * rate limit; reading stops at `COLLABORATORS_LIMIT` people (three pages of 100) and `more` says
   * GitHub holds more. GitHub lists real collaborators only, so on a public repository an account
   * that merely reads it is not here. Any failure or a row off its shape throws (`collaboratorsOf`).
   */
  async collaborators(r: Repo): Promise<Collaborators> {
    checkRepo(r);
    const { items, more } = await this.conditional.listUpTo(
      this.kit(r),
      'GET collaborators',
      'GET /repos/{owner}/{repo}/collaborators',
      { owner: r.owner, repo: r.name, affiliation: 'all', per_page: 100 },
      { max: COLLABORATORS_LIMIT, key: (c) => c.id, items: collaboratorsOf },
    );
    return { people: items, more };
  }

  /**
   * v1.x ASK (spike ASK-S1): `GET /repos/{o}/{r}/collaborators/{login}/permission`. True only for a
   * read role or higher *and* the answering user's numeric ID equal to `user.id`. A 404 (no such
   * user) is false; any other failure throws `unavailable` (fail closed). Never cached.
   */
  async canRead(r: Repo, user: { login: string; id: number }): Promise<boolean> {
    checkRepo(r);
    if (!GITHUB_LOGIN_RE.test(user.login) || !Number.isSafeInteger(user.id) || user.id <= 0) return false;
    const kit = this.kit(r);
    let data: unknown;
    try {
      ({ data } = await kit.request('GET /repos/{owner}/{repo}/collaborators/{username}/permission', {
        owner: r.owner,
        repo: r.name,
        username: user.login,
      }));
    } catch (e) {
      if (statusOf(e) === 404) return false;
      throw new ForgeError('unavailable', 'GET collaborator permission');
    }
    const d = data as { permission?: unknown; role_name?: unknown; user?: { id?: unknown } | null };
    if (d.user?.id !== user.id) return false;
    const role = typeof d.role_name === 'string' ? d.role_name : d.permission;
    return typeof role === 'string' && READ_ROLES.has(role);
  }
}

/** GitHub logins: letters, digits and single hyphens, at most 39 characters. */
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** Roles (and legacy permissions) that may read a repository. */
const READ_ROLES: ReadonlySet<string> = new Set(['read', 'triage', 'write', 'maintain', 'admin']);

export function createGitHubForge(options: GitHubForgeOptions): Forge {
  return new GitHubForge(options);
}
