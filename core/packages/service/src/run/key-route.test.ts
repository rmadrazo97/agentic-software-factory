// V7-6: a run's step on a key route (plan-v0.7 3.1 to 3.6) on the fakes and the real store: the
// model rule and the meter bound at the proxy, the key only there (inv-62), the API-key form at
// start (inv-63), the lease issued, renewed at 60 minutes and ended (inv-67), the digest before
// any worktree byte (inv-66), the MCP door from the microVM (inv-69's egress side), `mayStart` at
// every start and the budget hold (inv-60, inv-61), the kill on a cap refusal and the `limit` path
// (3.2), the meter closed at step end, and `route-changed` (3.6 step 3).
// Decision 59: the budget is record-only (`BUDGET_ENFORCE` false), so the real budget never refuses a
// start or a call for a cap or the month; the refusals a `TestBudget` gives here prove the run
// module's kept reaction path. The provider's own answers (C2) are live behaviour: they still requeue.
import {
  briefSha256,
  ConfigViewSchema,
  type EffectiveConfig,
  MCP_PATH,
  type ModelRefusal,
  type Run,
  START_REFUSED_HOLD_MS,
  type Store,
  type WorkItem,
} from '@asf/api';
import { type Meter, type Refusal, readTar, STEP_DIRS, tarFromEntries, type UsageRecord } from '@asf/seams';
import { FAKE_KEY_PLACEHOLDER, FAKE_MODEL_HOST, fakeKeyRoute, fakeSeatRoute } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { buildConfigView } from '../apply.js';
import type { Budget, RunFacts } from '../context.js';
import { doorItem } from '../items/testing/door-item.js';
import {
  acceptedRunStartClass,
  eventRunStartClass,
  fastLaneWakeup,
  runStartClass,
  stepStartClass,
} from './key-route.js';
import {
  BRIEF,
  DAY,
  DEPLOY,
  effectiveConfig,
  hasDatabase,
  MODEL_ID,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
  PIN,
  queuedRun,
  SHA_C,
  until,
  type World,
} from './testing/env.js';
import { aborted, BindingProxy, InSandboxHost, TEST_HARNESS_DIGEST } from './testing/sandbox-host.js';

// Built by concatenation so no fixture looks like a credential.
const KEY = ['fake', 'model', 'key', 'fedcba9876543210fedcba9876543210'].join('-');
const SUBSCRIPTION = ['sk', 'ant', 'oat01', 'y'.repeat(40)].join('-');
const KEY_DEPLOY = {
  ...DEPLOY,
  modelKey: { file: '/keys/model', secretRef: 'model-key' },
  harness: { digests: { [PIN]: TEST_HARNESS_DIGEST } },
};
const MCP_PORT = 7462;

/** A budget for the run module's side: answers set by the test, a call-capped meter that records. */
class TestBudget implements Budget {
  may: (f: RunFacts) => ReturnType<Budget['mayStart']> = () => ({ ok: true });
  readonly asked: RunFacts[] = [];
  refusals: Refusal[] = [];
  callCap = 3;
  readonly bound: { runId: string | null; stepId: string }[] = [];
  readonly admits: { stepId: string; ok: boolean; reason?: ModelRefusal }[] = [];
  readonly records: UsageRecord[] = [];
  readonly closes: string[] = [];
  preflight(): Refusal[] {
    return this.refusals;
  }
  mayStart(f: RunFacts) {
    this.asked.push(f);
    return this.may(f);
  }
  meterFor(step: { runId: string | null; stepId: string }): Meter {
    this.bound.push(step);
    let seq = 0;
    return {
      admit: async (stepId) => {
        if (seq >= this.callCap) {
          this.admits.push({ stepId, ok: false, reason: 'call-cap' });
          return { ok: false, reason: 'call-cap' };
        }
        seq += 1;
        this.admits.push({ stepId, ok: true });
        return { ok: true, seq };
      },
      record: async (r) => {
        this.records.push(r);
      },
      close: async (stepId) => {
        this.closes.push(stepId);
      },
    };
  }
  price(): number {
    return 0;
  }
  async sweep(): Promise<void> {}
  refreshes = 0;
  async refresh(): Promise<void> {
    this.refreshes += 1;
  }
  readonly reported: { step: { runId: string | null; stepId: string }; usd: number }[] = [];
  async addReported(step: { runId: string | null; stepId: string }, usd: number): Promise<void> {
    this.reported.push({ step, usd });
  }
}

