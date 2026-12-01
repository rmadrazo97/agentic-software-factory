// Fakes for the sensor's outside world, behind one injected `fetch`: script hosts (a CDN), the
// forge's REST API and the factory's `alert` endpoint. No socket is opened. The forge fake keeps a
// real tree per commit, so a test can list exactly which paths a sensor pull request writes. The
// factory fake checks signatures with its own copy of TRG's scheme (`@asf/webhooks` verify.ts).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { type AlertFieldSpec, type AlertFieldValue, SCRIPT_MONITOR_ALERT_FIELDS } from '../contract.js';
import type { FetchLike } from '../sensor/fetch.js';

export const FORGE_API = 'https://api.forge.test';
export const REPO = 'acme/shop';
export const BASE = 'main';
export const TOKEN = 'job-token-not-a-secret';
export const FACTORY_URL = 'https://factory.test/v1/hooks/script-monitor';
export const FACTORY_SOURCE = 'script-monitor';
export const ALERT_SECRET = 'an-alert-secret-of-at-least-32-bytes!!';

export interface CdnResponse {
  status: number;
  body?: Uint8Array | string;
  headers?: Record<string, string>;
  /** Split the body into this many chunks (tests the streaming cap). */
  chunks?: number;
  /** Throw instead of answering (a network error). */
  fail?: 'network' | 'hang';
}

