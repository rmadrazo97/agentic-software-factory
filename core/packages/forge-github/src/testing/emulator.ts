// Test only: a GitHub emulator for the nock fixtures. REST calls to the API base are intercepted
// by nock and answered from state: a bare origin repo per repository (served over smart HTTP by
// `git-http.ts`), pull requests, reviews, statuses, check runs, activity and the shipped
// rulesets. It checks auth the way GitHub does: an RS256 App JWT on App routes, an installation
// token scoped to the repository on repository routes, a user token on `/user`. Response bodies
// follow GitHub's REST shapes for the fields the adapter reads.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo } from '@asf/seams';
import { commitFiles, git, revParse } from '@asf/seams';
import nock from 'nock';
import { type GitHttpServer, type RefChange, startGitHttpServer } from './git-http.js';
import { type Actor, bypassFor, loadShippedRulesets, type Ruleset, rulesetApplies } from './rulesets.js';

export const API = 'https://api.github.com';

type Json = unknown;
type Reply = [number, Json?, Record<string, string>?];

interface Ctx {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}

interface EPr {
  number: number;
  id: number;
  head: string;
  base: string;
  title: string;
  body: string;
  authorId: number;
  state: 'open' | 'closed';
  merged: boolean;
  mergedAt: string | null;
  /** Item 3b: the merge's own commit (null: not merged). */
  mergeSha: string | null;
  frozenHead: string | null;
  draft: boolean;
  /** `updated_at`: moved forward whenever the pull request's state changes (read lazily). */
  touched: { hash: string; at: string } | null;
  /** v0.8 tests: a fixed `updated_at` that no change moves. */
  updatedAtPinned: string | null;
  /** plan-ofs WP7a tests: the head's repository when it is a fork (absent: this repository). */
  headRepo?: string;
}

interface EReview {
  id: number;
  authorId: number;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';
  commitId: string;
  body: string;
  /** `submitted_at`; null for a pending review. */
  at: string | null;
}

interface EActivity {
  id: number;
  ref: string;
  before: string;
  after: string;
  type: string;
  actorId: number;
  at: string;
}

interface EComment {
  id: number;
  authorId: number;
  /** The App that wrote it (an installation token), or null for a user. */
  appId: number | null;
  body: string;
  at: string;
}

/** Item 3b: one annotation on a check run; `title` empty when the tool wrote none, as GitHub gives it. */
export interface EAnnotation {
  path: string;
  line: number | null;
  level: 'notice' | 'warning' | 'failure';
  title: string;
  message: string;
}

interface ERepo {
  repo: Repo;
  id: number;
  dir: string;
  origin: string;
  private: boolean;
  ownerId: number;
  defaultBranch: string;
  installationId: number;
  prs: Map<number, EPr>;
  reviews: Map<number, EReview[]>;
  comments: Map<number, EComment[]>;
  /** S-L6: `creator` as GitHub reports it (the App's bot user for the App's own statuses). */
  statuses: {
    id: number;
    sha: string;
    context: string;
    state: string;
    description: string;
    creator: { id: number; login: string; type: string };
  }[];
  /** S-L6: `appId` is the App that created the run (GitHub Actions' by default). */
  checkRuns: {
    id: number;
    sha: string;
    name: string;
    status: string;
    conclusion: string | null;
    completedAt: string | null;
    appId: number;
    annotations: EAnnotation[];
  }[];
  activity: EActivity[];
  /** v0.8: pull request review comments (`/pulls/{n}/comments`). */
  reviewComments: Map<number, { id: number; authorId: number; at: string; bot: boolean }[]>;
  /** v0.8: Dependabot alerts, as GitHub's REST answer holds them (raw). */
  alerts: Record<string, unknown>[];
  rulesets: Ruleset[];
  /** Decision 75: classic branch protection by branch name (absent: the branch is not protected). */
  protection: Map<string, ClassicProtection>;
  /** v0.8 (decision 60): scripted permissions by user ID; unscripted, the owner is admin. */
  permissions: Map<number, string>;
}

/** Classic branch protection's two settings decision 75 reads (GitHub's `allow_*.enabled`). */
export interface ClassicProtection {
  allowForcePushes: boolean;
  allowDeletions: boolean;
}

/** v0.8: an organisation the App is installed on, with members and teams (child teams by `parent`). */
interface EOrg {
  org: string;
  id: number;
  installationId: number;
  members: number[];
  teams: { slug: string; memberIds: number[]; parent: string | null }[];
}

interface EUser {
  login: string;
  id: number;
  /** The OAuth client GitHub names for this user's token (`x-oauth-client-id`); null: no header. */
  clientId: string | null;
  /** `x-oauth-scopes` for this token; null: no header. */
  scopes: string | null;
  /** Repository role ID on every repo (5 = admin), for ruleset bypass. */
  roleId: number | null;
}

export interface EmulatorOptions {
  appId?: number;
  /** The App's bot user (author of the App's PRs and pushes). */
  botId?: number;
  /** S-L6: the App's slug (`GET /app`); its bot user's login is `<slug>[bot]`. */
  appSlug?: string;
  /** The factory App's client ID. */
  clientId?: string;
  /** The identity-only client the device flow runs against (user tokens name it by default). */
  identityClientId?: string;
  /** Largest page GitHub returns; small values force the adapter to paginate. */
  pageSize?: number;
  /** Largest page of the collaborator list (spec SA §4.2; default `pageSize`): the adapter reads at most three pages. */
  collaboratorsPageSize?: number;
}

export interface Fault {
  method: string;
  path: RegExp;
  status: number;
  body?: Json;
  headers?: Record<string, string>;
  times: number;
}

const ZERO = '0000000000000000000000000000000000000000';

/** GitHub's legacy `permission` field for a role (`maintain` reads `write`, `triage` reads `read`). */
const LEGACY_PERMISSION: Readonly<Record<string, string>> = { maintain: 'write', triage: 'read' };

/** GitHub's `user.permissions` booleans for a role; a name it does not know grants nothing. */
function rolePermissions(role: string): Record<string, boolean> {
  const order = ['read', 'triage', 'write', 'maintain', 'admin'];
  const at = order.indexOf(role);
  const has = (r: string) => at >= 0 && at >= order.indexOf(r);
  return {
    admin: has('admin'),
    maintain: has('maintain'),
    push: has('write'),
    triage: has('triage'),
    pull: has('read'),
  };
}

/** S-L6: GitHub Actions' App and bot user (who writes a workflow's statuses and check runs). */
const GITHUB_ACTIONS_APP_ID = 15368;
const ACTIONS_BOT = { id: 41898282, login: 'github-actions[bot]', type: 'Bot' } as const;

const PRE_RECEIVE = `#!/bin/sh
# Emulates the shipped rulesets for the App: it may write only refs/heads/factory/**.
while read -r old new ref; do
  case "$ref" in
    refs/heads/factory/?*) ;;
    *) echo "Repository rule violations found for $ref" >&2; exit 1 ;;
  esac
done
`;

export class GitHubEmulator {
  readonly appId: number;
  readonly botId: number;
  readonly appSlug: string;
  readonly clientId: string;
  readonly identityClientId: string;
  readonly privateKey: string;
  private readonly publicKey: ReturnType<typeof createPublicKey>;
  private readonly pageSize: number;
  private readonly collaboratorsPageSize: number;
  private root = '';
  private gitServer: GitHttpServer | null = null;
  private readonly repos = new Map<string, ERepo>();
  private readonly users = new Map<string, EUser>();
  private readonly usersById = new Map<number, EUser>();
  private readonly tokens = new Map<
    string,
    { installationId: number; repositories: string[] | null; permissions: Record<string, string>; expires: number }
  >();
  private readonly installations = new Map<number, { accountId: number; permissions: Record<string, string> }>();
  private readonly faults: Fault[] = [];
  private nextId = 1000;
  private nextPr = 1;
  private readonly orgs = new Map<string, EOrg>();
  /** The last `updated_at` handed out, in ms: each change gets a later one. */
  private clockMs = 0;
  /** Every REST call: method, path, auth kind. */
  readonly calls: {
    method: string;
    path: string;
    /** The query string, without its `?` (empty when none). */
    query: string;
    auth: 'jwt' | 'installation' | 'user' | 'none' | 'bad';
    /** Review M3: the answer's status; 304 (not modified) costs no rate limit on GitHub. */
    status?: number;
  }[] = [];
  /** The body of every merge call (`PUT .../pulls/{n}/merge`), as sent. */
  readonly mergeBodies: Record<string, unknown>[] = [];
  /** Tokens minted for installations (tests check they never appear in errors). */
  readonly minted: string[] = [];
  /** The `repositories` each minted token was scoped to (null: the whole installation). */
  readonly mintedScopes: (string[] | null)[] = [];
  /** The permissions each minted token carries. */
  readonly mintedPermissions: Record<string, string>[] = [];
  /** Installation-token calls refused for a missing permission: `<method> <path> <permission>`. */
  readonly permissionRefusals: string[] = [];
  /**
   * Console reviews (RV-4): the review Apps (by client ID) installed on each repo (`installReviewApp`).
   * A user token of any other client cannot post a review there.
   */
  private readonly reviewApps = new Map<string, Set<string>>();
  /** Console reviews (RV-4): the body of every `POST .../pulls/{n}/reviews` with a user token, as sent. */
  readonly reviewPosts: Record<string, unknown>[] = [];

