// Test only: a stateful GitHub Issues fake for the nock fixtures (the forge-github emulator's
// approach: nock intercepts the REST base and answers from state). It holds repositories with
// issues and pull requests sharing one numbering, labels (the repo's and each issue's), comments
// and issue events, and checks
// auth the way GitHub does: an RS256 App JWT on App routes, an installation token scoped to the
// repository and to `issues` on issue routes. Response shapes follow GitHub's REST docs for the
// fields the adapter reads (sources: core/.build/notes/ahead-v08-tracker.md).
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import type { Repo } from '@asf/seams';
import nock from 'nock';

export const API = 'https://api.github.com';
export const WEB = 'https://github.com';

type Reply = [number, unknown?, Record<string, string>?];

export interface Person {
  id: number;
  login: string;
  type?: 'User' | 'Bot' | 'Organization' | 'Mannequin';
}

interface EIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  stateReason: string | null;
  labels: string[];
  user: Person | null;
  viaAppId: number | null;
  authorAssociation: string;
  isPr: boolean;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  comments: { id: number; body: string; userId: number; viaAppId: number | null; at?: number }[];
  events: { id: number; event: string; at: number; actorId: number; label?: string; viaAppId: number | null }[];
  /** Transferred: GET answers 301 to this repo and number. */
  movedTo: { repo: Repo; number: number } | null;
  deleted: boolean;
}

interface ERepo {
  repo: Repo;
  installationId: number;
  issues: Map<number, EIssue>;
  nextNumber: number;
  /** Issue #35: the repo's labels, by lower-cased name (GitHub matches label names case-insensitively). */
  labels: Map<string, { id: number; name: string; color: string; description: string | null }>;
}

export interface Write {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

export interface Fault {
  method: string;
  path: RegExp;
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  times: number;
}

export interface FakeIssuesOptions {
  appId?: number;
  /** The App's bot user (author of the App's issues and comments). */
  botId?: number;
  /** Largest page GitHub returns; small values force the adapter to paginate. */
  pageSize?: number;
  /** Start of the fake's clock. GitHub timestamps have whole seconds. */
  start?: Date;
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

export class FakeIssuesServer {
  readonly appId: number;
  readonly botId: number;
  readonly botLogin = 'asf-factory[bot]';
  readonly privateKey: string;
  private readonly publicKey: ReturnType<typeof createPublicKey>;
  private readonly pageSize: number;
  private nowMs: number;
  private readonly repos = new Map<string, ERepo>();
  private readonly installations = new Map<number, Record<string, string>>();
  private readonly tokens = new Map<
    string,
    { installationId: number; repositories: string[] | null; permissions: Record<string, string> }
  >();
  private readonly faults: Fault[] = [];
  private nextId = 5000;
  /** Every REST call (method, path with query) and its answer's status; a 304 costs no allowance. */
  readonly calls: { method: string; path: string; status?: number }[] = [];
  /** Every call that was not a GET, with its JSON body, whether it succeeded or not. */
  readonly writes: Write[] = [];
  /** Tokens minted, with the permissions and repositories each was scoped to. */
  readonly minted: { token: string; permissions: Record<string, string>; repositories: string[] | null }[] = [];
  /** Calls refused for a missing permission. */
  readonly permissionRefusals: string[] = [];
  /** Runs before each call is answered (tests change state mid-poll with it). */
  onRequest: ((method: string, path: string, query: URLSearchParams) => void) | null = null;

  constructor(o: FakeIssuesOptions = {}) {
    this.appId = o.appId ?? 4242;
    this.botId = o.botId ?? 900_001;
    this.pageSize = o.pageSize ?? 100;
    this.nowMs = Math.floor((o.start ?? new Date('2026-11-02T09:00:00Z')).getTime() / 1000) * 1000;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.privateKey = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    this.publicKey = createPublicKey(publicKey.export({ type: 'spki', format: 'pem' }));
  }