function keyConfig(w: World, runner: Partial<EffectiveConfig['runner']> = {}): EffectiveConfig {
  const c = effectiveConfig(w.repo, { limits: { maxBudgetUsd: 6 }, ...runner });
  return {
    ...c,
    models: {
      provider: 'anthropic',
      plan: 'api',
      tiers: { 'tier/coding-mid': MODEL_ID },
      prices: { [MODEL_ID]: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 } },
      monthlyBudgetUsd: 300,
    },
  };
}

interface KeyWorld {
  w: World;
  host: InSandboxHost;
  proxy: BindingProxy;
  budget: TestBudget;
  key: { value: string };
}

let current: KeyWorld | undefined;
afterEach(async () => {
  await current?.proxy.cleanup().catch(() => undefined);
  await current?.w.close();
  current = undefined;
});

async function keyWorld(tag: string, o: { sleep?: (ms: number) => Promise<void> } = {}): Promise<KeyWorld> {
  const key = { value: KEY };
  const readKey = async () => key.value;
  const w = await makeWorld(tag, {
    config: { deploy: KEY_DEPLOY },
    mcpUrl: `http://127.0.0.1:${MCP_PORT}${MCP_PATH}`,
    module: {
      executor: { lease: { readKey, ...(o.sleep ? { sleep: o.sleep } : {}) } },
      worker: { readKey },
    },
  });
  const host = new InSandboxHost(w.sandbox);
  const proxy = new BindingProxy();
  const budget = new TestBudget();
  Object.assign(w.ctx, {
    routes: { seat: fakeSeatRoute, 'anthropic-api': fakeKeyRoute({ model: MODEL_ID }) },
    harnessHosts: { 'seat-box': w.seatHost, sandbox: host },
    proxy,
    budget,
  });
  w.applied.config = keyConfig(w);
  current = { w, host, proxy, budget, key };
  return current;
}