const sha1 = (b: Uint8Array | string): string => createHash('sha1').update(b).digest('hex');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function json(status: number, v: unknown): Response {
  return new Response(v === null ? null : JSON.stringify(v), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// ---- forge ----

interface Commit {
  tree: string;
  parents: string[];
  message: string;
}
export interface FakePull {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  state: 'open' | 'closed';
  merged: boolean;
  createdAt: Date;
  reviewers: string[];
  teamReviewers: string[];
}
export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  state: 'open' | 'closed';
}

export class FakeForge {
  readonly blobs = new Map<string, Uint8Array>();
  readonly trees = new Map<string, Map<string, string>>();
  readonly commits = new Map<string, Commit>();
  readonly refs = new Map<string, string>();
  readonly pulls: FakePull[] = [];
  readonly issues: FakeIssue[] = [];
  /** Every write call, for "the sensor never merges, approves or closes". */
  readonly calls: { method: string; path: string }[] = [];
  #next = 1;
  now: () => Date;

  constructor(files: Record<string, Uint8Array | string>, now: () => Date) {
    this.now = now;
    const tree = new Map<string, string>();
    for (const [p, b] of Object.entries(files)) tree.set(p, this.#blob(typeof b === 'string' ? enc(b) : b));
    const t = this.#tree(tree);
    const c = this.#commit({ tree: t, parents: [], message: 'init' });
    this.refs.set(BASE, c);
  }

  #blob(b: Uint8Array): string {
    const s = sha1(Buffer.concat([Buffer.from('blob\0'), b]));
    this.blobs.set(s, b);
    return s;
  }
  #tree(m: Map<string, string>): string {
    const s = sha1(
      [...m.entries()]
        .sort()
        .map(([p, b]) => `${p}\0${b}`)
        .join('\n'),
    );
    this.trees.set(s, new Map(m));
    return s;
  }
  #commit(c: Commit): string {
    const s = sha1(`${c.tree}\0${c.parents.join(',')}\0${c.message}\0${this.commits.size}`);
    this.commits.set(s, c);
    return s;
  }

  /** The file at the base branch head (what the job's checkout holds). */
  file(path: string, branch = BASE): Uint8Array | null {
    const c = this.commits.get(this.refs.get(branch) as string) as Commit;
    const b = this.trees.get(c.tree)?.get(path);
    return b === undefined ? null : (this.blobs.get(b) as Uint8Array);
  }

  /** Every path at a branch's head, sorted. */
  paths(branch = BASE): string[] {
    const c = this.commits.get(this.refs.get(branch) as string) as Commit;
    return [...(this.trees.get(c.tree) as Map<string, string>).keys()].sort();
  }

  /** Paths a pull request's head changes against its base. */
  changedPaths(n: number): string[] {
    const pr = this.pulls.find((p) => p.number === n) as FakePull;
    const head = this.trees.get((this.commits.get(this.refs.get(pr.head) as string) as Commit).tree) as Map<
      string,
      string
    >;
    const parent = (this.commits.get(this.refs.get(pr.head) as string) as Commit).parents[0] as string;
    const base = this.trees.get((this.commits.get(parent) as Commit).tree) as Map<string, string>;
    const out: string[] = [];
    for (const [p, b] of head) if (base.get(p) !== b) out.push(p);
    for (const p of base.keys()) if (!head.has(p)) out.push(p);
    return out.sort();
  }

  /** A person merges a pull request: the base branch takes its tree. */
  merge(n: number): void {
    const pr = this.pulls.find((p) => p.number === n) as FakePull;
    const headCommit = this.commits.get(this.refs.get(pr.head) as string) as Commit;
    const baseTree = new Map(this.trees.get((this.commits.get(this.refs.get(BASE) as string) as Commit).tree));
    for (const p of this.changedPaths(n)) {
      const b = this.trees.get(headCommit.tree)?.get(p);
      if (b === undefined) baseTree.delete(p);
      else baseTree.set(p, b);
    }
    const c = this.#commit({
      tree: this.#tree(baseTree),
      parents: [this.refs.get(BASE) as string],
      message: `merge #${n}`,
    });
    this.refs.set(BASE, c);
    pr.state = 'closed';
    pr.merged = true;
  }

  /** A person closes a pull request without merging it. */
  close(n: number): void {
    const pr = this.pulls.find((p) => p.number === n) as FakePull;
    pr.state = 'closed';
  }

  async handle(method: string, url: URL, init: RequestInit): Promise<Response> {
    const auth = new Headers(init.headers).get('authorization');
    if (auth !== `Bearer ${TOKEN}`) return json(401, { message: 'Bad credentials' });
    const prefix = `/repos/${REPO}`;
    if (!url.pathname.startsWith(prefix)) return json(404, { message: 'Not Found' });
    const path = url.pathname.slice(prefix.length);
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (method !== 'GET') this.calls.push({ method, path });

    const refMatch = path.match(/^\/git\/ref\/heads\/(.+)$/);
    const commitMatch = path.match(/^\/git\/commits\/([0-9a-f]+)$/);
    const reviewersMatch = path.match(/^\/pulls\/(\d+)\/requested_reviewers$/);
    if (method === 'GET' && refMatch) {
      const sha = this.refs.get(decodeURIComponent(refMatch[1] as string));
      return sha ? json(200, { object: { sha } }) : json(404, {});
    }
    if (method === 'GET' && commitMatch) {
      const c = this.commits.get(commitMatch[1] as string);
      return c ? json(200, { sha: commitMatch[1], tree: { sha: c.tree } }) : json(404, {});
    }
    if (method === 'POST' && path === '/git/blobs') {
      if (body.encoding !== 'base64' || typeof body.content !== 'string') return json(422, {});
      return json(201, { sha: this.#blob(new Uint8Array(Buffer.from(body.content, 'base64'))) });
    }
    if (method === 'POST' && path === '/git/trees') {
      const base = this.trees.get(body.base_tree as string);
      if (!base) return json(422, {});
      const t = new Map(base);
      for (const e of body.tree as { path: string; mode: string; type: string; sha: string }[]) {
        if (e.mode !== '100644' || e.type !== 'blob' || !this.blobs.has(e.sha)) return json(422, {});
        t.set(e.path, e.sha);
      }
      return json(201, { sha: this.#tree(t) });
    }
    if (method === 'POST' && path === '/git/commits') {
      if (!this.trees.has(body.tree as string)) return json(422, {});
      return json(201, {
        sha: this.#commit({
          tree: body.tree as string,
          parents: body.parents as string[],
          message: body.message as string,
        }),
      });
    }
    if (method === 'POST' && path === '/git/refs') {
      const ref = (body.ref as string).replace(/^refs\/heads\//, '');
      if (this.refs.has(ref)) return json(422, { message: 'Reference already exists' });
      this.refs.set(ref, body.sha as string);
      return json(201, { ref: body.ref });
    }
    if (method === 'POST' && path === '/pulls') {
      const number = this.#next++;
      this.pulls.push({
        number,
        title: body.title as string,
        body: body.body as string,
        head: body.head as string,
        base: body.base as string,
        state: 'open',
        merged: false,
        createdAt: this.now(),
        reviewers: [],
        teamReviewers: [],
      });
      return json(201, { number });
    }
    if (method === 'POST' && reviewersMatch) {
      const pr = this.pulls.find((p) => p.number === Number(reviewersMatch[1]));
      if (!pr) return json(404, {});
      pr.reviewers.push(...((body.reviewers as string[] | undefined) ?? []));
      pr.teamReviewers.push(...((body.team_reviewers as string[] | undefined) ?? []));
      return json(201, {});
    }
    if (method === 'GET' && path === '/pulls') {
      const list = [...this.pulls]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.number - a.number)
        .map((p) => ({
          number: p.number,
          state: p.state,
          head: { ref: p.head },
          created_at: p.createdAt.toISOString(),
          title: p.title,
        }));
      return json(200, list);
    }
    if (method === 'GET' && path === '/issues') {
      const list = [
        ...this.issues
          .filter((i) => i.state === 'open' && i.labels.includes('script-monitor'))
          .map((i) => ({ number: i.number, title: i.title })),
        // The issues API lists pull requests too; the sensor must skip them.
        ...this.pulls.map((p) => ({ number: p.number, title: p.title, pull_request: {} })),
      ];
      return json(200, list);
    }
    if (method === 'POST' && path === '/issues') {
      const number = this.#next++;
      this.issues.push({
        number,
        title: body.title as string,
        body: body.body as string,
        labels: body.labels as string[],
        assignees: body.assignees as string[],
        state: 'open',
      });
      return json(201, { number });
    }
    return json(404, { message: 'Not Found' });
  }
}

// ---- factory ----

export type FactoryMode = 'up' | 'down' | 'error' | 'capped';

export interface AcceptedAlert {
  deliveryId: string;
  fields: Record<string, AlertFieldValue>;
  rawBody: string;
}

function checkKind(spec: AlertFieldSpec, v: unknown): boolean {
  switch (spec.kind) {
    case 'id':
      return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(v);
    case 'hex':
      return typeof v === 'string' && /^[0-9a-f]{1,128}$/.test(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));
    case 'bool':
      return typeof v === 'boolean';
  }
}

