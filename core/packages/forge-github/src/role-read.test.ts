// Role reads (`permission`) against a GitHub that hangs. Over a real local server, with retries and
// throttling as the service runs them: Octokit sends ten calls at a time for the whole process.
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitHubAllowance } from './allowance.js';
import { GitHubForge, ROLE_READ_AGAIN_MS, ROLE_READ_TIMEOUT_MS } from './forge.js';

const REPO = { owner: 'owner', name: 'app' };
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs1',
  format: 'pem',
}) as string;
/** Well under two time limits: a second wait would pass it. */
const SOON_MS = ROLE_READ_TIMEOUT_MS + 2_000;

type Step = 'token' | 'user' | 'permission' | 'collaborator';

describe('role reads against a GitHub that hangs', () => {
  let server: Server;
  /** Requests with no answer yet, whose client is still there. */
  let open: Set<ServerResponse>;
  let asked: string[];
  /** What the server does with one step of one person's read (`body`: headers only, then nothing). */
  let trouble: (step: Step, id: number) => 'hang' | 'body' | number | null;
  /** Seconds a 429 asks to wait. */
  let retryAfter: number;
  /** How far the adapter's allowance clock runs ahead (ms): a limit ends without the wait. */
  let ahead: number;
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => void unhandled.push(e);

  beforeEach(async () => {
    open = new Set();
    asked = [];
    trouble = () => null;
    retryAfter = 3;
    ahead = 0;
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
    server = createServer(answer);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterEach(async () => {
    process.off('unhandledRejection', onUnhandled);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  function answer(req: IncomingMessage, res: ServerResponse): unknown {
    open.add(res);
    res.on('close', () => open.delete(res));
    const path = req.url ?? '';
    asked.push(path);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
      res.end(body === null ? undefined : JSON.stringify(body));
    };
    const step = (s: Step, id: number, ok: () => void) => {
      const t = trouble(s, id);
      if (t === null) return ok();
      if (t === 'hang') return;
      if (t !== 'body')
        return send(
          t,
          { message: t === 429 ? 'a secondary rate limit' : 'no' },
          t === 429 ? { 'retry-after': String(retryAfter) } : {},
        );
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', etag: '"1"' });
      res.write('{');
    };
    if (path.endsWith('/installation')) return send(200, { id: 7, permissions: { metadata: 'read' } });
    if (path.endsWith('/access_tokens')) {
      const expires_at = new Date(Date.now() + 3_600_000).toISOString();
      return step('token', 0, () => send(201, { token: 'ghs_fake', expires_at, permissions: { metadata: 'read' } }));
    }
    const user = /^\/user\/(\d+)$/.exec(path);
    if (user) {
      const id = Number(user[1]);
      return step('user', id, () => send(200, { id, login: `u-${id}` }));
    }
    const perm = /\/collaborators\/u-(\d+)\/permission$/.exec(path);
    if (perm) {
      const id = Number(perm[1]);
      return step('permission', id, () => {
        if (req.headers['if-none-match'] === '"1"') return send(304, null);
        send(200, { permission: 'read', user: { id, permissions: { pull: true } } }, { etag: '"1"' });
      });
    }
    const collab = /\/collaborators\/u-(\d+)$/.exec(path);
    if (collab) return step('collaborator', Number(collab[1]), () => send(204, null));
    // The unrelated call: a repository's people, answered at once.
    return send(200, []);
  }

  /** The adapter with its defaults: retries on, throttling on. */
  const forge = (throttle = true) =>
    new GitHubForge({
      throttle,
      allowance: new GitHubAllowance(undefined, () => Date.now() + ahead),
      appId: 1,
      privateKey,
      mirrorRoot: '/nonexistent',
      apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    });
  /** How a read ended, and after how long. */
  async function ended(p: Promise<unknown>) {
    const at = performance.now();
    const how = await p.then(
      (v) => v,
      (e) => (e as { code?: unknown }).code ?? e,
    );
    return { how, ms: performance.now() - at };
  }
  const nothingOpen = async () => {
    await expect.poll(() => open.size, { timeout: 1_000 }).toBe(0);
    expect(unhandled).toEqual([]);
  };
  const READER = { permission: 'read', roleName: 'read' };

  it('sixty hung reads end at the time limit, and another client’s call goes through; nothing stays open', async () => {
    const f = forge();
    expect(await f.permission(REPO, 1)).toEqual(READER);
    trouble = (step) => (step === 'user' ? 'hang' : null);
    const reads = Array.from({ length: 60 }, (_, i) => ended(f.permission(REPO, 100 + i)));
    await expect.poll(() => open.size).toBe(10);
    const other = await ended(forge().collaborators(REPO));
    expect(other.how).toEqual({ people: [], more: false });
    expect(other.ms).toBeLessThan(SOON_MS);
    for (const r of await Promise.all(reads)) {
      expect(r.how).toBe('unavailable');
      expect(r.ms).toBeLessThan(SOON_MS);
    }
    await nothingOpen();
    // Only the ten that had a turn were ever sent, once each.
    expect(asked.filter((p) => /^\/user\/1\d\d$/.test(p)).length).toBe(10);
  }, 20_000);

  it('each step has the limit; a hung collaborator check is never "no role"; a cut-off answer is not remembered', async () => {
    const f = forge();
    const at: Record<number, [Step, 'hang' | 'body']> = {
      2: ['user', 'hang'],
      3: ['permission', 'hang'],
      4: ['permission', 'body'],
      5: ['collaborator', 'hang'],
    };
    trouble = (step, id) => (at[id]?.[0] === step ? at[id][1] : null);
    const got = await Promise.all([2, 3, 4, 5].map((id) => ended(f.permission(REPO, id))));
    expect(got.map((g) => g.how)).toEqual(['unavailable', 'unavailable', 'unavailable', 'unavailable']);
    for (const g of got) expect(g.ms).toBeLessThan(SOON_MS);
    await nothingOpen();
    trouble = () => null;
    for (const id of [2, 3, 4, 5, 4]) expect(await f.permission(REPO, id)).toEqual(READER);
  }, 20_000);

  it('a hung token request, which every call shares, does not hold the read', async () => {
    trouble = (step) => (step === 'token' ? 'hang' : null);
    // Its own repository, and no throttling: auth-app shares a token request in flight between clients.
    const r = await ended(forge(false).permission({ ...REPO, name: 'other' }, 1));
    expect(r.how).toBe('unavailable');
    expect(r.ms).toBeLessThan(SOON_MS);
    // The token's request is not this read's to end. The read itself was never sent.
    expect(asked.filter((p) => p.startsWith('/user/'))).toEqual([]);
    expect(unhandled).toEqual([]);
  }, 20_000);

  /** The first `n` user reads answer 502, then `then`. */
  const failing = (n: number, then: 'hang' | null = null) => {
    let left = n;
    trouble = (step) => (step !== 'user' ? null : left-- > 0 ? 502 : then);
  };
  const users = () => asked.filter((p) => p.startsWith('/user/')).length;

  it('one passing 502 is tried once more, after a wait; two make the role unreadable', async () => {
    const f = forge();
    failing(1);
    const one = await ended(f.permission(REPO, 1));
    expect(one.how).toEqual(READER);
    expect(one.ms).toBeGreaterThan(ROLE_READ_AGAIN_MS - 50);
    expect(users()).toBe(2);
    asked = [];
    failing(2);
    expect((await ended(f.permission(REPO, 1))).how).toBe('unavailable');
    expect(users()).toBe(2);
    // The same for a connection cut before an answer.
    asked = [];
    let cut = true;
    trouble = (step) => {
      if (step !== 'user' || !cut) return null;
      cut = false;
      for (const res of open) res.destroy();
      return 'hang';
    };
    expect((await ended(f.permission(REPO, 1))).how).toEqual(READER);
    expect(users()).toBe(2);
    await nothingOpen();
  }, 20_000);

  it('a hang after a first 502 ends within the one limit', async () => {
    const f = forge();
    expect(await f.permission(REPO, 1)).toEqual(READER);
    failing(1, 'hang');
    const r = await ended(f.permission(REPO, 1));
    expect(r.how).toBe('unavailable');
    // A limit of its own for the second try would take one wait more.
    expect(r.ms).toBeLessThan(ROLE_READ_TIMEOUT_MS + ROLE_READ_AGAIN_MS - 100);
    await nothingOpen();
  }, 20_000);

  it('no place is held between the two tries: another client’s call goes first', async () => {
    const f = forge();
    const other = forge();
    expect(await f.permission(REPO, 1)).toEqual(READER);
    await other.collaborators(REPO);
    asked = [];
    failing(10);
    const reads = Array.from({ length: 10 }, (_, i) => f.permission(REPO, 100 + i));
    await expect.poll(() => users() === 10 && open.size === 0, { interval: 10 }).toBe(true);
    await other.collaborators(REPO);
    for (const r of await Promise.all(reads)) expect(r).toEqual(READER);
    const at = asked.findIndex((p) => p.includes('/collaborators?'));
    expect(asked.slice(0, at).filter((p) => p.startsWith('/user/')).length).toBe(10);
    expect(users()).toBe(20);
    await nothingOpen();
  }, 20_000);

  it('a 4xx or a rate limit is not tried again', async () => {
    for (const [status, code] of [
      [403, 'unavailable'],
      [429, 'rate-limited'],
    ] as const) {
      const f = forge();
      expect(await f.permission(REPO, 1)).toEqual(READER);
      asked = [];
      trouble = () => status;
      const r = await ended(f.permission(REPO, 1));
      expect(r.how).toBe(code);
      expect(r.ms).toBeLessThan(2_500);
      expect(asked).toEqual(['/user/1']);
      trouble = () => null;
    }
    await nothingOpen();
  }, 20_000);

  it('the collaborator check is tried once more after a 502; two make the role unreadable, never none', async () => {
    const f = forge();
    const fail = (n: number, status = 502) => {
      asked = [];
      let left = n;
      trouble = (step) => (step === 'collaborator' && left-- > 0 ? status : null);
    };
    const checks = () => asked.filter((p) => /\/collaborators\/u-1$/.test(p)).length;
    fail(1);
    expect(await f.permission(REPO, 1)).toEqual(READER);
    expect(checks()).toBe(2);
    fail(2);
    expect((await ended(f.permission(REPO, 1))).how).toBe('unavailable');
    expect(checks()).toBe(2);
    fail(1, 429);
    expect((await ended(f.permission(REPO, 1))).how).toBe('rate-limited');
    expect(checks()).toBe(1);
    // GitHub's own no, once the limit has ended.
    ahead = 4_000;
    fail(1, 404);
    expect(await f.permission(REPO, 1)).toEqual({ permission: 'read', roleName: null });
    await nothingOpen();
  }, 20_000);

  it('a short rate limit met by a role read does not pause the installation; a long one does', async () => {
    const f = forge();
    expect(await f.permission(REPO, 1)).toEqual(READER);
    trouble = (step) => (step === 'permission' ? 429 : null);
    expect((await ended(f.permission(REPO, 1))).how).toBe('rate-limited');
    const other = await ended(f.collaborators(REPO));
    expect(other.how).toEqual({ people: [], more: false });
    expect(other.ms).toBeLessThan(2_500);
    ahead = 4_000;
    retryAfter = 600;
    expect((await ended(f.permission(REPO, 1))).how).toBe('rate-limited');
    expect((await ended(f.collaborators(REPO))).how).toBe('rate-limited');
    await nothingOpen();
  }, 20_000);

  it('role reads that follow a short limit are refused without asking until it ends; other calls go through', async () => {
    const f = forge();
    expect(await f.permission(REPO, 1)).toEqual(READER);
    asked = [];
    trouble = () => 429;
    // Ten parked runs, swept five times, one read after the other.
    for (let i = 0; i < 50; i += 1) {
      expect((await ended(f.permission(REPO, 100 + (i % 10)))).how).toBe('rate-limited');
    }
    expect(asked).toEqual(['/user/100']);
    trouble = () => null;
    expect(await f.collaborators(REPO)).toEqual({ people: [], more: false });
    expect((await ended(f.permission(REPO, 101))).how).toBe('rate-limited');
    ahead = 4_000;
    expect(await f.permission(REPO, 101)).toEqual(READER);
    await nothingOpen();
  }, 20_000);
});
