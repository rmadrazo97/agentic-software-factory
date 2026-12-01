// The forge calls the sensor makes, with the job's own token (contents, pull requests and issues of
// this one repo). REST only, over the injected fetch: tests run it against an in-memory fake.
// The sensor never merges, approves, closes or comments: it opens a branch, a pull request with a
// reviewer, and issues. What it writes is listed by the caller (`monitor.ts`), never by a response.

import type { FetchLike } from './fetch.js';

export interface SensorPull {
  readonly number: number;
  readonly open: boolean;
  readonly branch: string;
  readonly createdAt: Date;
}

export interface ChangeRequest {
  readonly branch: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly message: string;
  readonly title: string;
  readonly body: string;
  /** `@login` or `@org/team`. */
  readonly reviewer: string;
}

export interface Forge {
  /** The sensor's pull requests (head branch under `script-monitor/`), newest first, open and closed. */
  sensorPulls(): Promise<SensorPull[]>;
  /** Titles of open issues carrying the sensor's label. */
  openIssueTitles(): Promise<ReadonlySet<string>>;
  /** Branch from the base head, one commit with `files`, a pull request, the reviewer. Returns its number. */
  openChange(c: ChangeRequest): Promise<number>;
  openIssue(i: { title: string; body: string; owner: string }): Promise<void>;
}

export class ForgeError extends Error {
  override readonly name = 'ForgeError';
}

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;

export interface GithubForgeOptions {
  /** `GITHUB_API_URL`, e.g. `https://api.github.com`. */
  api: string;
  /** `owner/name`. */
  repo: string;
  /** The default branch the job read the inventory from. */
  base: string;
  token: string;
  timeoutMs: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The GitHub REST implementation (docs.github.com/en/rest: git data, pulls, issues). */
export function githubForge(fetch: FetchLike, o: GithubForgeOptions): Forge {
  if (!REPO_RE.test(o.repo)) throw new ForgeError('repository must be owner/name');
  if (!BRANCH_RE.test(o.base)) throw new ForgeError('base branch name is not plain');
  const api = new URL(o.api);
  if (api.protocol !== 'https:') throw new ForgeError('the forge API must be https');
  const root = `${api.origin}${api.pathname.replace(/\/$/, '')}/repos/${o.repo}`;

  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs);
    try {
      const res = await fetch(`${root}${path}`, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${o.token}`,
          'x-github-api-version': '2022-11-28',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel().catch(() => undefined);
        throw new ForgeError(`${method} ${path.split('?')[0]} answered ${res.status}`);
      }
      if (res.status === 204) return null;
      return (await res.json()) as unknown;
    } catch (e) {
      if (e instanceof ForgeError) throw e;
      throw new ForgeError(`${method} ${path.split('?')[0]} failed`);
    } finally {
      clearTimeout(timer);
    }
  }

  function sha(v: unknown, where: string): string {
    if (typeof v !== 'string' || !/^[0-9a-f]{40,64}$/.test(v)) throw new ForgeError(`${where}: no SHA`);
    return v;
  }

  return {
    async sensorPulls() {
      const list = await call('GET', '/pulls?state=all&sort=created&direction=desc&per_page=100');
      if (!Array.isArray(list)) throw new ForgeError('pulls: not a list');
      const out: SensorPull[] = [];
      for (const p of list) {
        if (!isRecord(p) || !isRecord(p.head) || typeof p.head.ref !== 'string') continue;
        if (!p.head.ref.startsWith('script-monitor/')) continue;
        if (typeof p.number !== 'number' || typeof p.created_at !== 'string') continue;
        out.push({
          number: p.number,
          open: p.state === 'open',
          branch: p.head.ref,
          createdAt: new Date(p.created_at),
        });
      }
      return out;
    },
    async openIssueTitles() {
      const list = await call('GET', '/issues?state=open&labels=script-monitor&per_page=100');
      if (!Array.isArray(list)) throw new ForgeError('issues: not a list');
      const out = new Set<string>();
      for (const i of list) {
        if (isRecord(i) && i.pull_request === undefined && typeof i.title === 'string') out.add(i.title);
      }
      return out;
    },
    async openChange(c) {
      if (!BRANCH_RE.test(c.branch) || !c.branch.startsWith('script-monitor/')) {
        throw new ForgeError('branch outside script-monitor/');
      }
      const ref = await call('GET', `/git/ref/heads/${encodeURIComponent(o.base)}`);
      const baseSha = sha(isRecord(ref) && isRecord(ref.object) ? ref.object.sha : undefined, 'ref');
      const commit = await call('GET', `/git/commits/${baseSha}`);
      const baseTree = sha(isRecord(commit) && isRecord(commit.tree) ? commit.tree.sha : undefined, 'commit');
      const tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = [];
      for (const f of c.files) {
        const blob = await call('POST', '/git/blobs', {
          content: Buffer.from(f.bytes).toString('base64'),
          encoding: 'base64',
        });
        tree.push({
          path: f.path,
          mode: '100644',
          type: 'blob',
          sha: sha(isRecord(blob) ? blob.sha : undefined, 'blob'),
        });
      }
      const newTree = await call('POST', '/git/trees', { base_tree: baseTree, tree });
      const treeSha = sha(isRecord(newTree) ? newTree.sha : undefined, 'tree');
      const newCommit = await call('POST', '/git/commits', { message: c.message, tree: treeSha, parents: [baseSha] });
      const commitSha = sha(isRecord(newCommit) ? newCommit.sha : undefined, 'commit');
      await call('POST', '/git/refs', { ref: `refs/heads/${c.branch}`, sha: commitSha });
      const pr = await call('POST', '/pulls', { title: c.title, head: c.branch, base: o.base, body: c.body });
      const number = isRecord(pr) ? pr.number : undefined;
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1)
        throw new ForgeError('pull: no number');
      const [who, team] = c.reviewer.slice(1).split('/');
      await call(
        'POST',
        `/pulls/${number}/requested_reviewers`,
        team === undefined ? { reviewers: [who] } : { team_reviewers: [team] },
      );
      return number;
    },
    async openIssue(i) {
      // A team cannot be an assignee: it is named in the body instead.
      const assignees = i.owner.includes('/') ? [] : [i.owner.slice(1)];
      await call('POST', '/issues', { title: i.title, body: i.body, labels: ['script-monitor'], assignees });
    },
  };
}