/** TRG's intake, reduced to what the sensor meets: signature, window, replay, TRG-1 shape. */
export class FakeFactory {
  mode: FactoryMode = 'up';
  readonly accepted: AcceptedAlert[] = [];
  readonly rejected: string[] = [];
  readonly duplicates: string[] = [];
  readonly #ledger = new Set<string>();
  constructor(
    readonly now: () => Date,
    readonly secret = ALERT_SECRET,
  ) {}

  async handle(method: string, url: URL, init: RequestInit): Promise<Response> {
    if (this.mode === 'down') throw new TypeError('fetch failed');
    if (this.mode === 'error') return new Response(null, { status: 500 });
    if (this.mode === 'capped') return new Response(null, { status: 429 });
    if (method !== 'POST' || url.href !== FACTORY_URL) return new Response(null, { status: 404 });
    const h = new Headers(init.headers);
    const raw = Buffer.from(init.body as Uint8Array);
    const sig = h.get('x-asf-signature') ?? '';
    const ts = h.get('x-asf-timestamp') ?? '';
    const delivery = h.get('x-asf-delivery') ?? '';
    if (h.get('content-type') !== 'application/json' || !/^v1=[0-9a-f]{64}$/.test(sig) || !/^[1-9][0-9]{9}$/.test(ts)) {
      this.rejected.push('bad_headers');
      return new Response(null, { status: 400 });
    }
    const mac = createHmac('sha256', this.secret)
      .update(`asf-hook-v1\n${FACTORY_SOURCE}\n${ts}\n${delivery}\n`)
      .update(raw)
      .digest();
    if (!timingSafeEqual(mac, Buffer.from(sig.slice(3), 'hex'))) {
      this.rejected.push('bad_signature');
      return new Response(null, { status: 401 });
    }
    if (Math.abs(this.now().getTime() / 1000 - Number(ts)) > 300) {
      this.rejected.push('stale');
      return new Response(null, { status: 401 });
    }
    const fields = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    const specs = SCRIPT_MONITOR_ALERT_FIELDS as Record<string, AlertFieldSpec>;
    for (const [k, v] of Object.entries(fields)) {
      const spec = specs[k];
      if (!spec || !checkKind(spec, v)) {
        this.rejected.push('bad_shape');
        return new Response(null, { status: 400 });
      }
    }
    for (const k of Object.keys(specs)) {
      if (!Object.hasOwn(fields, k)) {
        this.rejected.push('bad_shape');
        return new Response(null, { status: 400 });
      }
    }
    if (this.#ledger.has(delivery)) {
      this.duplicates.push(delivery);
      return new Response(null, { status: 200 });
    }
    this.#ledger.add(delivery);
    this.accepted.push({
      deliveryId: delivery,
      fields: fields as Record<string, AlertFieldValue>,
      rawBody: raw.toString('utf8'),
    });
    return new Response(null, { status: 202 });
  }
}