  constructor(o: EmulatorOptions = {}) {
    this.appId = o.appId ?? 4242;
    this.botId = o.botId ?? 900_001;
    this.appSlug = o.appSlug ?? 'asf-factory';
    this.clientId = o.clientId ?? 'Iv23liEMULATOR';
    this.identityClientId = o.identityClientId ?? 'Iv23liIDENTITY';
    this.pageSize = o.pageSize ?? 100;
    this.collaboratorsPageSize = o.collaboratorsPageSize ?? this.pageSize;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.privateKey = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    this.publicKey = createPublicKey(publicKey.export({ type: 'spki', format: 'pem' }));
  }

  get gitUrl(): string {
    if (!this.gitServer) throw new Error('emulator not started');
    return this.gitServer.url;
  }

  /** #4: the git endpoint serves only advertised objects (protocol v0), refusing a fetch by SHA of anything else. */
  setAdvertisedOnly(on: boolean): void {
    if (!this.gitServer) throw new Error('emulator not started');
    this.gitServer.advertisedOnly = on;
  }

  get gitLog(): GitHttpServer['log'] {
    return this.gitServer?.log ?? [];
  }

  async start(): Promise<void> {
    this.root = await mkdtemp(join(tmpdir(), 'asf-gh-emu-'));
    this.gitServer = await startGitHttpServer({
      root: this.root,
      authorize: (repo, token, write) => this.gitActor(repo, token, write),
      onPush: (repo, actorId, changes) => this.recordPush(repo, actorId, changes),
    });
    nock.disableNetConnect();
    const scope = nock(API).persist();
    for (const m of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
      // nock 15 calls a one-argument reply function with the fetch `Request` (two arguments would
      // make it a callback-style function).
      scope.intercept(/.*/, m).reply(async (req: Request) => {
        const headers: Ctx['headers'] = {};
        req.headers.forEach((v, k) => {
          headers[k] = v;
        });
        return this.handle(req.method, req.url, await req.text(), headers);
      });
    }
  }

  async stop(): Promise<void> {
    nock.cleanAll();
    nock.enableNetConnect();
    await this.gitServer?.close();
    this.gitServer = null;
    if (this.root) await rm(this.root, { recursive: true, force: true });
  }

  // ---- scripting ----

  /**
   * A user token. By default GitHub names the identity client for it and sends no scopes header
   * (a GitHub App user token); `clientId`/`scopes` script other clients and OAuth App tokens.
   */
  addUser(
    token: string,
    user: { login: string; id: number; roleId?: number | null },
    o: { clientId?: string | null; scopes?: string | null } = {},
  ): void {
    const u: EUser = {
      login: user.login,
      id: user.id,
      roleId: user.roleId ?? null,
      clientId: o.clientId === undefined ? this.identityClientId : o.clientId,
      scopes: o.scopes ?? null,
    };
    this.users.set(token, u);
    this.usersById.set(u.id, u);
  }

  /** A repo with `main` holding `files`, owned by `owner`, with the App installed on it. */
  async addRepo(
    repo: Repo,
    files: Record<string, string>,
    o: { ownerId: number; private?: boolean; rulesets?: Ruleset[]; permissions?: Record<string, string> },
  ): Promise<string> {
    const dir = join(this.root, repo.owner, repo.name);
    await mkdir(dir, { recursive: true });
    const origin = join(dir, 'origin.git');
    await git(['init', '-q', '--bare', '-b', 'main', origin]);
    const hooks = join(dir, 'hooks');
    await mkdir(hooks);
    await writeFile(join(hooks, 'pre-receive'), PRE_RECEIVE);
    await chmod(join(hooks, 'pre-receive'), 0o755);
    await git(['config', 'core.hooksPath', hooks], { gitDir: origin });
    const sha = await commitFiles(origin, { parent: null, files, message: 'initial' });
    await git(['update-ref', 'refs/heads/main', sha], { gitDir: origin });
    const installationId = this.nextId++;
    this.installations.set(installationId, {
      accountId: o.ownerId,
      permissions: o.permissions ?? {
        contents: 'write',
        pull_requests: 'write',
        statuses: 'write',
        checks: 'read',
        metadata: 'read',
      },
    });
    const e: ERepo = {
      repo,
      id: this.nextId++,
      dir,
      origin,
      private: o.private ?? true,
      ownerId: o.ownerId,
      defaultBranch: 'main',
      installationId,
      prs: new Map(),
      reviews: new Map(),
      comments: new Map(),
      statuses: [],
      checkRuns: [],
      activity: [],
      reviewComments: new Map(),
      alerts: [],
      rulesets: o.rulesets ?? loadShippedRulesets(),
      protection: new Map(),
      permissions: new Map(),
    };
    this.repos.set(this.key(repo), e);
    this.activity(e, 'refs/heads/main', ZERO, sha, 'branch_creation', o.ownerId);
    return sha;
  }

  /** A push by a person (not through the App), e.g. a session branch. */
  async pushAs(repo: Repo, branch: string, authorId: number, files: Record<string, string>): Promise<string> {
    const e = this.repoOf(repo);
    const ref = `refs/heads/${branch}`;
    const before = await revParse(e.origin, ref);
    const parent = before ?? (await revParse(e.origin, `refs/heads/${e.defaultBranch}`));
    const sha = await commitFiles(e.origin, { parent, files, message: `push to ${branch}` });
    await git(['update-ref', ref, sha], { gitDir: e.origin });
    this.activity(e, ref, before ?? ZERO, sha, before ? 'push' : 'branch_creation', authorId);
    return sha;
  }

  /** Console reviews (RV-4): installs the review App `clientId` on `repo`, or removes it (`on` false). */
  installReviewApp(repo: Repo, clientId: string, on = true): void {
    const k = this.key(repo);
    const set = this.reviewApps.get(k) ?? new Set<string>();
    if (on) set.add(clientId);
    else set.delete(clientId);
    this.reviewApps.set(k, set);
  }

  /** Console reviews (RV-4): an open pull request a person opened from `branch` (pushed with `pushAs`). */
  addPull(repo: Repo, o: { branch: string; authorId: number; title: string }): number {
    const e = this.repoOf(repo);
    const p: EPr = {
      number: this.nextPr++,
      id: this.nextId++,
      head: o.branch,
      base: e.defaultBranch,
      title: o.title,
      body: '',
      authorId: o.authorId,
      state: 'open',
      merged: false,
      mergedAt: null,
      mergeSha: null,
      frozenHead: null,
      draft: false,
      touched: null,
      updatedAtPinned: null,
    };
    e.prs.set(p.number, p);
    return p.number;
  }

  addReview(
    repo: Repo,
    n: number,
    r: { authorId: number; state: EReview['state']; commitSha: string; body: string; at?: string },
  ): void {
    const e = this.repoOf(repo);
    if (!e.prs.has(n)) throw new Error('no such PR');
    const at = r.state === 'PENDING' ? null : (r.at ?? new Date().toISOString());
    e.reviews.set(n, [
      ...(e.reviews.get(n) ?? []),
      { id: this.nextId++, authorId: r.authorId, state: r.state, commitId: r.commitSha, body: r.body, at },
    ]);
  }

  /** GitHub's `PUT .../reviews/{id}/dismissals`: only the state changes; the original one is not kept on the review. */
  dismissReview(repo: Repo, n: number, id: number): void {
    const r = this.repoOf(repo)
      .reviews.get(n)
      ?.find((x) => x.id === id);
    if (!r) throw new Error('no such review');
    r.state = 'DISMISSED';
  }

  /** `completedAt` defaults to now for a completed run; `appId` to GitHub Actions' (S-L6). Returns its ID. */
  addCheckRun(
    repo: Repo,
    sha: string,
    name: string,
    status: string,
    conclusion: string | null,
    completedAt?: string,
    appId: number = GITHUB_ACTIONS_APP_ID,
    annotations: EAnnotation[] = [],
  ): number {
    const at = status === 'completed' ? (completedAt ?? new Date().toISOString()) : null;
    const id = this.nextId++;
    this.repoOf(repo).checkRuns.push({ id, sha, name, status, conclusion, completedAt: at, appId, annotations });
    return id;
  }