/** An accepted item and its queued run on `route` (a key route by default). */
async function keyRun(w: World, route: Run['route'] = 'anthropic-api'): Promise<{ item: WorkItem; run: Run }> {
  if (route === 'seat') return queuedRun(w);
  const item = await doorItem(w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
  const draft = await w.store.insertDraftBrief({
    workItemId: item.id,
    body: BRIEF,
    sha256: briefSha256(BRIEF),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const head = await w.forge.defaultBranch(w.repo);
  const { run } = await w.store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    run: {
      workItemId: item.id,
      app: 'my-app',
      lane: 'development',
      agent: 'core:implementer',
      route,
      spendNote: null,
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: PIN,
      modelTier: 'tier/coding-mid',
      modelId: MODEL_ID,
      factoryCommit: SHA_C,
      appCommit: head.sha,
      branch: `factory/${item.key}-pending`,
      startClass: 'person-accepted',
    },
    actor: OWNER_ACTOR,
  });
  const fixed = await w.store.updateRun(run.id, { branch: `factory/${item.key}-${run.id}` });
  return { item: (await w.store.getWorkItem(item.id)) ?? item, run: fixed };
}

async function events(store: Store, runId: string) {
  return store.listLog({ runId, limit: 1000 });
}

/** The agent writes one file into its worktree, as a harness's tool would. */
async function agentWrites(k: KeyWorld, handle: Parameters<NonNullable<InSandboxHost['script']>>[0]['handle']) {
  await k.w.sandbox.putFiles(
    handle,
    tarFromEntries([{ path: 'src/capped.ts', type: 'file', content: Buffer.from('export const c = 1;\n') }]),
    STEP_DIRS.worktree,
  );
}

describe.skipIf(!hasDatabase)('v0.7 key route: a run step', () => {
  it('the model rule and the meter at the proxy; the key there only; the door; digest, lease, meter facts', async () => {
    const k = await keyWorld('v76main');
    const { w, host, proxy, budget } = k;
    const puts: boolean[] = [];
    const put = w.sandbox.putFiles.bind(w.sandbox);
    w.sandbox.putFiles = async (...a: Parameters<typeof put>) => {
      puts.push(host.digests.length > 0);
      return put(...a);
    };
    const { run } = await keyRun(w);
    await w.run.worker.tick();

    const after = await w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci', containment: 'in-sandbox' });
    // inv-67: the meter facts fixed as the run turned `running` (count mode: 2 × maxTurns).
    expect(after).toMatchObject({ meterMode: 'count', startClass: 'person-accepted', budgetUsd: 6, callCap: 120 });
    const [step] = await w.store.listSteps({ runId: run.id });

    // 3.1: one model rule on the plan, bound to the step's meter and the route, IDs from the service.
    expect(proxy.starts).toHaveLength(1);
    const plan = proxy.starts[0]?.plan;
    expect(plan?.model).toMatchObject({ host: FAKE_MODEL_HOST, methods: ['POST'], paths: ['/v1/messages'] });
    expect(plan?.seat).toBeNull();
    expect(plan?.sandbox.inject).toEqual([]);
    // inv-69: the MCP door's port and path, nothing else of the service.
    expect(plan?.mcp).toEqual({ port: MCP_PORT, path: MCP_PATH });
    expect(proxy.starts[0]?.secretNames).toEqual(['model-key']);
    expect(proxy.secretsSeen).toEqual([{ 'model-key': KEY }]);
    expect(proxy.bindings).toHaveLength(1);
    expect(proxy.bindings[0]).toMatchObject({ runId: run.id, stepId: step?.id });
    expect(proxy.bindings[0]?.route.name).toBe('anthropic-api');
    expect(budget.bound).toEqual([{ runId: run.id, stepId: step?.id }]);

    // inv-62: the harness in the microVM got the base URL and the placeholder, never the key.
    expect(JSON.stringify(host.execs)).not.toContain(KEY);
    const launch = host.execs.find((e) => !e.argv.includes('--version'));
    expect(launch?.env).toMatchObject({ ANTHROPIC_API_KEY: FAKE_KEY_PLACEHOLDER });
    // inv-66: hashed once, before any worktree byte arrived.
    expect(host.digests).toEqual([{ runId: run.id, stepId: step?.id }]);
    expect(puts.length).toBeGreaterThan(0);
    expect(puts.every(Boolean)).toBe(true);

    // inv-60: the run start, then the step start, asked the budget.
    expect(budget.asked.map((f) => f.kind)).toEqual(['run', 'step']);
    expect(budget.asked[0]).toMatchObject({
      route: 'anthropic-api',
      startClass: 'person-accepted',
      meterMode: 'count',
    });
    // 3.2: the meter closed at step end; the lease issued and ended (names and host only).
    expect(budget.closes).toEqual([step?.id]);
    const log = await events(w.store, run.id);
    const issued = log.filter((e) => e.event === 'credential.issued');
    const ended = log.filter((e) => e.event === 'credential.ended');
    expect(issued.map((e) => e.data)).toEqual([{ name: 'model-key', host: FAKE_MODEL_HOST }]);
    expect(ended).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain(KEY);
    expect(JSON.stringify(w.log.lines)).not.toContain(KEY);
    // `status` rows carry the route and the meter facts (V7-8 prints them).
    const st = await w.http.call('status', {});
    const row = st.kind === 'factory' ? st.items[0] : null;
    expect(row).toMatchObject({
      modelRoute: 'anthropic-api',
      meterMode: 'count',
      calls: 0,
      callCap: 120,
      budgetUsd: 6,
    });
    // inv-47 still: nothing live after the step.
    expect(await w.sandbox.list()).toEqual([]);
    expect(await proxy.list()).toEqual([]);
  });

  it('3.5 (request V7-7 #1, #3): the harness host per microVM from `harness.sandboxHost`; the launch carries the route', async () => {
    const k = await keyWorld('v710host');
    const { w, host } = k;
    const made: string[] = [];
    Object.assign(w.ctx, { harnessHosts: { 'seat-box': w.seatHost } });
    w.ctx.harness.sandboxHost = (_sb, h) => {
      made.push(h.stepId);
      return host;
    };
    const { run } = await keyRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const [step] = await w.store.listSteps({ runId: run.id });
    expect(made).toEqual([step?.id]);
    expect(host.digests).toEqual([{ runId: run.id, stepId: step?.id }]);
    // The harness built the whole environment: the route's variables and the proxy's, never the key.
    const launch = host.execs.find((e) => !e.argv.includes('--version'));
    expect(launch?.env).toMatchObject({
      ANTHROPIC_BASE_URL: `https://${FAKE_MODEL_HOST}`,
      ANTHROPIC_API_KEY: FAKE_KEY_PLACEHOLDER,
      HTTPS_PROXY: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/),
    });
    expect(JSON.stringify(host.execs)).not.toContain(KEY);
  });

  it('3.5: no fixed `sandbox` host and no `harness.sandboxHost`: the key-route step is refused', async () => {
    const k = await keyWorld('v710nohost');
    Object.assign(k.w.ctx, { harnessHosts: { 'seat-box': k.w.seatHost } });
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    expect(k.host.execs).toEqual([]);
    expect(k.budget.admits).toEqual([]);
    expect((await k.w.store.getRun(run.id))?.state).not.toBe('waiting');
  });

  it('inv-66: a changed binary digest refuses the step before any launch; zero model calls', async () => {
    const k = await keyWorld('v76digest');
    k.host.binaryDigest = `sha256:${'0'.repeat(64)}`;
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(k.host.execs).toEqual([]);
    expect(k.budget.admits).toEqual([]);
    const refused = (await events(k.w.store, run.id)).find((e) => e.event === 'run.start_refused');
    expect(refused?.data).toEqual({ check: 'harness-version', rules: ['digest-mismatch'] });
    expect(await k.w.sandbox.list()).toEqual([]);
  });

  it('3.2 (bj): at the call cap the service ends the step though the harness keeps retrying; branch published, `limit`', async () => {
    const k = await keyWorld('v76cap');
    let tries = 0;
    k.host.script = async ({ stepId, handle, killed }) => {
      await agentWrites(k, handle);
      const meter = k.proxy.bindings.at(-1)?.meter as Meter;
      // A looping agent: every call it can, then it keeps trying until something outside stops it.
      while (!killed.aborted) {
        tries += 1;
        const r = await meter.admit(stepId);
        if (r.ok) await meter.record({ ...NO_USAGE, runId: null, stepId, seq: r.seq, status: 200 });
        await Promise.race([aborted(killed), new Promise((res) => setTimeout(res, 5))]);
      }
      return { exitCode: null, stdout: '', stderr: '', timedOut: false };
    };
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();

    const after = await k.w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(after?.prNumber).not.toBeNull();
    const [step] = await k.w.store.listSteps({ runId: run.id });
    expect(k.budget.admits.filter((a) => a.ok)).toHaveLength(3);
    expect(k.budget.admits.some((a) => !a.ok && a.reason === 'call-cap')).toBe(true);
    expect(tries).toBeLessThan(50);
    expect(k.host.kills.length).toBeGreaterThan(0);
    // The commits are exported: what the step wrote before the kill is on the branch.
    const published = k.w.publisher.published[0];
    expect(published?.entries.map((e) => e.path)).toContain('src/capped.ts');
    expect(k.budget.closes).toEqual([step?.id]);
    expect((await events(k.w.store, run.id)).filter((e) => e.event === 'credential.ended')).toHaveLength(1);
    expect(await k.w.sandbox.list()).toEqual([]);
  });

  it('3.2 after green checks: a capped step reads as the step limit with its worktree (fix and verify keep the PR)', async () => {
    const k = await keyWorld('v76capstep');
    k.host.script = async ({ stepId, handle, killed }) => {
      await agentWrites(k, handle);
      const meter = k.proxy.bindings.at(-1)?.meter as Meter;
      while (!killed.aborted) {
        await meter.admit(stepId);
        await Promise.race([aborted(killed), new Promise((res) => setTimeout(res, 5))]);
      }
      return undefined;
    };
    const { item, run } = await keyRun(k.w);
    await k.w.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await k.w.store.setRunMeter(run.id, {
      meterMode: 'count',
      startClass: 'person-accepted',
      budgetUsd: 6,
      callCap: 120,
    });
    const head = await k.w.forge.defaultBranch(k.w.repo);
    const res = await k.w.run.steps.runStep({
      kind: 'build',
      workItemId: item.id,
      runId: run.id,
      stdinText: 'build',
      input: {
        kind: 'build',
        key: item.key,
        app: 'my-app',
        brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
      },
      checkout: { repo: k.w.repo, commit: head.sha },
      budgetMs: 60_000,
    });
    // `timedOut` is what fix.ts and verify.ts read as the limit: publish what exists, `limit`, PR kept.
    expect(res).toMatchObject({ timedOut: true, killed: false });
    expect(res.worktree).toBeDefined();
    const entries = await readTar(res.worktree as NonNullable<typeof res.worktree>);
    expect(entries.map((e) => e.path)).toContain('src/capped.ts');
  });

  it('3.2: a drift record ends the step; nothing of it is published', async () => {
    const k = await keyWorld('v76drift');
    k.host.script = async ({ stepId, handle, killed }) => {
      await agentWrites(k, handle);
      const meter = k.proxy.bindings.at(-1)?.meter as Meter;
      const r = await meter.admit(stepId);
      if (r.ok) await meter.record({ ...NO_USAGE, runId: null, stepId, seq: r.seq, status: 200, drift: true });
      await aborted(killed);
      return undefined;
    };
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(k.w.publisher.published).toEqual([]);
  });

  it.each([
    ['auth', null],
    ['queue', null],
    ['budget', 'held'],
  ] as const)(
    'review fix C2: a %s answer stops the step; the run is requeued (%s), nothing published, never failed',
    async (cls, held) => {
      const k = await keyWorld(`v7c2${cls}`);
      k.host.script = async ({ stepId, handle, killed }) => {
        await agentWrites(k, handle);
        const meter = k.proxy.bindings.at(-1)?.meter as Meter;
        const r = await meter.admit(stepId);
        if (r.ok) await meter.record({ ...NO_USAGE, runId: null, stepId, seq: r.seq, status: 401, answer: cls });
        await aborted(killed);
        return undefined;
      };
      const { run } = await keyRun(k.w);
      await k.w.run.worker.tick();
      const after = await k.w.store.getRun(run.id);
      expect(after).toMatchObject({ state: 'queued', reason: null });
      expect(after?.budgetQueuedAt != null).toBe(held === 'held');
      expect((await events(k.w.store, run.id)).filter((e) => e.event === 'run.deferred').map((e) => e.data)).toEqual([
        { why: `answer-${cls}` },
      ]);
      expect(k.w.publisher.published).toEqual([]);
    },
  );

  it('review fix S6: the lease end makes the proxy drop the key; count mode reports go to the budget per step (S3/C4)', async () => {
    const k = await keyWorld('v7s6');
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    const handles = k.proxy.starts.map((x) => x.handle?.id);
    expect(handles.length).toBeGreaterThan(0);
    expect(k.proxy.revoked).toEqual(handles);
    for (const r of k.budget.reported) expect(r.step.runId).toBe(run.id);
  });

  it('inv-67: renewed at 60 minutes with a second issue; ended at step end; a mid-step model-map change moves no rule', async () => {
    let clock: World['clock'] | null = null;
    const k = await keyWorld('v76lease', { sleep: (ms) => (clock as World['clock']).sleep(ms) });
    clock = k.w.clock;
    k.host.script = async () => {
      // The owner changes the model map and the turn limit while the step runs.
      k.w.applied.config = { ...keyConfig(k.w, { maxTurns: 10 }) };
      k.w.clock.advance(60 * 60 * 1000);
      await until(
        async () => (await events(k.w.store, runId)).filter((e) => e.event === 'credential.issued').length === 2,
      );
      // Request V7-6 #3: the renewed value reached the running proxy (names only are kept).
      await until(async () => k.proxy.renewals.length === 1);
      return undefined;
    };
    const { run } = await keyRun(k.w);
    const runId = run.id;
    await k.w.run.worker.tick();
    const log = await events(k.w.store, run.id);
    expect(log.filter((e) => e.event === 'credential.issued')).toHaveLength(2);
    expect(log.filter((e) => e.event === 'credential.ended')).toHaveLength(2);
    expect(k.proxy.starts).toHaveLength(1);
    expect(k.proxy.renewals).toEqual([{ id: k.proxy.starts[0]?.handle?.id, secretNames: ['model-key'] }]);
    expect(await k.w.store.getRun(run.id)).toMatchObject({ callCap: 120 });
  });
});