  start(): void {
    nock.disableNetConnect();
    const scope = nock(API).persist();
    for (const m of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
      scope.intercept(/.*/, m).reply(async (req: Request) => {
        const headers: Record<string, string> = {};
        req.headers.forEach((v, k) => {
          headers[k] = v;
        });
        const call = this.calls.length;
        const reply = this.conditional(
          req.method,
          headers,
          await this.handle(req.method, req.url, await req.text(), headers),
        );
        Object.assign(this.calls[call] as object, { status: reply[0] });
        return reply;
      });
    }
  }

  stop(): void {
    nock.cleanAll();
    nock.enableNetConnect();
  }

  // ---- clock ----

  now(): Date {
    return new Date(this.nowMs);
  }

  /** Moves the fake's clock forward by whole seconds. */
  advance(seconds = 1): void {
    this.nowMs += seconds * 1000;
  }

  // ---- scripting (what people and other tools do in the tracker) ----

  addRepo(repo: Repo, o: { permissions?: Record<string, string> } = {}): void {
    const installationId = this.nextId++;
    this.installations.set(installationId, o.permissions ?? { issues: 'write', metadata: 'read' });
    this.repos.set(this.key(repo), { repo, installationId, issues: new Map(), nextNumber: 1, labels: new Map() });
  }

  // ---- issue #35: the repo's labels ----

  /** A label a person made on the repo (GitHub's issue page offers only labels that exist). */
  addLabel(repo: Repo, name: string): void {
    this.registerLabel(this.repoOf(repo), name);
  }

  /** A person deleted the label from the repo (issues keep no trace of it here). */
  deleteLabel(repo: Repo, name: string): void {
    this.repoOf(repo).labels.delete(name.toLowerCase());
  }

  /** The repo's labels as GitHub holds them. */
  repoLabels(repo: Repo): { name: string; color: string; description: string | null }[] {
    return [...this.repoOf(repo).labels.values()].map(({ name, color, description }) => ({ name, color, description }));
  }

  private registerLabel(e: ERepo, name: string, color = 'ededed', description: string | null = null): void {
    if (!e.labels.has(name.toLowerCase())) {
      e.labels.set(name.toLowerCase(), { id: this.nextId++, name, color, description });
    }
  }

  setPermissions(repo: Repo, permissions: Record<string, string>): void {
    this.installations.set(this.repoOf(repo).installationId, permissions);
  }

  /**
   * An issue filed in the tracker by `author` (null: a deleted account's record), optionally
   * through an App (`viaAppId`: a support tool filing on a person's behalf).
   */
  fileIssue(
    repo: Repo,
    author: Person | null,
    t: { title: string; body?: string | null; labels?: string[]; viaAppId?: number; authorAssociation?: string },
  ): number {
    const e = this.repoOf(repo);
    for (const l of t.labels ?? []) this.registerLabel(e, l);
    const n = e.nextNumber++;
    e.issues.set(n, {
      id: this.nextId++,
      number: n,
      title: t.title,
      body: t.body === undefined ? '' : t.body,
      state: 'open',
      stateReason: null,
      labels: [...(t.labels ?? [])],
      user: author ? { type: 'User', ...author } : null,
      viaAppId: t.viaAppId ?? null,
      authorAssociation: t.authorAssociation ?? 'NONE',
      isPr: false,
      createdAt: this.nowMs,
      updatedAt: this.nowMs,
      closedAt: null,
      comments: [],
      events: [],
      movedTo: null,
      deleted: false,
    });
    return n;
  }

  /** A pull request: it takes the next issue number, as on GitHub. */
  openPullRequest(repo: Repo, author: Person, labels: string[] = []): number {
    const n = this.fileIssue(repo, author, { title: 'a pull request', labels });
    this.issueOf(repo, n).isPr = true;
    return n;
  }