  /** True: the check-run reads (the list and a run's annotations) answer 502. */
  private checkRunsDown = false;

  setCheckRunsDown(down: boolean): void {
    this.checkRunsDown = down;
  }

  // ---- v1.x scripting: read access (`Forge.canRead`) ----

  /** True: the collaborator permission endpoint answers 502. */
  private readAccessDown = false;

  /**
   * v1.x ASK: sets (or, with null, removes) a user's role on `repo` (`read`, `triage`, `write`,
   * `maintain` or `admin`). The same table as v0.8's `setPermission`: one collaborator permission
   * endpoint serves both `Forge.permission` and `Forge.canRead`.
   */
  setReadAccess(repo: Repo, userId: number, role: string | null): void {
    const m = this.repoOf(repo).permissions;
    if (role === null) m.delete(userId);
    else m.set(userId, role);
  }

  /** A role set on `repo` for `userId` (the owner is `admin`), or null: not a collaborator. */
  private roleOn(e: ERepo, userId: number): string | null {
    const set = e.permissions.get(userId);
    if (set !== undefined) return set === 'none' ? null : set;
    return userId === e.ownerId ? 'admin' : null;
  }

  setReadAccessDown(down: boolean): void {
    this.readAccessDown = down;
  }

  // ---- spec SA §4.2 scripting: the collaborator list (`Forge.collaborators`) ----

  /** True: `GET /repos/{o}/{r}/collaborators` answers 502. */
  private collaboratorsDown = false;

  setCollaboratorsDown(down: boolean): void {
    this.collaboratorsDown = down;
  }

  // ---- v0.8 scripting: organisations, review comments, alerts, pull times ----

  /** An organisation with the App installed (members read by default), its members and teams. */
  addOrg(
    org: string,
    o: {
      members: number[];
      teams?: { slug: string; memberIds: number[]; parent?: string }[];
      permissions?: Record<string, string>;
    },
  ): void {
    const installationId = this.nextId++;
    const id = this.nextId++;
    this.installations.set(installationId, {
      accountId: id,
      permissions: o.permissions ?? { members: 'read', metadata: 'read' },
    });
    this.orgs.set(org.toLowerCase(), {
      org,
      id,
      installationId,
      members: [...o.members],
      teams: (o.teams ?? []).map((t) => ({ slug: t.slug, memberIds: [...t.memberIds], parent: t.parent ?? null })),
    });
  }

  addReviewComment(repo: Repo, n: number, c: { authorId: number; at: string; bot?: boolean }): void {
    const e = this.repoOf(repo);
    if (!e.prs.has(n)) throw new Error('no such PR');
    e.reviewComments.set(n, [
      ...(e.reviewComments.get(n) ?? []),
      { id: this.nextId++, authorId: c.authorId, at: c.at, bot: c.bot ?? false },
    ]);
  }

  /** A Dependabot alert in GitHub's REST shape (the test writes every field it needs). */
  addAlert(repo: Repo, alert: Record<string, unknown>): void {
    this.repoOf(repo).alerts.push(alert);
  }

  /** A pull request opened by a person or another bot (not through the App), from a pushed branch. */
  addPullAs(
    repo: Repo,
    i: { head: string; base?: string; authorId: number; title: string; body: string; headRepo?: string },
  ): number {
    const e = this.repoOf(repo);
    const n = this.nextPr++;
    e.prs.set(n, {
      number: n,
      id: this.nextId++,
      head: i.head,
      base: i.base ?? e.defaultBranch,
      title: i.title,
      body: i.body,
      authorId: i.authorId,
      state: 'open',
      merged: false,
      mergedAt: null,
      mergeSha: null,
      frozenHead: null,
      draft: false,
      touched: null,
      updatedAtPinned: null,
      ...(i.headRepo ? { headRepo: i.headRepo } : {}),
    });
    return n;
  }

  /** Pins pull request `n`'s `updated_at` (no later change moves it). */
  setPullUpdatedAt(repo: Repo, n: number, at: string): void {
    const p = this.repoOf(repo).prs.get(n);
    if (!p) throw new Error('no such PR');
    p.updatedAtPinned = at;
  }

  /** A later time than any handed out before (ms resolution, as GitHub's own clock moves). */
  private tick(): string {
    this.clockMs = Math.max(Date.now(), this.clockMs + 1);
    return new Date(this.clockMs).toISOString();
  }

  /** S-L6: by GitHub Actions' bot unless `creator` says who (the App's bot: `appBotLogin`). */
  addStatus(
    repo: Repo,
    sha: string,
    context: string,
    state: string,
    creator: { id: number; login: string; type: string } = ACTIONS_BOT,
  ): void {
    this.repoOf(repo).statuses.push({ id: this.nextId++, sha, context, state, description: '', creator });
  }

  /** S-L6: the App's bot login, as GitHub names it (`<slug>[bot]`). */
  get appBotLogin(): string {
    return `${this.appSlug}[bot]`;
  }

  setPermissions(repo: Repo, permissions: Record<string, string>): void {
    const inst = this.installations.get(this.repoOf(repo).installationId);
    if (inst) inst.permissions = permissions;
  }

  /** A token minted directly for `repo` with the installation's permissions (tests of the git transport). */
  writeToken(repo: Repo): string {
    const e = this.repoOf(repo);
    const reply = this.mintToken(e.installationId, { repositories: [e.repo.name] });
    return (reply[1] as { token: string }).token;
  }

  /** GitHub sign-in, plan item 5: makes `repo` public (false) or private: any account then reads it. */
  setPrivate(repo: Repo, isPrivate: boolean): void {
    this.repoOf(repo).private = isPrivate;
  }

  /** Repositories the App can no longer see: every call on one answers 404, as GitHub's do. */
  private readonly hidden = new Set<ERepo>();

  setHidden(repo: Repo, hidden: boolean): void {
    if (hidden) this.hidden.add(this.repoOf(repo));
    else this.hidden.delete(this.repoOf(repo));
  }

  /**
   * v0.8 (decision 60): user `userId`'s role on `repo` (`read`, `triage`, `write`, `maintain`,
   * `admin`, `none`; any other string is sent raw). The answer carries the legacy `permission`
   * field (folded), `role_name` and the `user.permissions` booleans, as GitHub does.
   */
  setPermission(repo: Repo, userId: number, permission: string): void {
    this.repoOf(repo).permissions.set(userId, permission);
  }

  setRulesets(repo: Repo, rulesets: Ruleset[]): void {
    this.repoOf(repo).rulesets = rulesets;
  }

  /** Decision 75: classic branch protection on `branch` (null removes it). Rulesets are separate. */
  setClassicProtection(repo: Repo, branch: string, p: ClassicProtection | null): void {
    const e = this.repoOf(repo);
    if (p === null) e.protection.delete(branch);
    else e.protection.set(branch, p);
  }

  /** The next `times` calls matching `method` and `path` answer `status` instead. */
  fail(f: Omit<Fault, 'times'> & { times?: number }): void {
    this.faults.push({ ...f, times: f.times ?? 1 });
  }

  comments(repo: Repo, n: number): string[] {
    return (this.repoOf(repo).comments.get(n) ?? []).map((c) => c.body);
  }

  /** A comment on PR `n` by a user (not the App): it carries no `performed_via_github_app`. */
  addComment(repo: Repo, n: number, c: { authorId: number; body: string }): void {
    const e = this.repoOf(repo);
    if (!e.prs.has(n)) throw new Error('no such PR');
    e.comments.set(n, [
      ...(e.comments.get(n) ?? []),
      { id: this.nextId++, authorId: c.authorId, appId: null, body: c.body, at: new Date().toISOString() },
    ]);
  }

  prText(repo: Repo, n: number): { title: string; body: string } {
    const p = this.repoOf(repo).prs.get(n);
    if (!p) throw new Error('no such PR');
    return { title: p.title, body: p.body };
  }

  statusDescriptions(repo: Repo, sha: string): string[] {
    return this.repoOf(repo)
      .statuses.filter((s) => s.sha === sha)
      .map((s) => s.description);
  }

  originDir(repo: Repo): string {
    return this.repoOf(repo).origin;
  }

  async branchSha(repo: Repo, branch: string): Promise<string | null> {
    return revParse(this.repoOf(repo).origin, `refs/heads/${branch}`);
  }

  // ---- auth ----