// ---- the web: one fetch for all three ----

export class FakeWeb {
  readonly cdn = new Map<string, CdnResponse>();
  readonly requests: { method: string; url: string; redirect: string | undefined }[] = [];
  readonly forge: FakeForge;
  readonly factory: FakeFactory;

  constructor(
    files: Record<string, Uint8Array | string>,
    readonly now: () => Date,
  ) {
    this.forge = new FakeForge(files, now);
    this.factory = new FakeFactory(now);
  }

  readonly fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    this.requests.push({ method, url: url.href, redirect: init.redirect });
    if (init.redirect !== 'manual') throw new Error(`fake web: ${url.href} fetched with redirects followed`);
    if (url.origin === FORGE_API) return this.forge.handle(method, url, init);
    if (url.origin === new URL(FACTORY_URL).origin) return this.factory.handle(method, url, init);
    const r = this.cdn.get(url.href);
    if (!r) return new Response('not found', { status: 404 });
    if (r.fail === 'network') throw new TypeError('fetch failed');
    if (r.fail === 'hang') {
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    const bytes = r.body === undefined ? new Uint8Array(0) : typeof r.body === 'string' ? enc(r.body) : r.body;
    const parts = Math.max(1, r.chunks ?? 1);
    const size = Math.ceil(bytes.byteLength / parts) || 1;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.byteLength; i += size) c.enqueue(bytes.slice(i, i + size));
        c.close();
      },
    });
    return new Response(r.status === 204 || r.status === 304 ? null : stream, {
      status: r.status,
      headers: r.headers ?? {},
    });
  };

  readonly readRepoFile = async (path: string): Promise<Uint8Array | null> => this.forge.file(path);
}

/** A clock a test moves by hand. */
export class Clock {
  constructor(public t: Date) {}
  readonly now = (): Date => new Date(this.t);
  advance(ms: number): void {
    this.t = new Date(this.t.getTime() + ms);
  }
}