  close(repo: Repo, n: number, reason: 'completed' | 'not_planned' | 'duplicate' | null, actorId: number): void {
    const i = this.issueOf(repo, n);
    i.state = 'closed';
    i.stateReason = reason;
    i.closedAt = this.nowMs;
    this.touch(i, { event: 'closed', actorId, viaAppId: null });
  }

  reopen(repo: Repo, n: number, actorId: number): void {
    const i = this.issueOf(repo, n);
    i.state = 'open';
    i.stateReason = 'reopened';
    i.closedAt = null;
    this.touch(i, { event: 'reopened', actorId, viaAppId: null });
  }

  label(repo: Repo, n: number, label: string, actorId: number): void {
    const i = this.issueOf(repo, n);
    this.registerLabel(this.repoOf(repo), label);
    if (!i.labels.includes(label)) i.labels.push(label);
    this.touch(i, { event: 'labeled', actorId, viaAppId: null, label });
  }

  unlabel(repo: Repo, n: number, label: string, actorId: number): void {
    const i = this.issueOf(repo, n);
    i.labels = i.labels.filter((l) => l !== label);
    this.touch(i, { event: 'unlabeled', actorId, viaAppId: null, label });
  }

  editBody(repo: Repo, n: number, body: string): void {
    const i = this.issueOf(repo, n);
    i.body = body;
    i.updatedAt = this.nowMs;
  }

  /** A person comments (only AU-1's `acceptSignals` reads comments, to compare them). */
  comment(repo: Repo, n: number, userId: number, body: string, o: { viaAppId?: number } = {}): void {
    const i = this.issueOf(repo, n);
    i.comments.push({ id: this.nextId++, body, userId, viaAppId: o.viaAppId ?? null, at: this.nowMs });
    i.updatedAt = this.nowMs;
  }

  // AU-1: logins the fake answers for user IDs (a filed issue's author is known already).
  readonly logins = new Map<number, string>();
  private loginOf(id: number): string {
    if (id === this.botId) return this.botLogin;
    return this.logins.get(id) ?? `user${id}`;
  }

  transfer(repo: Repo, n: number, to: Repo): number {
    const i = this.issueOf(repo, n);
    const target = this.repoOf(to);
    const m = target.nextNumber++;
    target.issues.set(m, {
      ...i,
      id: this.nextId++,
      number: m,
      labels: [...i.labels],
      movedTo: null,
      events: [],
      comments: [],
    });
    i.movedTo = { repo: to, number: m };
    return m;
  }

  delete(repo: Repo, n: number): void {
    this.issueOf(repo, n).deleted = true;
  }

  /** The next `times` calls matching `method` and `path` answer `status` instead. */
  fail(f: Omit<Fault, 'times'> & { times?: number }): void {
    this.faults.push({ ...f, times: f.times ?? 1 });
  }

  // ---- inspection ----

  issue(
    repo: Repo,
    n: number,
  ): { title: string; body: string; state: string; stateReason: string | null; labels: string[]; comments: string[] } {
    const i = this.issueOf(repo, n);
    return {
      title: i.title,
      body: i.body ?? '',
      state: i.state,
      stateReason: i.stateReason,
      labels: [...i.labels],
      comments: i.comments.map((c) => c.body),
    };
  }

  issueNumbers(repo: Repo): number[] {
    return [...this.repoOf(repo).issues.keys()];
  }

  /** Every text the App wrote anywhere: titles, bodies, comments and labels. */
  appWrittenText(): string[] {
    const out: string[] = [];
    for (const w of this.writes) {
      for (const k of ['title', 'body']) if (typeof w.body[k] === 'string') out.push(w.body[k] as string);
      if (Array.isArray(w.body.labels)) out.push(...(w.body.labels as string[]));
    }
    return out;
  }

  // ---- internals ----

  private key(r: Repo): string {
    return `${r.owner}/${r.name}`.toLowerCase();
  }

  private repoOf(r: Repo): ERepo {
    const e = this.repos.get(this.key(r));
    if (!e) throw new Error('no such repo');
    return e;
  }