  private verifyJwt(jwt: string): boolean {
    const parts = jwt.split('.');
    if (parts.length !== 3) return false;
    const [h, p, s] = parts as [string, string, string];
    try {
      const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string };
      if (header.alg !== 'RS256') return false;
      if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), this.publicKey, Buffer.from(s, 'base64url'))) return false;
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as {
        iss?: unknown;
        exp?: number;
        iat?: number;
      };
      const now = Math.floor(Date.now() / 1000);
      return String(claims.iss) === String(this.appId) && (claims.exp ?? 0) > now && (claims.exp ?? 0) - now <= 600;
    } catch {
      return false;
    }
  }

  private auth(
    ctx: Ctx,
  ): { kind: 'jwt' } | { kind: 'installation'; token: string } | { kind: 'user'; user: EUser } | null {
    const h = ctx.headers.authorization;
    const v = Array.isArray(h) ? h[0] : h;
    if (!v) return null;
    const [scheme, cred] = v.split(' ', 2) as [string, string | undefined];
    if (!cred) return null;
    if (scheme.toLowerCase() === 'bearer' && this.verifyJwt(cred)) return { kind: 'jwt' };
    if (scheme.toLowerCase() === 'token' || scheme.toLowerCase() === 'bearer') {
      const t = this.tokens.get(cred);
      if (t && t.expires > Date.now()) return { kind: 'installation', token: cred };
      const u = this.users.get(cred);
      if (u) return { kind: 'user', user: u };
    }
    return null;
  }

  /** The installation token covers this repo (installed there and, if scoped, named). */
  private tokenCovers(token: string, e: ERepo): boolean {
    const t = this.tokens.get(token);
    if (!t || t.expires <= Date.now() || t.installationId !== e.installationId) return false;
    return t.repositories === null || t.repositories.includes(e.repo.name);
  }

  private gitActor(repo: { owner: string; name: string }, token: string | null, write: boolean): number | null {
    const e = this.repos.get(this.key(repo));
    if (!e || !token || !this.tokenCovers(token, e)) return null;
    if (write && !this.tokenAllows(token, 'contents', 'write')) {
      this.permissionRefusals.push('git push contents');
      return null;
    }
    return this.botId;
  }

  private tokenAllows(token: string, permission: string, level: 'read' | 'write'): boolean {
    const held = this.tokens.get(token)?.permissions[permission];
    return held === 'write' || held === 'admin' || (level === 'read' && held === 'read');
  }

  /** The write permission a REST call needs from an installation token, or null for a read. */
  private static writeNeeded(method: string, rest: string): string | null {
    if (method === 'GET') return null;
    if (rest === '/git/refs' || rest.startsWith('/git/refs/')) return 'contents';
    if (/^\/pulls\/\d+\/merge$/.test(rest)) return 'contents';
    if (rest === '/pulls' || /^\/pulls\/\d+$/.test(rest) || /^\/issues\/\d+\/comments$/.test(rest)) {
      return 'pull_requests';
    }
    if (rest.startsWith('/statuses/')) return 'statuses';
    return 'contents';
  }

  private recordPush(repo: { owner: string; name: string }, actorId: number, changes: RefChange[]): void {
    const e = this.repos.get(this.key(repo));
    if (!e) return;
    for (const c of changes) {
      const type = c.after === null ? 'branch_deletion' : c.before === null ? 'branch_creation' : 'push';
      this.activity(e, c.ref, c.before ?? ZERO, c.after ?? ZERO, type, actorId);
    }
  }

  private activity(e: ERepo, ref: string, before: string, after: string, type: string, actorId: number): void {
    e.activity.push({ id: this.nextId++, ref, before, after, type, actorId, at: new Date().toISOString() });
  }

  // ---- dispatch ----

  private key(r: { owner: string; name: string }): string {
    return `${r.owner}/${r.name}`.toLowerCase();
  }

  private repoOf(r: Repo): ERepo {
    const e = this.repos.get(this.key(r));
    if (!e) throw new Error('no such repo');
    return e;
  }

  private async handle(method: string, uri: string, rawBody: unknown, headers: Ctx['headers']): Promise<Reply> {
    const url = new URL(uri, API);
    let body: Record<string, unknown> = {};
    if (typeof rawBody === 'string' && rawBody.length > 0) body = JSON.parse(rawBody) as Record<string, unknown>;
    else if (rawBody && typeof rawBody === 'object') body = rawBody as Record<string, unknown>;
    const ctx: Ctx = { method, path: url.pathname, query: url.searchParams, body, headers };
    const auth = this.auth(ctx);
    this.calls.push({
      method,
      path: ctx.path,
      query: ctx.query.toString(),
      auth: auth ? auth.kind : headers.authorization ? 'bad' : 'none',
    });
    const fault = this.faults.find((f) => f.method === method && f.path.test(ctx.path) && f.times > 0);
    if (fault) {
      fault.times -= 1;
      return [fault.status, fault.body ?? { message: 'fault' }, fault.headers ?? {}];
    }
    const call = this.calls[this.calls.length - 1];
    let reply: Reply;
    try {
      reply = await this.route(ctx, auth);
    } catch (err) {
      reply = [500, { message: `emulator: ${(err as Error).message}` }];
    }
    // Conditional GETs as GitHub answers them (review M3): an ETag on every 200, and a bodiless
    // 304 when the request's If-None-Match names the same answer.
    if (method === 'GET' && reply[0] === 200) {
      const headers = { ...(reply[2] ?? {}) };
      const etag = `W/"${createHash('sha1')
        .update(JSON.stringify(reply[1] ?? null))
        .update(headers.link ?? '')
        .digest('hex')}"`;
      headers.etag = etag;
      if (ctx.headers['if-none-match'] === etag) reply = [304, undefined, { etag }];
      else reply = [200, reply[1], headers];
    }
    if (call) call.status = reply[0];
    return reply;
  }

  private async route(ctx: Ctx, auth: ReturnType<GitHubEmulator['auth']>): Promise<Reply> {
    const { method, path } = ctx;
    if (method === 'GET' && path === '/user') {
      if (auth?.kind !== 'user') return [401, { message: 'Bad credentials' }];
      const h: Record<string, string> = {};
      if (auth.user.clientId !== null) h['x-oauth-client-id'] = auth.user.clientId;
      if (auth.user.scopes !== null) h['x-oauth-scopes'] = auth.user.scopes;
      return [200, { login: auth.user.login, id: auth.user.id, type: 'User' }, h];
    }
    // v0.8 (decision 60): a user by ID (public profile; any credential).
    const byId = /^\/user\/(\d+)$/.exec(path);
    if (byId && method === 'GET') {
      if (!auth || auth.kind === 'jwt') return [401, { message: 'Bad credentials' }];
      const u = this.usersById.get(Number(byId[1]));
      return u ? [200, { id: u.id, login: u.login, type: 'User' }] : [404, { message: 'Not Found' }];
    }
    // S-L6: the App itself (`GET /app`, as the App): its ID and slug.
    if (method === 'GET' && path === '/app') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      return [200, { id: this.appId, slug: this.appSlug, name: this.appSlug }];
    }
    let m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    if (m && method === 'POST') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      return this.mintToken(Number(m[1]), ctx.body);
    }
    m = /^\/orgs\/([^/]+)(\/.*)$/.exec(path);
    if (m && method === 'GET') return this.orgRoute(m[1] as string, m[2] as string, ctx, auth);
    m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!m) return [404, { message: 'Not Found' }];
    const e = this.repos.get(this.key({ owner: m[1] as string, name: m[2] as string }));
    const rest = m[3] ?? '';
    if (rest === '/installation' && method === 'GET') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      if (!e) return [404, { message: 'Not Found' }];
      const inst = this.installations.get(e.installationId);
      return [200, { id: e.installationId, account: { id: inst?.accountId }, permissions: inst?.permissions ?? {} }];
    }
    if (!auth || auth.kind === 'jwt') return [401, { message: 'Bad credentials' }];
    if (!e || this.hidden.has(e)) return [404, { message: 'Not Found' }];
    if (auth.kind === 'installation' && !this.tokenCovers(auth.token, e)) {
      return [403, { message: 'Resource not accessible by integration' }];
    }
    if (auth.kind === 'installation') {
      const need = GitHubEmulator.writeNeeded(method, rest);
      const merge = /^\/pulls\/\d+\/merge$/.test(rest);
      const lacks =
        (need !== null && !this.tokenAllows(auth.token, need, 'write')) ||
        (merge && !this.tokenAllows(auth.token, 'pull_requests', 'write'));
      if (lacks) {
        this.permissionRefusals.push(`${method} ${path} ${need}`);
        return [403, { message: 'Resource not accessible by integration' }];
      }
    }
    const actor: Actor =
      auth.kind === 'installation'
        ? { kind: 'app', appId: this.appId }
        : { kind: 'user', repositoryRoleId: auth.user.roleId };
    const actorId = auth.kind === 'installation' ? this.botId : auth.user.id;
    return this.repoRoute(e, ctx, rest, actor, actorId);
  }

  /** v0.8: the organisation routes `Forge.teams` reads (GitHub: members and team members, child teams included). */
  private orgRoute(name: string, rest: string, ctx: Ctx, auth: ReturnType<GitHubEmulator['auth']>): Reply {
    const o = this.orgs.get(name.toLowerCase());
    if (rest === '/installation') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      if (!o) return [404, { message: 'Not Found' }];
      const inst = this.installations.get(o.installationId);
      return [200, { id: o.installationId, account: { id: o.id, login: o.org }, permissions: inst?.permissions ?? {} }];
    }
    if (auth?.kind !== 'installation') return [401, { message: 'Bad credentials' }];
    if (!o) return [404, { message: 'Not Found' }];
    const t = this.tokens.get(auth.token);
    if (!t || t.installationId !== o.installationId)
      return [403, { message: 'Resource not accessible by integration' }];
    if (!this.tokenAllows(auth.token, 'members', 'read')) {
      this.permissionRefusals.push(`GET /orgs/${name}${rest} members`);
      return [403, { message: 'Resource not accessible by integration' }];
    }
    const user = (id: number) => ({ id, login: this.usersById.get(id)?.login ?? `user${id}`, type: 'User' });
    if (rest === '/members') return this.page(ctx, o.members.map(user));
    const tm = /^\/teams\/([^/]+)\/members$/.exec(rest);
    if (tm) {
      const slug = decodeURIComponent(tm[1] as string);
      if (!o.teams.some((t2) => t2.slug === slug)) return [404, { message: 'Not Found' }];
      // GitHub lists a team's members with its child teams' members.
      const ids = new Set<number>();
      const walk = (s: string): void => {
        for (const t2 of o.teams.filter((x) => x.slug === s)) for (const id of t2.memberIds) ids.add(id);
        for (const child of o.teams.filter((x) => x.parent === s)) walk(child.slug);
      };
      walk(slug);
      return this.page(ctx, [...ids].map(user));
    }
    // GitHub's "list child teams": the direct children of a team, by slug.
    const tc = /^\/teams\/([^/]+)\/teams$/.exec(rest);
    if (tc) {
      const slug = decodeURIComponent(tc[1] as string);
      if (!o.teams.some((t2) => t2.slug === slug)) return [404, { message: 'Not Found' }];
      return this.page(
        ctx,
        o.teams.filter((x) => x.parent === slug).map((x) => ({ slug: x.slug, name: x.slug })),
      );
    }
    return [404, { message: 'Not Found' }];
  }

  private mintToken(installationId: number, body: Record<string, unknown>): Reply {
    const inst = this.installations.get(installationId);
    if (!inst) return [404, { message: 'Not Found' }];
    const names = Array.isArray(body.repositories) ? (body.repositories as string[]) : null;
    if (names) {
      for (const n of names) {
        const ok = [...this.repos.values()].some((e) => e.installationId === installationId && e.repo.name === n);
        if (!ok) return [422, { message: 'There is at least one repository that does not exist or is not accessible' }];
      }
    }
    // GitHub refuses a token asking for a permission (or level) the installation does not hold.
    let permissions = { ...inst.permissions };
    if (body.permissions && typeof body.permissions === 'object') {
      permissions = {};
      for (const [k, v] of Object.entries(body.permissions as Record<string, unknown>)) {
        const held = inst.permissions[k];
        const ok = v === 'read' ? held === 'read' || held === 'write' : v === 'write' && held === 'write';
        if (!ok) return [422, { message: `The permissions requested are not granted to this installation.` }];
        permissions[k] = v as string;
      }
    }
    const token = `ghs_${randomBytes(18).toString('base64url')}`;
    const expires = Date.now() + 3600_000;
    this.tokens.set(token, { installationId, repositories: names, permissions, expires });
    this.minted.push(token);
    this.mintedScopes.push(names);
    this.mintedPermissions.push(permissions);
    return [
      201,
      {
        token,
        expires_at: new Date(expires).toISOString(),
        permissions,
        repository_selection: 'selected',
        repositories: names?.map((n) => ({ name: n, id: 1 })),
      },
    ];
  }

  /** GitHub's issue comment, as far as the adapter reads it. */
  private commentJson(c: EComment): Record<string, unknown> {
    const bot = c.appId !== null;
    return {
      id: c.id,
      body: c.body,
      created_at: c.at,
      user: {
        id: c.authorId,
        login: bot ? 'asf-factory[bot]' : (this.usersById.get(c.authorId)?.login ?? 'someone'),
        type: bot ? 'Bot' : 'User',
      },
      performed_via_github_app: bot ? { id: c.appId, slug: 'asf-factory' } : null,
    };
  }

  private page<T>(ctx: Ctx, items: T[], largest = this.pageSize): Reply {
    const per = Math.min(Number(ctx.query.get('per_page') ?? '30'), largest);
    const page = Number(ctx.query.get('page') ?? '1');
    const slice = items.slice((page - 1) * per, page * per);
    const headers: Record<string, string> = {};
    if (page * per < items.length) {
      const next = new URLSearchParams(ctx.query);
      next.set('page', String(page + 1));
      headers.link = `<${API}${ctx.path}?${next.toString()}>; rel="next"`;
    }
    return [200, slice, headers];
  }

  private reviewJson(e: ERepo, p: EPr, r: EReview): Record<string, unknown> {
    return {
      id: r.id,
      user: { id: r.authorId, login: this.usersById.get(r.authorId)?.login ?? 'someone', type: 'User' },
      state: r.state,
      commit_id: r.commitId,
      body: r.body,
      submitted_at: r.at,
      html_url: `https://github.com/${e.repo.owner}/${e.repo.name}/pull/${p.number}#pullrequestreview-${r.id}`,
    };
  }

  /**
   * Console reviews (RV-4): a person's review, as GitHub takes it from a GitHub App user token. The
   * token's App must be installed on the repo (else 404 on a private repo, 403 on a public one); the
   * pull request open and not the person's own; `commit_id` a commit of the pull request; a request
   * for changes needs a body. Any refusal is a 422.
   */
  private async postUserReview(e: ERepo, p: EPr, ctx: Ctx): Promise<Reply> {
    const auth = this.auth(ctx);
    if (auth?.kind !== 'user') return [404, { message: 'Not Found' }];
    const u = auth.user;
    const installed = u.clientId !== null && (this.reviewApps.get(this.key(e.repo))?.has(u.clientId) ?? false);
    if (!installed) {
      return e.private ? [404, { message: 'Not Found' }] : [403, { message: 'Resource not accessible by integration' }];
    }
    this.reviewPosts.push({ ...ctx.body });
    const unprocessable = (message: string): Reply => [422, { message: 'Unprocessable Entity', errors: [message] }];
    const event = ctx.body.event;
    const body = typeof ctx.body.body === 'string' ? ctx.body.body : '';
    if (event !== 'APPROVE' && event !== 'REQUEST_CHANGES' && event !== 'COMMENT') {
      return unprocessable('event is not valid');
    }
    if (p.state !== 'open') return unprocessable('Can not review a closed pull request');
    if (p.authorId === u.id && event !== 'COMMENT') return unprocessable('Can not approve your own pull request');
    if (event !== 'APPROVE' && body.trim() === '') return unprocessable('Review body is required');
    const commit = ctx.body.commit_id;
    const { head, baseTip } = await this.pullShas(e, p);
    const isAncestor = async (tip: string): Promise<boolean> =>
      (await git(['merge-base', '--is-ancestor', String(commit), tip], { gitDir: e.origin, check: false })).code === 0;
    if (
      typeof commit !== 'string' ||
      !/^[0-9a-f]{40}$/.test(commit) ||
      !(await isAncestor(head)) ||
      (await isAncestor(baseTip))
    ) {
      return unprocessable('commit_id is not part of the pull request');
    }
    const state = event === 'APPROVE' ? 'APPROVED' : event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED';
    const r: EReview = {
      id: this.nextId++,
      authorId: u.id,
      state,
      commitId: commit,
      body,
      at: new Date().toISOString(),
    };
    e.reviews.set(p.number, [...(e.reviews.get(p.number) ?? []), r]);
    return [200, this.reviewJson(e, p, r)];
  }

  private async sha(e: ERepo, ref: string): Promise<string | null> {
    return revParse(e.origin, ref);
  }

  private async repoRoute(e: ERepo, ctx: Ctx, rest: string, actor: Actor, actorId: number): Promise<Reply> {
    const { method } = ctx;
    const owner = { id: e.ownerId, login: e.repo.owner };
    // v0.8 (decision 60): a collaborator's permission, by login (GitHub's shape: `permission` and `user`).
    const perm = /^\/collaborators\/([^/]+)\/permission$/.exec(rest);
    if (perm && method === 'GET') {
      if (this.readAccessDown) return [502, { message: 'Bad Gateway' }];
      const login = decodeURIComponent(perm[1] as string).toLowerCase();
      const u = [...this.usersById.values()].find((x) => x.login.toLowerCase() === login);
      if (!u) return [404, { message: 'Not Found' }];
      const role = this.roleOn(e, u.id);
      // A public repository answers `read` for any account (spike §1); only the check below tells.
      const p = role ?? (e.private ? 'none' : 'read');
      return [
        200,
        {
          // GitHub's legacy field folds `maintain` into `write` and `triage` into `read`.
          permission: LEGACY_PERMISSION[p] ?? p,
          role_name: p,
          user: { id: u.id, login: u.login, type: 'User', permissions: rolePermissions(p) },
        },
      ];
    }
    // Spec SA §4.2: the people with a role on the repo (the owner and every user with a role set),
    // in ID order, as GitHub's list rows: `permissions` booleans and `role_name` beside the login.
    // Real collaborators only: a public repository lists no one who merely reads it.
    if (rest === '/collaborators' && method === 'GET') {
      if (this.collaboratorsDown) return [502, { message: 'Bad Gateway' }];
      const rows = [...this.usersById.values()]
        .map((u) => ({ u, role: this.roleOn(e, u.id) }))
        .filter((x): x is { u: EUser; role: string } => x.role !== null)
        .sort((a, b) => a.u.id - b.u.id)
        .map(({ u, role }) => ({
          login: u.login,
          id: u.id,
          type: 'User',
          site_admin: false,
          permissions: rolePermissions(role),
          role_name: role,
        }));
      return this.page(ctx, rows, this.collaboratorsPageSize);
    }
    // GitHub sign-in, plan item 5: is a collaborator (204) or not (404), public or private.
    const collab = /^\/collaborators\/([^/]+)$/.exec(rest);
    if (collab && method === 'GET') {
      if (this.readAccessDown) return [502, { message: 'Bad Gateway' }];
      const login = decodeURIComponent(collab[1] as string).toLowerCase();
      const u = [...this.usersById.values()].find((x) => x.login.toLowerCase() === login);
      return u && this.roleOn(e, u.id) !== null ? [204] : [404, { message: 'Not Found' }];
    }
    if (rest === '' && method === 'GET') {
      return [
        200,
        {
          id: e.id,
          name: e.repo.name,
          full_name: `${e.repo.owner}/${e.repo.name}`,
          private: e.private,
          owner,
          default_branch: e.defaultBranch,
        },
      ];
    }
    let m = /^\/git\/ref\/(.+)$/.exec(rest);
    if (m && method === 'GET') {
      const ref = `refs/${decodeURIComponent(m[1] as string)}`;
      const sha = await this.sha(e, ref);
      if (!sha) return [404, { message: 'Not Found' }];
      return [200, { ref, object: { sha, type: 'commit' } }];
    }
    if (rest === '/git/refs' && method === 'POST') return this.createRef(e, ctx, actor, actorId);
    m = /^\/git\/refs\/(.+)$/.exec(rest);
    if (m && method === 'DELETE') {
      const ref = `refs/${decodeURIComponent(m[1] as string)}`;
      const sha = await this.sha(e, ref);
      if (!sha) return [422, { message: 'Reference does not exist' }];
      await git(['update-ref', '-d', ref], { gitDir: e.origin });
      this.activity(e, ref, sha, ZERO, 'branch_deletion', actorId);
      return [204];
    }
    if (rest === '/branches' && method === 'GET') {
      const raw = (
        await git(['for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/heads'], { gitDir: e.origin })
      ).stdout;
      const rows = raw
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const [name, sha] = l.split(' ') as [string, string];
          return { name, commit: { sha, url: '' }, protected: false };
        });
      return this.page(ctx, rows);
    }
    m = /^\/branches\/([^/]+)\/protection$/.exec(rest);
    if (m && method === 'GET') {
      // GitHub shows classic protection only to a token with Administration read.
      const token = typeof ctx.headers.authorization === 'string' ? ctx.headers.authorization.split(' ')[1] : '';
      if (actor.kind === 'app' && !this.tokenAllows(token ?? '', 'administration', 'read')) {
        this.permissionRefusals.push('GET branch protection administration');
        return [403, { message: 'Resource not accessible by integration' }];
      }
      const p = e.protection.get(decodeURIComponent(m[1] as string));
      if (!p) return [404, { message: 'Branch not protected' }];
      return [
        200,
        { allow_force_pushes: { enabled: p.allowForcePushes }, allow_deletions: { enabled: p.allowDeletions } },
      ];
    }
    m = /^\/branches\/([^/]+)$/.exec(rest);
    if (m && method === 'GET') {
      const name = decodeURIComponent(m[1] as string);
      const sha = await this.sha(e, `refs/heads/${name}`);
      if (!sha) return [404, { message: 'Branch not found' }];
      return [200, { name, commit: { sha, url: '' }, protected: e.protection.has(name) }];
    }
    if (rest === '/activity' && method === 'GET') {
      const rows = [...e.activity].reverse().map((a) => ({
        id: a.id,
        node_id: '',
        before: a.before,
        after: a.after,
        ref: a.ref,
        timestamp: a.at,
        activity_type: a.type,
        actor: { id: a.actorId, login: this.usersById.get(a.actorId)?.login ?? 'bot' },
      }));
      return this.page(ctx, rows);
    }
    m = /^\/commits\/([0-9a-f]{40})$/.exec(rest);
    if (m && method === 'GET') {
      const sha = await this.sha(e, m[1] as string);
      if (!sha) return [404, { message: 'Not Found' }];
      return [200, { sha, author: null, commit: { message: '' } }];
    }
    // Item 3b: a check run's annotations, of every level, in the order the tool wrote them.
    m = /^\/check-runs\/(\d+)\/annotations$/.exec(rest);
    if (m && method === 'GET') {
      if (this.checkRunsDown) return [502, { message: 'Bad Gateway' }];
      const token = typeof ctx.headers.authorization === 'string' ? ctx.headers.authorization.split(' ')[1] : '';
      if (actor.kind === 'app' && !this.tokenAllows(token ?? '', 'checks', 'read')) {
        this.permissionRefusals.push('GET annotations checks');
        return [403, { message: 'Resource not accessible by integration' }];
      }
      const run = e.checkRuns.find((c) => c.id === Number(m?.[1]));
      if (!run) return [404, { message: 'Not Found' }];
      const rows = run.annotations.map((a) => ({
        path: a.path,
        start_line: a.line,
        end_line: a.line,
        start_column: null,
        end_column: null,
        annotation_level: a.level,
        title: a.title,
        message: a.message,
        raw_details: '',
      }));
      return this.page(ctx, rows);
    }
    m = /^\/commits\/([0-9a-f]{40})\/check-runs$/.exec(rest);
    if (m && method === 'GET') {
      if (this.checkRunsDown) return [502, { message: 'Bad Gateway' }];
      const runs = e.checkRuns
        .filter((c) => c.sha === m?.[1])
        .map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          conclusion: c.conclusion,
          head_sha: c.sha,
          completed_at: c.completedAt,
          app: { id: c.appId },
        }));
      const per = Math.min(Number(ctx.query.get('per_page') ?? '30'), this.pageSize);
      const page = Number(ctx.query.get('page') ?? '1');
      const reply = this.page(ctx, runs);
      return [200, { total_count: runs.length, check_runs: runs.slice((page - 1) * per, page * per) }, reply[2]];
    }
    m = /^\/commits\/([0-9a-f]{40})\/statuses$/.exec(rest);
    if (m && method === 'GET') {
      const rows = e.statuses
        .filter((s) => s.sha === m?.[1])
        .reverse()
        .map((s) => ({
          id: s.id,
          context: s.context,
          state: s.state,
          description: s.description,
          creator: { ...s.creator },
        }));
      return this.page(ctx, rows);
    }
    m = /^\/statuses\/([0-9a-f]{40})$/.exec(rest);
    if (m && method === 'POST') {
      const st = String(ctx.body.state);
      if (!['pending', 'success', 'failure', 'error'].includes(st)) return [422, { message: 'Validation Failed' }];
      const description = String(ctx.body.description ?? '');
      if (description.length > 140) return [422, { message: 'description is too long' }];
      // S-L6: the writer as GitHub records it: the App's bot user for an installation token.
      const creator =
        actor.kind === 'app'
          ? { id: this.botId, login: this.appBotLogin, type: 'Bot' }
          : { id: actorId, login: this.usersById.get(actorId)?.login ?? `user${actorId}`, type: 'User' };
      const s = {
        id: this.nextId++,
        sha: m[1] as string,
        context: String(ctx.body.context),
        state: st,
        description,
        creator,
      };
      e.statuses.push(s);
      return [201, s];
    }
    m = /^\/rules\/branches\/(.+)$/.exec(rest);
    if (m && method === 'GET') {
      const ref = `refs/heads/${decodeURIComponent(m[1] as string)}`;
      const rows = e.rulesets
        .filter((rs) => rulesetApplies(rs, ref, e.defaultBranch))
        .flatMap((rs) =>
          rs.rules.map((rule) => ({
            ...rule,
            ruleset_source_type: 'Repository',
            ruleset_source: `${e.repo.owner}/${e.repo.name}`,
            ruleset_id: rs.id,
          })),
        );
      return this.page(ctx, rows);
    }
    m = /^\/rulesets\/(\d+)$/.exec(rest);
    if (m && method === 'GET') {
      const rs = e.rulesets.find((x) => x.id === Number(m?.[1]));
      if (!rs) return [404, { message: 'Not Found' }];
      // Bypass actors are shown only to those who can edit the ruleset; the App cannot.
      const { bypass_actors: _hidden, ...visible } = rs;
      return [200, { ...visible, source_type: 'Repository', current_user_can_bypass: bypassFor(rs, actor) }];
    }
    if (rest === '/pulls' && method === 'GET') return this.listPulls(e, ctx);
    if (rest === '/pulls' && method === 'POST') return this.createPull(e, ctx, actorId);
    m = /^\/pulls\/(\d+)(\/.*)?$/.exec(rest);
    if (m) {
      const p = e.prs.get(Number(m[1]));
      if (!p) return [404, { message: 'Not Found' }];
      const sub = m[2] ?? '';
      if (sub === '' && method === 'GET') return [200, await this.pullJson(e, p)];
      if (sub === '' && method === 'PATCH') {
        if (typeof ctx.body.title === 'string') p.title = ctx.body.title;
        if (typeof ctx.body.body === 'string') p.body = ctx.body.body;
        // plan-ofs WP7a: GitHub closes an open pull request on `state: closed` (a merged one stays).
        if (ctx.body.state === 'closed' && !p.merged) p.state = 'closed';
        return [200, await this.pullJson(e, p)];
      }
      if (sub === '/files' && method === 'GET') {
        const { base, head } = await this.pullShas(e, p);
        return this.page(ctx, await this.diffFiles(e, base, head));
      }
      if (sub === '/reviews' && method === 'GET') {
        const rows = (e.reviews.get(p.number) ?? []).map((r) => this.reviewJson(e, p, r));
        return this.page(ctx, rows);
      }
      if (sub === '/reviews' && method === 'POST') return this.postUserReview(e, p, ctx);
      if (sub === '/comments' && method === 'GET') {
        const rows = (e.reviewComments.get(p.number) ?? []).map((c) => ({
          id: c.id,
          body: 'review comment text',
          created_at: c.at,
          user: c.bot
            ? { id: c.authorId, login: 'some-bot[bot]', type: 'Bot' }
            : { id: c.authorId, login: this.usersById.get(c.authorId)?.login ?? 'someone', type: 'User' },
        }));
        return this.page(ctx, rows);
      }
      if (sub === '/merge' && method === 'PUT') return this.mergePull(e, p, ctx, actor, actorId);
    }
    m = /^\/issues\/(\d+)\/comments$/.exec(rest);
    if (m && method === 'POST') {
      const n = Number(m[1]);
      if (!e.prs.has(n)) return [404, { message: 'Not Found' }];
      const c: EComment = {
        id: this.nextId++,
        authorId: actorId,
        appId: actor.kind === 'app' ? this.appId : null,
        body: String(ctx.body.body),
        at: new Date().toISOString(),
      };
      e.comments.set(n, [...(e.comments.get(n) ?? []), c]);
      return [201, this.commentJson(c)];
    }
    if (m && method === 'GET') {
      const n = Number(m[1]);
      if (!e.prs.has(n)) return [404, { message: 'Not Found' }];
      return this.page(
        ctx,
        (e.comments.get(n) ?? []).map((c) => this.commentJson(c)),
      );
    }
    if (rest === '/dependabot/alerts' && method === 'GET') {
      // The route is reached with an installation token or a user token; the token needs the
      // Dependabot alerts permission (`vulnerability_alerts`).
      const token = typeof ctx.headers.authorization === 'string' ? ctx.headers.authorization.split(' ')[1] : '';
      if (actor.kind === 'app' && !this.tokenAllows(token ?? '', 'vulnerability_alerts', 'read')) {
        this.permissionRefusals.push('GET dependabot alerts vulnerability_alerts');
        return [403, { message: 'Resource not accessible by integration' }];
      }
      const state = ctx.query.get('state');
      return this.page(
        ctx,
        e.alerts.filter((a) => state === null || a.state === state),
      );
    }
    m = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest);
    if (m && method === 'GET') {
      const mb = await git(['merge-base', m[1] as string, m[2] as string], { gitDir: e.origin, check: false });
      if (mb.code !== 0) return [404, { message: 'Not Found' }];
      return [200, { merge_base_commit: { sha: mb.stdout.trim() }, status: 'ahead', files: [], commits: [] }];
    }
    return [404, { message: 'Not Found' }];
  }

  private async createRef(e: ERepo, ctx: Ctx, actor: Actor, actorId: number): Promise<Reply> {
    const ref = String(ctx.body.ref);
    const sha = String(ctx.body.sha);
    if (!ref.startsWith('refs/')) return [422, { message: 'Reference name must start with refs/' }];
    if (await this.sha(e, ref)) return [422, { message: 'Reference already exists' }];
    const blocked = e.rulesets.some(
      (rs) =>
        rulesetApplies(rs, ref, e.defaultBranch) &&
        rs.rules.some((r) => r.type === 'creation') &&
        bypassFor(rs, actor) !== 'always',
    );
    if (blocked) {
      return [
        422,
        { message: 'Repository rule violations found\n\nCannot create ref due to creations being restricted.\n\n' },
      ];
    }
    await git(['update-ref', ref, sha], { gitDir: e.origin });
    this.activity(e, ref, ZERO, sha, 'branch_creation', actorId);
    return [201, { ref, object: { sha, type: 'commit' } }];
  }

  private async pullShas(e: ERepo, p: EPr): Promise<{ head: string; base: string; baseTip: string }> {
    const head = p.frozenHead ?? (await this.sha(e, `refs/heads/${p.head}`));
    const baseTip = await this.sha(e, `refs/heads/${p.base}`);
    if (!head || !baseTip) throw new Error('branch gone');
    const base = (await git(['merge-base', baseTip, head], { gitDir: e.origin })).stdout.trim();
    return { head, base, baseTip };
  }

  private async diffFiles(
    e: ERepo,
    base: string,
    head: string,
  ): Promise<{ filename: string; additions: number; deletions: number; status: string }[]> {
    const z = (await git(['diff', '--numstat', '-z', base, head], { gitDir: e.origin })).stdout;
    return z
      .split('\0')
      .filter(Boolean)
      .map((rec) => {
        const [a, d, ...rest] = rec.split('\t');
        return {
          filename: rest.join('\t'),
          additions: a === '-' ? 0 : Number(a),
          deletions: d === '-' ? 0 : Number(d),
          status: 'modified',
        };
      });
  }

  private async pullJson(e: ERepo, p: EPr): Promise<Record<string, unknown>> {
    const { head, baseTip, base } = await this.pullShas(e, p);
    const files = await this.diffFiles(e, base, head);
    const mergeable =
      p.state === 'open'
        ? (await git(['merge-tree', '--write-tree', baseTip, head], { gitDir: e.origin, check: false })).code === 0
        : null;
    return {
      id: p.id,
      number: p.number,
      state: p.state,
      title: p.title,
      body: p.body,
      draft: p.draft,
      merged: p.merged,
      merged_at: p.mergedAt,
      user:
        p.authorId === this.botId
          ? { id: p.authorId, login: this.appBotLogin, type: 'Bot' }
          : { id: p.authorId, login: this.usersById.get(p.authorId)?.login ?? 'asf[bot]', type: 'User' },
      head: { ref: p.head, sha: head, repo: { full_name: p.headRepo ?? `${e.repo.owner}/${e.repo.name}` } },
      base: { ref: p.base, sha: baseTip },
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      changed_files: files.length,
      mergeable,
      // As GitHub: the merge's commit once merged; before that a trial merge, never on the branch.
      merge_commit_sha: p.mergeSha ?? createHash('sha1').update(`trial ${baseTip} ${head}`).digest('hex'),
      // A time that moves whenever the pull request does (review M3 compares it; v0.8's events
      // read it as a time). GitHub's comments and reviews bump it too.
      updated_at: this.updatedAt(p, [
        head,
        baseTip,
        p.title,
        p.body,
        p.draft,
        p.state,
        p.merged,
        e.comments.get(p.number)?.length ?? 0,
        e.reviews.get(p.number)?.length ?? 0,
      ]),
    };
  }

  private updatedAt(p: EPr, state: unknown[]): string {
    if (p.updatedAtPinned !== null) return p.updatedAtPinned;
    const hash = createHash('sha1').update(JSON.stringify(state)).digest('hex');
    if (p.touched === null || p.touched.hash !== hash) p.touched = { hash, at: this.tick() };
    return p.touched.at;
  }

  private async listPulls(e: ERepo, ctx: Ctx): Promise<Reply> {
    const state = ctx.query.get('state') ?? 'open';
    const head = ctx.query.get('head');
    const rows: Record<string, unknown>[] = [];
    for (const p of [...e.prs.values()].sort((a, b) => b.number - a.number)) {
      if (state !== 'all' && p.state !== state) continue;
      if (head && head !== `${e.repo.owner}:${p.head}`) continue;
      rows.push(await this.pullJson(e, p));
    }
    if (ctx.query.get('sort') === 'updated') {
      const sign = ctx.query.get('direction') === 'asc' ? 1 : -1;
      rows.sort((a, b) => sign * String(a.updated_at).localeCompare(String(b.updated_at)));
    }
    return this.page(ctx, rows);
  }

  private async createPull(e: ERepo, ctx: Ctx, actorId: number): Promise<Reply> {
    const head = String(ctx.body.head);
    const base = String(ctx.body.base);
    if (!(await this.sha(e, `refs/heads/${head}`)) || !(await this.sha(e, `refs/heads/${base}`))) {
      return [422, { message: 'Validation Failed', errors: [{ field: 'head', code: 'invalid' }] }];
    }
    if ([...e.prs.values()].some((p) => p.state === 'open' && p.head === head && p.base === base)) {
      return [422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] }];
    }
    if (typeof ctx.body.title === 'string' && ctx.body.title.length > 256) return [422, { message: 'title too long' }];
    const p: EPr = {
      number: this.nextPr++,
      id: this.nextId++,
      head,
      base,
      title: String(ctx.body.title ?? ''),
      body: String(ctx.body.body ?? ''),
      authorId: actorId,
      state: 'open',
      merged: false,
      mergedAt: null,
      mergeSha: null,
      frozenHead: null,
      draft: ctx.body.draft === true,
      touched: null,
      updatedAtPinned: null,
    };
    e.prs.set(p.number, p);
    return [201, await this.pullJson(e, p)];
  }

  /**
   * GitHub's merge check under the rulesets on the base branch: the pull_request rule, and (v0.5)
   * the required_status_checks rule, whose every context must pass on the head.
   */
  private async mergePull(e: ERepo, p: EPr, ctx: Ctx, actor: Actor, actorId: number): Promise<Reply> {
    this.mergeBodies.push({ ...ctx.body });
    if (p.state !== 'open') return [405, { message: 'Pull Request is not mergeable' }];
    const { head, baseTip } = await this.pullShas(e, p);
    if (typeof ctx.body.sha === 'string' && ctx.body.sha !== head) {
      return [409, { message: 'Head branch was modified. Review and try the merge again.' }];
    }
    const method = String(ctx.body.merge_method ?? 'merge');
    const baseRef = `refs/heads/${p.base}`;
    for (const rs of e.rulesets.filter((x) => rulesetApplies(x, baseRef, e.defaultBranch))) {
      if (bypassFor(rs, actor) !== 'never') continue;
      for (const rule of rs.rules.filter((r) => r.type === 'required_status_checks')) {
        const required = rule.parameters?.required_status_checks;
        for (const c of Array.isArray(required) ? (required as { context?: unknown }[]) : []) {
          if (!this.requiredCheckPasses(e, head, String(c.context))) {
            return [
              405,
              { message: `Repository rule violations found\n\nRequired status check "${c.context}" is expected.` },
            ];
          }
        }
      }
      for (const rule of rs.rules.filter((r) => r.type === 'pull_request')) {
        const prm = rule.parameters ?? {};
        const allowed = prm.allowed_merge_methods;
        if (Array.isArray(allowed) && !allowed.includes(method)) return [405, { message: 'Merge method not allowed' }];
        const latest = new Map<number, EReview>();
        for (const r of e.reviews.get(p.number) ?? [])
          if (r.state !== 'COMMENTED' && r.state !== 'PENDING') latest.set(r.authorId, r);
        const lastPusher = [...e.activity].reverse().find((a) => a.ref === `refs/heads/${p.head}`)?.actorId;
        const approvals = [...latest.values()].filter(
          (r) =>
            r.state === 'APPROVED' &&
            r.authorId !== p.authorId &&
            (prm.dismiss_stale_reviews_on_push !== true || r.commitId === head) &&
            (prm.require_last_push_approval !== true || r.authorId !== lastPusher),
        );
        if ([...latest.values()].some((r) => r.state === 'CHANGES_REQUESTED')) {
          return [405, { message: 'Repository rule violations found\n\nChanges must be made through a pull request.' }];
        }
        // Issue #35: the last-push approval asks for one approval from someone other than the last
        // pusher even when the count is 0 (REST: "the most recent reviewable push must be approved").
        const needed = Math.max(
          Number(prm.required_approving_review_count ?? 0),
          prm.require_last_push_approval === true ? 1 : 0,
        );
        if (approvals.length < needed) {
          return [405, { message: 'Repository rule violations found\n\nAt least 1 approving review is required.' }];
        }
        if (prm.require_code_owner_review === true) {
          const owners = await this.codeOwners(e, baseTip);
          if (!approvals.some((r) => owners.has(r.authorId))) {
            return [405, { message: 'Repository rule violations found\n\nReview required from code owners.' }];
          }
        }
      }
    }
    if ((await git(['merge-tree', '--write-tree', baseTip, head], { gitDir: e.origin, check: false })).code !== 0) {
      return [405, { message: 'Pull Request is not mergeable' }];
    }
    const tree = (await git(['rev-parse', `${head}^{tree}`], { gitDir: e.origin })).stdout.trim();
    const title = String(ctx.body.commit_title ?? p.title);
    const body = typeof ctx.body.commit_message === 'string' ? ['-m', ctx.body.commit_message] : [];
    const sha = (
      await git(['commit-tree', tree, '-p', baseTip, '-m', title, ...body], { gitDir: e.origin })
    ).stdout.trim();
    await git(['update-ref', baseRef, sha, baseTip], { gitDir: e.origin });
    this.activity(e, baseRef, baseTip, sha, 'pr_merge', actorId);
    p.state = 'closed';
    p.merged = true;
    p.mergedAt = new Date().toISOString();
    p.mergeSha = sha;
    p.frozenHead = head;
    return [200, { sha, merged: true, message: 'Pull Request successfully merged' }];
  }

  /**
   * A required check passes as GitHub counts it: the latest check run of that name on `sha` is
   * completed `success`, `neutral` or `skipped`, or else the latest status of that context is
   * `success`. Anything else, missing included, blocks the merge.
   */
  private requiredCheckPasses(e: ERepo, sha: string, name: string): boolean {
    const run = e.checkRuns.filter((c) => c.sha === sha && c.name === name).sort((a, b) => b.id - a.id)[0];
    if (run) return run.status === 'completed' && ['success', 'neutral', 'skipped'].includes(run.conclusion ?? '');
    const status = e.statuses.filter((x) => x.sha === sha && x.context === name).sort((a, b) => b.id - a.id)[0];
    return status?.state === 'success';
  }

  /** User IDs named in `CODEOWNERS` (`* @login` lines) at `sha`. */
  private async codeOwners(e: ERepo, sha: string): Promise<Set<number>> {
    const out = new Set<number>();
    for (const path of ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS']) {
      const r = await git(['cat-file', 'blob', `${sha}:${path}`], { gitDir: e.origin, check: false });
      if (r.code !== 0) continue;
      for (const line of r.stdout.split('\n')) {
        const [pattern, ...owners] = line.trim().split(/\s+/);
        if (pattern !== '*') continue;
        for (const o of owners) {
          const u = [...this.usersById.values()].find((x) => `@${x.login}` === o);
          if (u) out.add(u.id);
        }
      }
      break;
    }
    return out;
  }
}
