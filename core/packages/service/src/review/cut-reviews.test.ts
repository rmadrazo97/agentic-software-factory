// A pull request with a standing request for changes, whose list of reviews is cut by the network on
// its way from GitHub. The reviews are read by the GitHub adapter as the service wires it, over a
// `fetch` that breaks in the body; the rest is FakeForge and the real store. Auto-merge is on, on a
// repo whose rules ask for no approval: the request for changes is the only thing in its way.
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS, type Store } from '@asf/api';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseServiceConfig } from '../config.js';
import { createAdapters } from '../wiring.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { APP, effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const TEAMMATE = { id: 2002, login: 'teammate' };
const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };

d('a list of reviews cut by the network', () => {
  let db: TestDb;
  let dir: string;
  let h: Harness;
  let mem: PollerMemory;
  let realActivity: Store['ownerActivity'];
  let realForgeIdOf: Store['forgeIdOf'];
  /** What GitHub holds: the reviews and the ETag that changes with them. `cut`: its answers break in the body. */
  let gh: { reviews: unknown[]; etag: string; cut: boolean; answers: (200 | 304 | 'cut')[] };
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('cut_reviews');
    realActivity = db.store.ownerActivity;
    realForgeIdOf = db.store.forgeIdOf;
    dir = await mkdtemp(join(tmpdir(), 'asf-cut-reviews-'));
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await writeFile(join(dir, 'app.pem'), privateKey.export({ type: 'pkcs1', format: 'pem' }), { mode: 0o600 });
  });
  afterAll(async () => {
    db.store.ownerActivity = realActivity;
    db.store.forgeIdOf = realForgeIdOf;
    await db.drop();
    await rm(dir, { recursive: true, force: true });
  });

  /** The GitHub adapter as a deployment gets it (no host is reached). */
  async function gitHubForge() {
    const config = parseServiceConfig({
      controlRepo: 'octo/my-app',
      owner: { login: 'octo', id: 4242 },
      githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: join(dir, 'app.pem') },
      postgres: { url: 'postgresql://asf@localhost/asf?host=/run/pg' },
      vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
      harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
      apiTokenPath: '/home/octo/.config/asf/api-token',
      deploy: {
        sandbox: {
          adapter: 'e2b',
          e2bUrl: 'http://127.0.0.1:3000',
          templateId: 'asf-runner',
          templateDigest: 'build-1',
          maxConcurrent: 1,
          mirrors: ['registry.npmjs.org'],
        },
        proxy: {
          envoyBin: '/opt/asf/envoy/envoy',
          envoyDigest: `sha256:${'a'.repeat(64)}`,
          listenHost: '10.0.0.1',
          seatPort: 7470,
          envoyUser: { uid: 990, gid: 990 },
          runRoot: '/var/lib/asf/envoy',
        },
        seatBox: { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/octo/.config/asf/seat-key' },
      },
      ports: { api: 7461, mcp: 7462 },
    });
    return (await createAdapters(config, { mirrorRoot: join(dir, 'mirrors') })).forge;
  }

  async function gitHub(input: unknown, init?: { headers?: Record<string, string> }): Promise<Response> {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith('/installation')) {
      return new Response('{"id":7,"permissions":{"pull_requests":"read"}}', { headers: JSON_TYPE });
    }
    if (pathname.endsWith('/access_tokens')) {
      const expires_at = new Date(Date.now() + 3_600_000).toISOString();
      return new Response(JSON.stringify({ token: 'ghs_fake', expires_at }), { status: 201, headers: JSON_TYPE });
    }
    expect(pathname).toMatch(/\/pulls\/\d+\/reviews$/);
    const headers = { ...JSON_TYPE, etag: gh.etag };
    if (init?.headers?.['if-none-match'] === gh.etag) {
      gh.answers.push(304);
      return new Response(null, { status: 304, headers });
    }
    gh.answers.push(gh.cut ? 'cut' : 200);
    const body = JSON.stringify(gh.reviews);
    if (!gh.cut) return new Response(body, { headers });
    const broken = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(body.slice(0, 20)));
        c.error(new TypeError('terminated'));
      },
    });
    return new Response(broken, { headers });
  }

  beforeEach(async () => {
    gh = { reviews: [], etag: '"0"', cut: false, answers: [] };
    vi.stubGlobal('fetch', gitHub);
    h = await makeHarness(db.store);
    const { clock, forge, repo } = h;
    db.store.ownerActivity = async () => [
      { person: 'p-owner', kind: 'merge', at: new Date(clock.now().getTime() - 86_400_000) },
    ];
    db.store.forgeIdOf = async (p) => (p === 'p-owner' ? forge.owner.id : realForgeIdOf.call(db.store, p));
    const adapter = await gitHubForge();
    forge.reviews = (r, n) => adapter.reviews(r, n);
    // Else the fake itself stops a merge with no owner approval, and "no merge" would say nothing.
    forge.mergeGuard = false;
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: ['ci/test'],
      blocksForcePush: true,
      blocksDeletion: true,
    });
    h.config.current = effectiveConfig(repo, h.config.current?.commit as string, {
      autoMerge: { apps: null, paths: ['docs/**'], maxLines: 50, require: ['ci/test'], mode: 'low-risk' },
      apps: { [APP]: { triggers: ['request'], reviews: 'optional' } },
    });
    mem = newPollerMemory();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  /** A green, low-risk docs change that waits for review. */
  async function reviewed() {
    const { run } = await waitingRun(h, { files: { 'docs/guide.md': '# Guide\n\nRun `export --json`.\n' } });
    for (const name of ['ci/test', DIFF_COVERAGE_STATUS, CODE_HEALTH_STATUS]) {
      h.forge.setCheck(h.repo, run.headSha as string, name, 'success');
    }
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    return run;
  }
  const review = (id: number, state: string, commit_id: string | null) => ({
    id,
    user: TEAMMATE,
    state,
    commit_id,
    body: '',
    submitted_at: '2026-12-01T10:00:00Z',
  });
  const holds = (etag: string, ...reviews: unknown[]) => Object.assign(gh, { reviews, etag, answers: [] });
  async function stillWaits(runId: string) {
    expect(h.forge.merges).toEqual([]);
    expect(await db.store.getRun(runId)).toMatchObject({ state: 'waiting', waitKind: 'review' });
  }
  const refusals = async (runId: string) =>
    (await db.store.listLog({ runId, limit: 1000 }))
      .filter((e) => e.event === 'merge.auto')
      .map((e) => (e.data as { refusals: string[] }).refusals);

  it('a standing request for changes, a cut answer, then 304s: no merge at any point', async () => {
    const run = await reviewed();
    const request = review(1, 'CHANGES_REQUESTED', run.headSha);
    holds('"1"', request);
    await tick();
    await stillWaits(run.id);
    expect(await refusals(run.id)).toEqual([['reviews-required']]);
    // A comment changes the list, and the answer that holds it is cut: the poller skips the round.
    holds('"2"', request, review(2, 'COMMENTED', run.headSha));
    gh.cut = true;
    await tick();
    await stillWaits(run.id);
    expect(gh.answers).toEqual(['cut']);
    // GitHub is well again: read whole once, then unchanged.
    gh.cut = false;
    for (let i = 0; i < 3; i += 1) {
      await tick();
      await stillWaits(run.id);
    }
    expect(gh.answers).toEqual(['cut', 200, 304, 304, 304, 304, 304]);
    // The request was all that held it: dismissed, the run merges.
    holds('"3"', review(1, 'DISMISSED', run.headSha));
    await tick();
    expect(h.forge.merges).toHaveLength(1);
  }, 30_000);

  it('cut only when auto-merge reads the reviews itself: unreadable, so refused', async () => {
    const run = await reviewed();
    holds('"1"');
    // The poller reads no review. The request lands just before the second read, which is cut.
    const read = h.forge.reviews;
    let reads = 0;
    h.forge.reviews = (r, n) => {
      reads += 1;
      if (reads === 2) {
        holds('"2"', review(1, 'CHANGES_REQUESTED', run.headSha));
        gh.cut = true;
      }
      return read(r, n);
    };
    await tick();
    expect(gh.answers).toEqual(['cut']);
    await stillWaits(run.id);
    expect((await refusals(run.id)).at(-1)).toEqual(expect.arrayContaining(['data-unavailable', 'reviews-required']));
    gh.cut = false;
    await tick();
    await tick();
    await stillWaits(run.id);
  }, 30_000);
});
