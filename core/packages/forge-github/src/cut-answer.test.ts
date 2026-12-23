// Answers the network cuts short, over a real local server. Octokit hands such a body over as '' (or
// as the text that did arrive) with status 200 and its ETag, so each read must fail, never answer
// with an empty or a short list, and must remember nothing a later 304 would bring back.
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitHubForge } from './forge.js';

const REPO = { owner: 'owner', name: 'app' };
const SHA = 'a'.repeat(40);
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs1',
  format: 'pem',
}) as string;

const person = (id: number) => ({ id, login: `u-${id}`, type: 'User' });
const review = (id: number, state: string) => ({
  id,
  user: person(id),
  state,
  commit_id: SHA,
  body: '',
  submitted_at: '2026-12-01T10:00:00Z',
});

describe('an answer cut short', () => {
  let server: Server;
  /** The JSON of each path (its query left out; `?page=2` kept). Anything else is an empty list. */
  let bodies: Record<string, unknown>;
  /** Paths whose next answers are spoiled: connection cut in the body, cut to text that ends well, or off its shape. */
  let spoil: Record<string, 'cut' | 'half' | 'shape'>;
  let statuses: number[];
  /** Answers left to spoil on a path (absent: every one). */
  let left: Record<string, number>;
  /** App tokens left to cut, and the writes received. */
  let cutTokens: number;
  let writes: string[];

  beforeEach(async () => {
    bodies = {};
    spoil = {};
    statuses = [];
    left = {};
    cutTokens = 0;
    writes = [];
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '', 'http://localhost');
      const json = { 'content-type': 'application/json; charset=utf-8' };
      const send = (status: number, body: unknown) => void res.writeHead(status, json).end(JSON.stringify(body));
      const permissions = { metadata: 'read', checks: 'read', statuses: 'read', pull_requests: 'read' };
      if (url.pathname.endsWith('/installation')) return send(200, { id: 7, permissions });
      if (url.pathname.endsWith('/access_tokens')) {
        const token = { token: 'ghs_fake', expires_at: new Date(Date.now() + 3_600_000).toISOString() };
        if (cutTokens === 0) return send(201, token);
        cutTokens -= 1;
        const whole = JSON.stringify(token);
        res.writeHead(201, { ...json, 'content-length': String(whole.length) });
        return void res.write(whole.slice(0, 20), () => res.destroy());
      }
      expect(req.headers.authorization).toBe('token ghs_fake');
      if (req.method !== 'GET') {
        writes.push(`${req.method} ${url.pathname.replace('/repos/owner/app', '')}`);
        // The branch's pull request is open from here on.
        bodies['/pulls'] = [{ number: 5, head: { ref: 'factory/GH-1-r1' } }];
        return send(req.method === 'POST' ? 201 : 200, { number: 5 });
      }
      const page = url.searchParams.get('page');
      const path = url.pathname.replace('/repos/owner/app', '') + (page === '2' ? '?page=2' : '');
      const next =
        bodies[`${path}?page=2`] === undefined ? {} : { link: `<${url.origin}${url.pathname}?page=2>; rel="next"` };
      const link = next.link?.replace(url.origin, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const headers = { ...json, etag: '"1"', ...(link ? { link } : {}) };
      const how = left[path] === 0 ? undefined : spoil[path];
      if (how !== undefined && left[path] !== undefined) left[path] -= 1;
      if (req.headers['if-none-match'] === '"1"') {
        statuses.push(304);
        return void res.writeHead(304, headers).end();
      }
      statuses.push(200);
      const body = JSON.stringify(bodies[path] ?? []);
      if (how === 'shape') return void res.writeHead(200, headers).end('{"message":"later"}');
      if (how === 'half') return void res.writeHead(200, headers).end(body.slice(0, -1));
      if (how === undefined) return void res.writeHead(200, headers).end(body);
      res.writeHead(200, { ...headers, 'content-length': String(body.length) });
      res.write(body.slice(0, -1), () => res.destroy());
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  /** The adapter with its defaults: retries on, throttling on. */
  const forge = () =>
    new GitHubForge({
      appId: 1,
      privateKey,
      mirrorRoot: '/nonexistent',
      apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    });
  const codeOf = (p: Promise<unknown>) =>
    p.then(
      (v) => v,
      (e) => (e as { code?: unknown }).code ?? e,
    );

  const run = { id: 1, name: 'ci', status: 'completed', conclusion: 'failure', app: { id: 2 } };
  const status = { id: 1, context: 'ci/old', state: 'failure', creator: { login: 'u-1' } };
  const rules = [{ type: 'non_fast_forward' }, { type: 'deletion' }];
  const comment = {
    id: 1,
    user: person(1),
    body: 'x',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  };
  const own = { body: 'stamp', performed_via_github_app: { id: 1 } };
  const reader = { ...person(1), permissions: { pull: true } };
  const reads: [string, string, unknown, (f: GitHubForge) => Promise<unknown>][] = [
    ['reviews', '/pulls/5/reviews', [review(1, 'CHANGES_REQUESTED')], (f) => f.reviews(REPO, 5)],
    ['check runs', `/commits/${SHA}/check-runs`, { total_count: 1, check_runs: [run] }, (f) => f.checks(REPO, SHA)],
    ['commit statuses', `/commits/${SHA}/statuses`, [status], (f) => f.checks(REPO, SHA)],
    ['branch rules', '/rules/branches/main', rules, (f) => f.branchRules(REPO, 'main')],
    ['review events', '/issues/5/comments', [comment], (f) => f.reviewEvents(REPO, 5)],
    ['own comments', '/issues/5/comments', [own], (f) => f.ownComments(REPO, 5)],
    ['collaborators', '/collaborators', [reader], (f) => f.collaborators(REPO)],
  ];

  describe.each(reads)('%s', (_name, path, body, read) => {
    it.each(['cut', 'half', 'shape'] as const)('%s: throws and remembers nothing', async (how) => {
      const f = forge();
      bodies[`/commits/${SHA}/check-runs`] = { total_count: 0, check_runs: [] };
      bodies[path] = body;
      const whole = await read(forge());
      spoil[path] = how;
      expect(await codeOf(read(f))).toBe('unavailable');
      expect(await codeOf(read(f))).toBe('unavailable');
      spoil = {};
      expect(await read(f)).toEqual(whole);
      statuses = [];
      expect(await read(f)).toEqual(whole);
      expect(new Set(statuses)).toEqual(new Set([304]));
    });
  });

  // Not lists, or not remembered: what a missing body used to say is in each name.
  const annotation = { path: 'src/a.ts', start_line: 1, annotation_level: 'failure', message: 'no', title: null };
  it.each<[string, string, unknown, (f: GitHubForge) => Promise<unknown>]>([
    [
      'a ref ("no such branch")',
      '/git/ref/heads%2Fmain',
      { ref: 'refs/heads/main', object: { sha: SHA, type: 'commit' } },
      (f) => f.defaultBranch(REPO),
    ],
    ['a branch ("not protected")', '/branches/main', { protected: true }, (f) => f.branchRules(REPO, 'main')],
    ['annotations ("none")', '/check-runs/1/annotations', [annotation], (f) => f.failureAnnotations(REPO, SHA)],
  ])('%s: throws and remembers nothing', async (_name, path, body, read) => {
    bodies[''] = { default_branch: 'main' };
    bodies['/branches/main/protection'] = {};
    bodies[`/commits/${SHA}/check-runs`] = { total_count: 1, check_runs: [run] };
    bodies[path] = body;
    const whole = await read(forge());
    for (const how of ['cut', 'half'] as const) {
      const f = forge();
      spoil[path] = how;
      expect(await codeOf(read(f))).toBe('unavailable');
      expect(await codeOf(read(f))).toBe('unavailable');
      spoil = {};
      expect(await read(f)).toEqual(whole);
      expect(await read(f)).toEqual(whole);
    }
  });

  it('a cut second page fails the list, and leaves no short one for later 304s', async () => {
    const f = forge();
    bodies['/pulls/5/reviews'] = [review(1, 'APPROVED')];
    bodies['/pulls/5/reviews?page=2'] = [review(2, 'CHANGES_REQUESTED')];
    spoil['/pulls/5/reviews?page=2'] = 'cut';
    expect(await codeOf(f.reviews(REPO, 5))).toBe('unavailable');
    expect(await codeOf(f.reviews(REPO, 5))).toBe('unavailable');
    spoil = {};
    for (let i = 0; i < 2; i += 1) {
      expect((await f.reviews(REPO, 5)).map((r) => r.state)).toEqual(['approved', 'changes_requested']);
    }
    // The first page was kept from its whole answer; the second was asked for again.
    expect(statuses).toEqual([200, 200, 304, 200, 304, 200, 304, 304]);
  });

  it('a cut App token fails that call alone: the next one gets a new token, and no error holds any of it', async () => {
    const f = forge();
    cutTokens = 1;
    const e = await f.reviews(REPO, 5).catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'ForgeError', code: 'unavailable' });
    expect(`${(e as Error).stack} ${JSON.stringify(e)}`).not.toContain('ghs');
    expect(await f.reviews(REPO, 5)).toEqual([]);
  });

  describe('opening a pull request whose read back is cut', () => {
    const PR = { branch: 'factory/GH-1-r1', title: 't', body: 'b' };
    beforeEach(() => {
      const base = { ref: 'main', sha: 'b'.repeat(40) };
      bodies[''] = { default_branch: 'main' };
      bodies['/git/ref/heads%2Fmain'] = { ref: 'refs/heads/main', object: { sha: base.sha, type: 'commit' } };
      bodies['/pulls/5'] = {
        number: 5,
        title: 't',
        state: 'open',
        draft: false,
        merged: false,
        mergeable: true,
        user: person(9),
        head: { ref: PR.branch, sha: SHA, repo: { full_name: 'owner/app' } },
        base,
      };
      bodies['/pulls/5/files'] = [{ filename: 'a.ts', status: 'added', additions: 1, deletions: 0 }];
      bodies[`/compare/${base.sha}...${SHA}`] = { merge_base_commit: { sha: base.sha } };
    });

    it.each(['/pulls/5', '/pulls/5/files', `/compare/${'b'.repeat(40)}...${SHA}`])(
      '%s cut once: asked for once more, and the pull request is returned',
      async (path) => {
        spoil[path] = 'cut';
        left[path] = 1;
        expect(await forge().openOrUpdatePR(REPO, PR)).toMatchObject({ number: 5, files: ['a.ts'] });
        expect(left[path]).toBe(0);
        expect(writes).toEqual(['POST /pulls']);
      },
    );

    it('cut twice: it throws, and the next try takes the open pull request, never a second one', async () => {
      const f = forge();
      spoil['/pulls/5/files'] = 'cut';
      left['/pulls/5/files'] = 2;
      expect(await codeOf(f.openOrUpdatePR(REPO, PR))).toBe('unavailable');
      left['/pulls/5/files'] = 1;
      expect(await f.openOrUpdatePR(REPO, PR)).toMatchObject({ number: 5, files: ['a.ts'] });
      expect(writes).toEqual(['POST /pulls', 'PATCH /pulls/5']);
    });
  });
});
