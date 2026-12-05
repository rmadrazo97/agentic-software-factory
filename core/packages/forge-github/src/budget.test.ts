// Review M3: the service's forge polling stays inside GitHub's rate limit (5,000 requests an hour
// per App installation). Polled reads are conditional (ETag), so an unchanged answer is a 304,
// which GitHub does not count; only heads that changed are read again in full.
//
// Two parts: the adapter against the git-backed emulator (what is re-read, and that a 304 is
// what comes back), and an hour of the service's cadence against a small in-memory GitHub that
// answers ETags the same way, counting what GitHub would count.
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitFiles, type Repo } from '@asf/seams';
import nock from 'nock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubForge } from './forge.js';
import { makeEnv, OWNER, type TestEnv } from './testing/setup.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 30_000 });

/** GitHub's primary rate limit for an App installation (requests per hour). */
const GITHUB_HOURLY_LIMIT = 5000;

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

describe('conditional reads against the emulator (review M3)', () => {
  it('a second poll is all 304s and re-reads no pull request; a push re-reads only that head', async () => {
    env = await makeEnv({ pageSize: 100 });
    const e = env;
    const { gitDir } = await e.forge.mirror(e.repo);
    for (const k of ['1', '2', '3']) {
      const c = await commitFiles(gitDir, { parent: e.initial, files: { [`${k}.txt`]: k }, message: k });
      await e.forge.push(e.repo, gitDir, c, `factory/ASF-${k}-r`, null);
      await e.forge.openOrUpdatePR(e.repo, { branch: `factory/ASF-${k}-r`, title: `ASF-${k}`, body: 'b' });
    }
    const poll = async () => {
      const prs = await e.forge.listOpenPRs(e.repo);
      await e.forge.listBranches(e.repo);
      for (const p of prs) await e.forge.checks(e.repo, p.headSha);
      return prs;
    };
    expect(await poll()).toHaveLength(3);
    const mark = e.emu.calls.length;
    await poll();
    const second = e.emu.calls.slice(mark).filter((c) => c.auth === 'installation');
    expect(second.length).toBeGreaterThan(0);
    // Every read came back 304, and no pull request was read in full again.
    expect(second.filter((c) => c.status !== 304)).toEqual([]);
    expect(second.some((c) => /\/pulls\/\d+$/.test(c.path))).toBe(false);

    const moved = await e.emu.pushAs(e.repo, 'factory/ASF-2-r', OWNER.id, { 'more.txt': 'x' });
    const mark2 = e.emu.calls.length;
    const prs = await poll();
    expect(prs.find((p) => p.headRef === 'factory/ASF-2-r')?.headSha).toBe(moved);
    const full = e.emu.calls.slice(mark2).filter((c) => /\/pulls\/\d+$/.test(c.path));
    expect(full.map((c) => c.path)).toEqual([`/repos/owner/app/pulls/${prs.find((p) => p.headSha === moved)?.number}`]);
  });
});

// ---- an hour of polling against a small in-memory GitHub ----

const API = 'https://api.budget.test';

interface FakePull {
  number: number;
  head: string;
  sha: string;
  updatedAt: number;
}

/** Just enough of GitHub for the polled reads, with ETags and 304s, counting every answer. */
class TinyGitHub {
  readonly answers: { method: string; path: string; status: number }[] = [];
  readonly pulls: FakePull[] = [];
  readonly branches = new Map<string, string>();
  readonly checks = new Map<string, { id: number; name: string; status: string; conclusion: string | null }[]>();
  readonly statuses = new Map<string, { id: number; context: string; state: string; creator: { login: string } }[]>();
  private nextId = 1;
  main = this.sha();

  sha(): string {
    return randomBytes(20).toString('hex');
  }

  /** A person's push to a session branch: a new head with a finished check. */
  push(branch: string): string {
    const sha = this.sha();
    this.branches.set(branch, sha);
    this.checks.set(sha, [{ id: this.nextId++, name: 'ci', status: 'completed', conclusion: 'success' }]);
    const p = this.pulls.find((x) => x.head === branch);
    if (p) {
      p.sha = sha;
      p.updatedAt += 1;
    }
    return sha;
  }