  private issueOf(r: Repo, n: number): EIssue {
    const i = this.repoOf(r).issues.get(n);
    if (!i) throw new Error('no such issue');
    return i;
  }

  private touch(i: EIssue, ev: { event: string; actorId: number; viaAppId: number | null; label?: string }): void {
    i.updatedAt = this.nowMs;
    i.events.push({ id: this.nextId++, at: this.nowMs, ...ev });
  }

  private verifyJwt(jwt: string): boolean {
    const parts = jwt.split('.');
    if (parts.length !== 3) return false;
    const [h, p, s] = parts as [string, string, string];
    try {
      const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string };
      if (header.alg !== 'RS256') return false;
      if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), this.publicKey, Buffer.from(s, 'base64url'))) return false;
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as { iss?: unknown; exp?: number };
      const now = Math.floor(Date.now() / 1000);
      return String(claims.iss) === String(this.appId) && (claims.exp ?? 0) > now && (claims.exp ?? 0) - now <= 600;
    } catch {
      return false;
    }
  }

  private auth(headers: Record<string, string>): { kind: 'jwt' } | { kind: 'installation'; token: string } | null {
    const v = headers.authorization;
    if (!v) return null;
    const [scheme, cred] = v.split(' ', 2) as [string, string | undefined];
    if (!cred) return null;
    if (scheme.toLowerCase() === 'bearer' && this.verifyJwt(cred)) return { kind: 'jwt' };
    if ((scheme.toLowerCase() === 'token' || scheme.toLowerCase() === 'bearer') && this.tokens.has(cred)) {
      return { kind: 'installation', token: cred };
    }
    return null;
  }

  /**
   * As GitHub: an ETag on every 200 to a GET (it differs per token), a bodiless 304 when it still
   * holds. With GitHub's own page size it covers the body only (the worst case: a new page shows in
   * `Link` alone); with a test's small pages it covers `Link` too.
   */
  private conditional(method: string, headers: Record<string, string>, reply: Reply): Reply {
    const [status, body, h] = reply;
    if (method !== 'GET' || status !== 200) return reply;
    const etag = `W/"${createHash('sha1')
      .update(JSON.stringify([headers.authorization, body, this.pageSize === 100 ? '' : h?.link]))
      .digest('hex')}"`;
    return headers['if-none-match'] === etag ? [304, undefined, { etag }] : [200, body, { ...h, etag }];
  }

  private async handle(method: string, uri: string, raw: string, headers: Record<string, string>): Promise<Reply> {
    const url = new URL(uri, API);
    let body: Record<string, unknown> = {};
    if (raw.length > 0) body = JSON.parse(raw) as Record<string, unknown>;
    this.calls.push({ method, path: `${url.pathname}${url.search}` });
    if (method !== 'GET') this.writes.push({ method, path: url.pathname, body });
    this.onRequest?.(method, url.pathname, url.searchParams);
    const fault = this.faults.find((f) => f.method === method && f.path.test(url.pathname) && f.times > 0);
    if (fault) {
      fault.times -= 1;
      return [fault.status, fault.body ?? { message: 'fault' }, fault.headers ?? {}];
    }
    try {
      return this.route(method, url, body, this.auth(headers));
    } catch (err) {
      return [500, { message: `fake: ${(err as Error).message}` }];
    }
  }

  private mintToken(installationId: number, body: Record<string, unknown>): Reply {
    const held = this.installations.get(installationId);
    if (!held) return [404, { message: 'Not Found' }];
    const names = Array.isArray(body.repositories) ? (body.repositories as string[]) : null;
    if (names) {
      for (const n of names) {
        const ok = [...this.repos.values()].some((e) => e.installationId === installationId && e.repo.name === n);
        if (!ok) return [422, { message: 'There is at least one repository that does not exist or is not accessible' }];
      }
    }
    let permissions = { ...held };
    if (body.permissions && typeof body.permissions === 'object') {
      permissions = {};
      for (const [k, v] of Object.entries(body.permissions as Record<string, unknown>)) {
        const h = held[k];
        const ok = v === 'read' ? h === 'read' || h === 'write' : v === 'write' && h === 'write';
        if (!ok) return [422, { message: 'The permissions requested are not granted to this installation.' }];
        permissions[k] = v as string;
      }
    }
    const token = `ghs_${randomBytes(18).toString('base64url')}`;
    this.tokens.set(token, { installationId, repositories: names, permissions });
    this.minted.push({ token, permissions, repositories: names });
    return [201, { token, expires_at: new Date(Date.now() + 3600_000).toISOString(), permissions }];
  }

  private route(
    method: string,
    url: URL,
    body: Record<string, unknown>,
    auth: ReturnType<FakeIssuesServer['auth']>,
  ): Reply {
    const path = url.pathname;
    let m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    if (m && method === 'POST') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      return this.mintToken(Number(m[1]), body);
    }
    m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!m) return [404, { message: 'Not Found' }];
    const e = this.repos.get(this.key({ owner: m[1] as string, name: m[2] as string }));
    const rest = m[3] ?? '';
    if (rest === '/installation' && method === 'GET') {
      if (auth?.kind !== 'jwt') return [401, { message: 'A JSON web token could not be decoded' }];
      if (!e) return [404, { message: 'Not Found' }];
      return [200, { id: e.installationId, permissions: this.installations.get(e.installationId) ?? {} }];
    }
    if (auth?.kind !== 'installation') return [401, { message: 'Bad credentials' }];
    if (!e) return [404, { message: 'Not Found' }];
    const t = this.tokens.get(auth.token);
    if (!t || t.installationId !== e.installationId || (t.repositories && !t.repositories.includes(e.repo.name))) {
      return [403, { message: 'Resource not accessible by integration' }];
    }
    const need = method === 'GET' ? 'read' : 'write';
    const has = t.permissions.issues;
    if (!(has === 'write' || (need === 'read' && has === 'read'))) {
      this.permissionRefusals.push(`${method} ${path} issues:${need}`);
      return [403, { message: 'Resource not accessible by integration' }];
    }
    return this.issueRoute(e, method, rest, url.searchParams, body);
  }

  private issueJson(e: ERepo, i: EIssue): Record<string, unknown> {
    const repoUrl = `${API}/repos/${e.repo.owner}/${e.repo.name}`;
    return {
      id: i.id,
      node_id: `I_${i.id}`,
      url: `${repoUrl}/issues/${i.number}`,
      repository_url: repoUrl,
      html_url: `${WEB}/${e.repo.owner}/${e.repo.name}/${i.isPr ? 'pull' : 'issues'}/${i.number}`,
      number: i.number,
      title: i.title,
      body: i.body,
      state: i.state,
      state_reason: i.stateReason,
      locked: false,
      labels: i.labels.map((name, idx) => ({ id: idx + 1, name, color: 'ededed', default: false })),
      user: i.user ? { login: i.user.login, id: i.user.id, type: i.user.type ?? 'User', site_admin: false } : null,
      author_association: i.authorAssociation,
      performed_via_github_app: i.viaAppId === null ? null : { id: i.viaAppId, slug: `app-${i.viaAppId}` },
      comments: i.comments.length,
      created_at: iso(i.createdAt),
      updated_at: iso(i.updatedAt),
      closed_at: i.closedAt === null ? null : iso(i.closedAt),
      ...(i.isPr ? { pull_request: { url: `${repoUrl}/pulls/${i.number}`, merged_at: null } } : {}),
    };
  }

  private page<T>(all: T[], q: URLSearchParams, base: string): Reply {
    const per = Math.min(Number(q.get('per_page') ?? 30) || 30, this.pageSize);
    const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
    const slice = all.slice((page - 1) * per, page * per);
    const h: Record<string, string> = {};
    if (page * per < all.length) {
      const next = new URLSearchParams(q);
      next.set('page', String(page + 1));
      next.set('per_page', String(per));
      h.link = `<${base}?${next.toString()}>; rel="next"`;
    }
    return [200, slice, h];
  }

  private issueRoute(e: ERepo, method: string, rest: string, q: URLSearchParams, body: Record<string, unknown>): Reply {
    const base = `${API}/repos/${e.repo.owner}/${e.repo.name}`;
    if (rest === '/issues' && method === 'GET') {
      const want = (q.get('labels') ?? '').split(',').filter((l) => l.length > 0);
      const state = q.get('state') ?? 'open';
      const since = q.get('since');
      const sinceMs = since ? new Date(since).getTime() : null;
      if (since && Number.isNaN(sinceMs)) return [422, { message: 'Validation Failed' }];
      let list = [...e.issues.values()].filter(
        (i) =>
          !i.deleted &&
          !i.movedTo &&
          want.every((l) => i.labels.includes(l)) &&
          (state === 'all' || i.state === state) &&
          // GitHub reads `since` as "updated at or after" (the adapter asks a second early anyway).
          (sinceMs === null || i.updatedAt >= sinceMs),
      );
      const sort = q.get('sort') ?? 'created';
      const dir = q.get('direction') ?? 'desc';
      const keyOf = (i: EIssue): number => (sort === 'updated' ? i.updatedAt : i.createdAt);
      list = list.sort((a, b) => (keyOf(a) - keyOf(b) || a.number - b.number) * (dir === 'asc' ? 1 : -1));
      return this.page(
        list.map((i) => this.issueJson(e, i)),
        q,
        `${base}/issues`,
      );
    }
    if (rest === '/issues' && method === 'POST') {
      if (typeof body.title !== 'string' || body.title.length === 0 || body.title.length > 256) {
        return [422, { message: 'Validation Failed' }];
      }
      if (body.body !== undefined && (typeof body.body !== 'string' || body.body.length > 65536)) {
        return [422, { message: 'Validation Failed' }];
      }
      const n = this.fileIssue(
        e.repo,
        { id: this.botId, login: this.botLogin, type: 'Bot' },
        {
          title: body.title,
          body: (body.body as string | undefined) ?? null,
          labels: Array.isArray(body.labels) ? (body.labels as string[]) : [],
          viaAppId: this.appId,
        },
      );
      return [201, this.issueJson(e, this.issueOf(e.repo, n))];
    }
    // Issue #35: one label by name, and a new label (422 `already_exists` when the name is taken).
    const lm = /^\/labels\/([^/]+)$/.exec(rest);
    if (lm && method === 'GET') {
      const l = e.labels.get(decodeURIComponent(lm[1] as string).toLowerCase());
      if (!l) return [404, { message: 'Not Found' }];
      return [200, { id: l.id, name: l.name, color: l.color, description: l.description, default: false }];
    }
    if (rest === '/labels' && method === 'POST') {
      const name = body.name;
      const color = body.color ?? 'ededed';
      const description = body.description ?? null;
      if (typeof name !== 'string' || name.length === 0 || name.length > 50) {
        return [422, { message: 'Validation Failed' }];
      }
      if (typeof color !== 'string' || !/^[0-9a-fA-F]{6}$/.test(color)) return [422, { message: 'Validation Failed' }];
      if (description !== null && (typeof description !== 'string' || description.length > 100)) {
        return [422, { message: 'Validation Failed' }];
      }
      if (e.labels.has(name.toLowerCase())) {
        return [
          422,
          { message: 'Validation Failed', errors: [{ resource: 'Label', code: 'already_exists', field: 'name' }] },
        ];
      }
      this.registerLabel(e, name, color, description as string | null);
      const l = e.labels.get(name.toLowerCase()) as { id: number; name: string; color: string };
      return [201, { id: l.id, name: l.name, color: l.color, description, default: false }];
    }
    const m = /^\/issues\/(\d+)(\/[a-z]+)?$/.exec(rest);
    if (!m) return [404, { message: 'Not Found' }];
    const i = e.issues.get(Number(m[1]));
    const sub = m[2] ?? '';
    if (!i) return [404, { message: 'Not Found' }];
    if (i.deleted) return [410, { message: 'This issue was deleted' }];
    if (i.movedTo) {
      const to = i.movedTo;
      return [
        301,
        { message: 'Moved Permanently', url: `${API}/repos/${to.repo.owner}/${to.repo.name}/issues/${to.number}` },
        { location: `${API}/repos/${to.repo.owner}/${to.repo.name}/issues/${to.number}` },
      ];
    }
    if (sub === '' && method === 'GET') return [200, this.issueJson(e, i)];
    if (sub === '' && method === 'PATCH') {
      if (body.state === 'closed' || body.state === 'open') {
        i.state = body.state;
        i.stateReason = typeof body.state_reason === 'string' ? body.state_reason : null;
        i.closedAt = body.state === 'closed' ? this.nowMs : null;
        this.touch(i, {
          event: body.state === 'closed' ? 'closed' : 'reopened',
          actorId: this.botId,
          viaAppId: this.appId,
        });
      }
      if (typeof body.title === 'string') i.title = body.title;
      if (typeof body.body === 'string') i.body = body.body;
      i.updatedAt = this.nowMs;
      return [200, this.issueJson(e, i)];
    }
    if (sub === '/events' && method === 'GET') {
      const events = i.events.map((ev) => ({
        id: ev.id,
        event: ev.event,
        // AU-1: the actor's type and known login, as GitHub answers them.
        actor: { id: ev.actorId, login: this.loginOf(ev.actorId), type: ev.actorId === this.botId ? 'Bot' : 'User' },
        created_at: iso(ev.at),
        performed_via_github_app: ev.viaAppId === null ? null : { id: ev.viaAppId },
        ...(ev.label ? { label: { name: ev.label, color: 'ededed' } } : {}),
      }));
      return this.page(events, q, `${base}/issues/${i.number}/events`);
    }
    if (sub === '/labels' && method === 'POST') {
      const labels = Array.isArray(body.labels) ? (body.labels as unknown[]) : null;
      if (!labels || labels.some((l) => typeof l !== 'string')) return [422, { message: 'Validation Failed' }];
      for (const l of labels as string[]) {
        this.registerLabel(e, l);
        if (i.labels.includes(l)) continue;
        i.labels.push(l);
        this.touch(i, { event: 'labeled', actorId: this.botId, viaAppId: this.appId, label: l });
      }
      return [200, i.labels.map((name, idx) => ({ id: idx + 1, name }))];
    }
    // AU-1: the comments, as GitHub lists them (oldest first).
    if (sub === '/comments' && method === 'GET') {
      const comments = i.comments.map((c) => ({
        id: c.id,
        body: c.body,
        user: { id: c.userId, login: this.loginOf(c.userId), type: c.userId === this.botId ? 'Bot' : 'User' },
        created_at: iso(c.at ?? i.updatedAt),
        performed_via_github_app: c.viaAppId === null ? null : { id: c.viaAppId },
      }));
      return this.page(comments, q, `${base}/issues/${i.number}/comments`);
    }
    if (sub === '/comments' && method === 'POST') {
      if (typeof body.body !== 'string' || body.body.length === 0) return [422, { message: 'Validation Failed' }];
      const c = { id: this.nextId++, body: body.body, userId: this.botId, viaAppId: this.appId, at: this.nowMs };
      i.comments.push(c);
      i.updatedAt = this.nowMs;
      return [201, { id: c.id, body: c.body, user: { id: this.botId, login: this.botLogin, type: 'Bot' } }];
    }
    return [404, { message: 'Not Found' }];
  }
}