const NO_USAGE = { model: null, provider: null, input: null, output: null, cacheRead: null, cacheWrite: null };

describe.skipIf(!hasDatabase)('v0.7 key route: starts', () => {
  it('3.6 step 3: a queued seat run after the switch is cancelled `route-changed`; zero harness calls', async () => {
    const k = await keyWorld('v76switch');
    const { run } = await keyRun(k.w, 'seat');
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'route-changed' });
    expect((await k.w.store.getWorkItem(run.workItemId))?.state).toBe('cancelled');
    expect(k.host.execs).toEqual([]);
    expect(k.proxy.starts).toEqual([]);
  });

  it('3.6: a key-route run with the map back on seat does not start either', async () => {
    const k = await keyWorld('v76back');
    k.w.applied.config = effectiveConfig(k.w.repo);
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'route-changed' });
    expect(k.proxy.starts).toEqual([]);
  });

  it('inv-60: refused for the month, the run is held (once), offered no more, and starts nothing', async () => {
    const k = await keyWorld('v76hold');
    k.budget.may = () => ({ ok: false, reason: 'budget' });
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    const held = await k.w.store.getRun(run.id);
    expect(held?.state).toBe('queued');
    expect(held?.budgetQueuedAt).toBeInstanceOf(Date);
    const queuedRows = (await events(k.w.store, run.id)).filter((e) => e.event === 'run.budget_queued');
    expect(queuedRows.map((e) => e.data)).toEqual([{ startClass: 'person-accepted' }]);
    await k.w.run.worker.tick();
    expect(k.budget.asked).toHaveLength(1);
    expect(k.proxy.starts).toEqual([]);
    expect(k.host.execs).toEqual([]);
  });

  it('inv-61: a tier with no price row starts nothing; the run stays queued, unheld', async () => {
    const k = await keyWorld('v76unpriced');
    k.budget.may = () => ({ ok: false, reason: 'unpriced' });
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'queued', budgetQueuedAt: null });
    const refused = (await events(k.w.store, run.id)).find((e) => e.event === 'run.start_refused');
    expect(refused?.data).toEqual({ check: 'model-not-allowed', rules: ['unpriced'] });
    expect(k.proxy.starts).toEqual([]);
  });

  it("inv-60 (review fix C3): at 100% a running run's next step does not start; the run waits in the budget queue", async () => {
    const k = await keyWorld('v76full');
    k.budget.may = (f) => (f.kind === 'step' ? { ok: false, reason: 'budget' } : { ok: true });
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    const after = await k.w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'queued', reason: null });
    expect(after?.budgetQueuedAt ?? null).not.toBeNull();
    expect((await events(k.w.store, run.id)).filter((e) => e.event === 'run.deferred').map((e) => e.data)).toEqual([
      { why: 'budget' },
    ]);
    expect(k.proxy.starts).toEqual([]);
    expect(k.host.execs).toEqual([]);
  });

  it("review fix C3: an unknown month never fails a running run's next step; the run is requeued, not held", async () => {
    const k = await keyWorld('v76unknown');
    k.budget.may = (f) => (f.kind === 'step' ? { ok: false, reason: 'month-unknown' } : { ok: true });
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    const after = await k.w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'queued', reason: null, budgetQueuedAt: null });
    expect(k.budget.refreshes).toBeGreaterThan(0);
    expect(k.proxy.starts).toEqual([]);
  });

  it('review fix C3: a run start with the month unknown stays queued, claimed once a round (no budget hold, no 14-day clock)', async () => {
    const k = await keyWorld('v76unknown2');
    k.budget.may = () => ({ ok: false, reason: 'month-unknown' });
    const { run } = await keyRun(k.w);
    const claims = async () => (await events(k.w.store, run.id)).filter((e) => e.event === 'run.claimed').length;
    await k.w.run.worker.tick();
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'queued', budgetQueuedAt: null });
    expect(await claims()).toBe(1);
    // A budget that throws is no answer either.
    k.budget.may = () => {
      throw new Error('budget down');
    };
    k.w.clock.advance(START_REFUSED_HOLD_MS);
    await k.w.run.worker.tick();
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'queued', budgetQueuedAt: null });
    expect(await claims()).toBe(2);
    expect(k.proxy.starts).toEqual([]);
  });

  it('review fix S2 (inv-68): a preflight refusal stops a triage before any step row or lease', async () => {
    const k = await keyWorld('v76pretriage');
    k.budget.refusals = [{ rule: 'provider-limit-mismatch', message: 'limit above the month' }];
    const item = await doorItem(k.w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
    await expect(
      k.w.run.steps.runStep({ kind: 'triage', workItemId: item.id, stdinText: 'x', budgetMs: 60_000 }),
    ).rejects.toMatchObject({ name: 'StepDeferred', why: 'preflight', stepId: null });
    expect(await k.w.store.listSteps({ workItemId: item.id })).toEqual([]);
    expect(k.proxy.starts).toEqual([]);
  });

  it('inv-68 and inv-63 at start: a preflight refusal or a subscription-shaped key keeps the run queued', async () => {
    const k = await keyWorld('v76pre');
    k.budget.refusals = [{ rule: 'budget-over-tier', message: 'month above tier' }];
    const { run } = await keyRun(k.w);
    await k.w.run.worker.tick();
    let refused = (await events(k.w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.at(-1)?.data).toEqual({ check: 'config-invalid', rules: ['budget-over-tier'] });
    k.budget.refusals = [];
    k.key.value = SUBSCRIPTION;
    k.w.clock.advance(START_REFUSED_HOLD_MS);
    await k.w.run.worker.tick();
    refused = (await events(k.w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.at(-1)?.data).toEqual({ check: 'preflight', rules: ['key-form'] });
    expect(await k.w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    expect(k.proxy.starts).toEqual([]);
    expect(JSON.stringify(await events(k.w.store, run.id))).not.toContain('oat01');
  });

  it('3.2: triage on the key route is metered by step (run null), with no MCP door and its own class', async () => {
    const k = await keyWorld('v76triage');
    const item = await doorItem(k.w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
    await k.w.run.steps
      .runStep({ kind: 'triage', workItemId: item.id, stdinText: 'triage this', budgetMs: 60_000 })
      .catch(() => undefined);
    expect(k.budget.asked[0]).toMatchObject({ kind: 'run', startClass: 'person-accepted', route: 'anthropic-api' });
    expect(k.proxy.bindings[0]).toMatchObject({ runId: null });
    expect(k.budget.bound[0]?.runId).toBeNull();
    expect(k.proxy.starts[0]?.plan.mcp).toBeUndefined();
    expect(k.proxy.starts[0]?.plan.model?.host).toBe(FAKE_MODEL_HOST);
  });
});

describe.skipIf(!hasDatabase)('v0.7 key route: the config budget block', () => {
  it("request V7-8 §2: the budget's view with this UTC month's notices (no other month's)", async () => {
    const k = await keyWorld('v710cfg');
    const view = {
      route: 'anthropic-api' as const,
      meterMode: 'count' as const,
      monthlyBudgetUsd: 300,
      monthSpentUsd: 250,
      monthCounted: false,
      providerLimitUsd: 300,
      tierUsd: 500,
      checkedOn: '2026-11-20',
      prices: [],
    };
    Object.assign(k.budget, { view: () => view });
    const now = k.w.ctx.clock.now();
    const month = now.toISOString().slice(0, 7);
    const day = now.toISOString().slice(0, 10);
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    for (const n of [
      { period: `${month}-01`, kind: 'p80' as const },
      { period: day, kind: 'day' as const },
      { period: last, kind: 'p100' as const },
    ])
      await k.w.store.putNotice({ ...n, actor: 'service' });
    const out = await buildConfigView(k.w.ctx, k.w.ctx.mcpUrl());
    const want = [
      { period: `${month}-01`, kind: 'p80' },
      { period: day, kind: 'day' },
    ].sort((a, b) => a.period.localeCompare(b.period) || a.kind.localeCompare(b.kind));
    expect(out.budget).toEqual({ ...view, notices: want });
    expect(ConfigViewSchema.parse(out).budget?.notices).toEqual(want);
  });

  it('no budget view (seat, or a budget without one): no block', async () => {
    const k = await keyWorld('v710cfgnone');
    expect((await buildConfigView(k.w.ctx, k.w.ctx.mcpUrl())).budget).toBeNull();
  });
});

// v0.8 (3.2; request V8-4 §3): a member's tracker item triages as a level-holder's request; a gated
// (non-member) item stays `background` (the 80% rule stops a flood of issues).
describe('stepStartClass for tracker items (v0.8)', () => {
  const OWNER_ID = 1001;
  const item = (o: Partial<Parameters<typeof stepStartClass>[1] & object>) => ({
    origin: 'person' as const,
    requesterId: null,
    requester: null,
    gated: false,
    ...o,
  });
  it('member item: person-accepted; gated or anonymous: background; the owner and agents as before', () => {
    const uuid = '0b9f5a52-6a4e-4b8e-9a51-0d9d3e0e0a01';
    expect(stepStartClass('triage', item({ requester: uuid }), OWNER_ID)).toBe('person-accepted');
    expect(stepStartClass('triage', item({ requester: uuid, gated: true }), OWNER_ID)).toBe('background');
    expect(stepStartClass('triage', item({}), OWNER_ID)).toBe('background');
    expect(stepStartClass('triage', item({ requesterId: OWNER_ID }), OWNER_ID)).toBe('person-accepted');
    expect(stepStartClass('triage', item({ origin: 'agent', requester: uuid }), OWNER_ID)).toBe('background');
    expect(stepStartClass('triage', null, OWNER_ID)).toBe('background');
  });
});

describe('the fast lane’s class at insert (VS-3, inv-85)', () => {
  const OWNER_ID = 1001;
  const sec = (severity: string, malicious?: boolean) => ({ kind: 'security-update' as const, severity, malicious });

  it('critical, high and MAL- security items take the fast lane; medium, low and unknown do not', () => {
    for (const s of ['critical', 'high']) expect(eventRunStartClass(sec(s))).toBe('security');
    expect(eventRunStartClass(sec('medium', true))).toBe('security');
    for (const s of ['medium', 'low', 'unknown']) {
      expect(fastLaneWakeup(sec(s))).toBe(false);
      expect(eventRunStartClass(sec(s))).toBe('background');
    }
    expect(eventRunStartClass({ kind: 'ci-failure' })).toBe('background');
    expect(eventRunStartClass({ kind: 'dependency-update' })).toBe('background');
  });

  it('a person’s accept or retry is person-accepted, or security for an accepted private item', () => {
    expect(acceptedRunStartClass('request', { private: false })).toBe('person-accepted');
    expect(acceptedRunStartClass('retry', {})).toBe('person-accepted');
    expect(acceptedRunStartClass('request', { private: true })).toBe('security');
    expect(acceptedRunStartClass('retry', { private: true })).toBe('security');
  });

  it('a stored class is the run’s class; nothing re-derives it', () => {
    const brief = { status: 'accepted', acceptedBy: OWNER_ID };
    expect(runStartClass({ trigger: 'security-update', startClass: 'security' }, null, OWNER_ID)).toBe('security');
    expect(runStartClass({ trigger: 'request', startClass: 'alert' }, brief, OWNER_ID)).toBe('alert');
    expect(runStartClass({ trigger: 'alert', startClass: null }, null, OWNER_ID)).toBe('security');
  });
});