  open(branch: string): void {
    const sha = this.push(branch);
    this.pulls.push({ number: this.pulls.length + 1, head: branch, sha, updatedAt: 1 });
  }

  private pull(p: FakePull) {
    return {
      number: p.number,
      title: p.head,
      state: 'open',
      draft: false,
      merged: false,
      merged_at: null,
      user: { id: OWNER.id, login: OWNER.login },
      head: { ref: p.head, sha: p.sha },
      base: { ref: 'main', sha: this.main },
      additions: 1,
      deletions: 0,
      mergeable: true,
      updated_at: `2026-12-01T00:00:${String(p.updatedAt).padStart(2, '0')}Z#${p.updatedAt}`,
    };
  }

  private route(method: string, path: string): [number, unknown] {
    if (method === 'GET' && path === '/repos/owner/app/installation') {
      return [
        200,
        {
          id: 7,
          account: { id: OWNER.id },
          permissions: {
            contents: 'write',
            pull_requests: 'write',
            statuses: 'write',
            checks: 'read',
            metadata: 'read',
          },
        },
      ];
    }
    // S-L6: the App's slug, read once, so its own `factory/*` statuses are told from anyone else's.
    if (method === 'GET' && path === '/app') return [200, { id: 1, slug: 'asf-factory' }];
    if (method === 'POST' && path === '/app/installations/7/access_tokens') {
      return [
        201,
        {
          token: `ghs_${randomBytes(16).toString('hex')}`,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          permissions: {},
        },
      ];
    }
    const r = /^\/repos\/owner\/app(\/.*)?$/.exec(path);
    if (!r) return [404, { message: 'Not Found' }];
    const rest = r[1] ?? '';
    if (method === 'GET' && rest === '') return [200, { default_branch: 'main' }];
    if (method === 'GET' && rest === '/git/ref/heads/main') {
      return [200, { ref: 'refs/heads/main', object: { sha: this.main, type: 'commit' } }];
    }
    if (method === 'GET' && rest === '/pulls') return [200, this.pulls.map((p) => this.pull(p))];
    let m = /^\/pulls\/(\d+)(\/files|\/reviews)?$/.exec(rest);
    if (method === 'GET' && m) {
      const p = this.pulls.find((x) => x.number === Number(m?.[1]));
      if (!p) return [404, { message: 'Not Found' }];
      if (m[2] === '/files') return [200, [{ filename: `${p.head}.txt`, additions: 1, deletions: 0 }]];
      if (m[2] === '/reviews') return [200, []];
      return [200, this.pull(p)];
    }
    if (method === 'GET' && /^\/compare\//.test(rest)) return [200, { merge_base_commit: { sha: this.main } }];
    if (method === 'GET' && rest === '/branches') {
      return [200, [...this.branches].map(([name, sha]) => ({ name, commit: { sha } }))];
    }
    if (method === 'GET' && rest === '/activity') {
      return [
        200,
        [...this.branches].map(([name, sha], i) => ({
          id: i,
          ref: `refs/heads/${name}`,
          after: sha,
          activity_type: 'push',
          actor: { id: OWNER.id },
        })),
      ];
    }
    m = /^\/commits\/([0-9a-f]{40})(\/check-runs|\/statuses)?$/.exec(rest);
    if (method === 'GET' && m) {
      if (m[2] === '/check-runs') {
        const runs = this.checks.get(m[1] as string) ?? [];
        return [200, { total_count: runs.length, check_runs: runs }];
      }
      if (m[2] === '/statuses') return [200, [...(this.statuses.get(m[1] as string) ?? [])].reverse()];
      return [200, { sha: m[1], author: { id: OWNER.id } }];
    }
    m = /^\/statuses\/([0-9a-f]{40})$/.exec(rest);
    if (method === 'POST' && m) {
      const list = this.statuses.get(m[1] as string) ?? [];
      list.push({
        id: this.nextId++,
        context: 'factory/review-slot',
        state: 'success',
        creator: { login: 'asf-factory[bot]' },
      });
      this.statuses.set(m[1] as string, list);
      return [201, {}];
    }
    return [404, { message: 'Not Found' }];
  }

  start(): void {
    nock.disableNetConnect();
    const scope = nock(API).persist();
    for (const method of ['GET', 'POST']) {
      scope.intercept(/.*/, method).reply(async (req: Request) => {
        const path = decodeURIComponent(new URL(req.url).pathname);
        const [status, body] = this.route(req.method, path);
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        let out: [number, unknown, Record<string, string>] = [status, body, headers];
        if (req.method === 'GET' && status === 200) {
          const etag = `W/"${createHash('sha1').update(JSON.stringify(body)).digest('hex')}"`;
          headers.etag = etag;
          if (req.headers.get('if-none-match') === etag) out = [304, '', { etag }];
        }
        this.answers.push({ method: req.method, path, status: out[0] });
        return out;
      });
    }
  }

  stop(): void {
    nock.cleanAll();
    nock.enableNetConnect();
  }

  /** What GitHub counts against the hourly limit: every answer except a 304. */
  counted(): number {
    return this.answers.filter((a) => a.status !== 304).length;
  }
}

describe('request budget per hour (review M3)', () => {
  it('10 open session pull requests, an hour of the service’s polling: well under 5,000 counted requests', async () => {
    const gh = new TinyGitHub();
    for (let n = 1; n <= 10; n++) gh.open(`session/ASF-${n}`);
    for (let n = 0; n < 5; n++) gh.branches.set(`feature/${n}`, gh.sha());
    gh.start();
    const mirrorRoot = await mkdtemp(join(tmpdir(), 'asf-budget-'));
    try {
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const forge = new GitHubForge({
        appId: 42,
        privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
        mirrorRoot,
        apiBaseUrl: API,
        retries: 0,
        throttle: false,
      });
      const repo: Repo = { owner: 'owner', name: 'app' };

      // The session lane polls every 60 s (one shared list, checks per lane head, worst case every
      // head every poll); `needsYou` is asked every 15 s by the Slack notifier (list, branches,
      // default branch, reviews and checks per session pull request). A push lands every 5 minutes
      // and its head gets a new slot status.
      const sessionPoll = async () => {
        const prs = await forge.listOpenPRs(repo);
        await forge.listBranches(repo);
        for (const p of prs) await forge.checks(repo, p.headSha);
      };
      const needsYou = async () => {
        const [prs] = await Promise.all([forge.listOpenPRs(repo), forge.listBranches(repo), forge.defaultBranch(repo)]);
        for (const p of prs) await Promise.all([forge.reviews(repo, p.number), forge.checks(repo, p.headSha)]);
      };
      for (let second = 0; second < 3600; second += 15) {
        if (second % 300 === 0 && second > 0) {
          const branch = `session/ASF-${(second / 300) % 10 || 10}`;
          const head = gh.push(branch);
          await forge.setStatus(repo, head, 'factory/review-slot', 'success', 'in review');
        }
        if (second % 60 === 0) await sessionPoll();
        await needsYou();
      }

      const counted = gh.counted();
      const total = gh.answers.length;
      // Without conditional requests the same hour costs every answer (and v0.2 as reviewed
      // polled the lane every 2 seconds on top).
      expect(total).toBeGreaterThan(GITHUB_HOURLY_LIMIT);
      expect(counted).toBeLessThan(GITHUB_HOURLY_LIMIT);
      // With room to spare for runs, publishes and merges.
      expect(counted).toBeLessThan(GITHUB_HOURLY_LIMIT / 5);
      expect(forge.readStats.notModified).toBeGreaterThan(forge.readStats.fresh);
    } finally {
      gh.stop();
      await rm(mirrorRoot, { recursive: true, force: true });
    }
  });
});
