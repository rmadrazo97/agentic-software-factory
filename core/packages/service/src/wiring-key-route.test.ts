// V7-10b: the v0.7 wiring (plan-v0.7 3.1 to 3.6): the route map from the deployment and the model
// map, the budget bound to the context, its start-up refresh and its sweep timer. No network, no key:
// a key-route deployment names a key file, which nothing here reads.
import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeployConfig, EffectiveConfig } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BudgetNotWired, type ServiceContext } from './context.js';
import { BUDGET_SWEEP_EVERY_MS, createBudgetTimer } from './loop.js';
import {
  anthropicApiRoute,
  bindBudget,
  budgetFor,
  createAdapters,
  DeployWiringError,
  keyRouteStartProblems,
  modelRouteProblem,
  modelRoutesFor,
  SEAT_ROUTE,
  sandboxAdapters,
  startBudget,
} from './wiring.js';

let dir: string;
let keyPath: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-v710-wiring-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  keyPath = join(dir, 'app.pem');
  await writeFile(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
  await chmod(keyPath, 0o600);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const MODEL = 'claude-sonnet-5-5';
const SEAT_DEPLOY: DeployConfig = {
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
};
const { seatBox: _seat, ...NO_SEAT } = SEAT_DEPLOY;
const KEY_DEPLOY: DeployConfig = {
  ...NO_SEAT,
  modelKey: { file: '/etc/asf/model-key', secretRef: 'model-key' },
  modelAccount: { spendLimitUsd: 300, tierUsd: 500, checkedOn: '2026-11-30', dedicated: true },
  harness: { digests: { '2.1.7': `sha256:${'b'.repeat(64)}` } },
};

function serviceConfig(deploy: DeployConfig) {
  return {
    controlRepo: { owner: 'octo', name: 'my-app' },
    owner: { login: 'octo', id: 4242 },
    githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: keyPath },
    postgres: { url: 'postgresql://asf@localhost/asf?host=/run/pg' },
    vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
    harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
    apiTokenPath: '/home/octo/.config/asf/api-token',
    ports: { api: 7461, mcp: 7462 },
    deploy,
  } as unknown as ServiceContext['config'];
}

describe('the route map (3.1, 3.6, inv-64)', () => {
  it('without deploy.modelKey: route seat only, as v0.6', () => {
    expect(modelRoutesFor(SEAT_DEPLOY)).toEqual({ routes: { seat: SEAT_ROUTE }, off: [] });
    expect(modelRoutesFor(undefined).routes).toEqual({ seat: SEAT_ROUTE });
  });

  it('with deploy.modelKey: anthropic-api and no seat; the route holds no key, binds the SDS name and count mode', async () => {
    const { routes, off } = modelRoutesFor(KEY_DEPLOY);
    expect(Object.keys(routes)).toEqual(['anthropic-api']);
    expect(off).toEqual([]);
    const prep = await routes['anthropic-api']?.prepare({ runId: 'r1', modelId: MODEL });
    expect(prep?.harnessHost).toBe('sandbox');
    expect(prep?.passThroughHosts).toEqual([]);
    expect(prep?.model).toMatchObject({
      host: 'api.anthropic.com',
      paths: ['/v1/messages'],
      secretRef: 'model-key',
      models: [MODEL],
      mode: 'count',
      maxOpenCalls: 4,
    });
    // The harness gets the base URL and a placeholder the route itself refuses as a key.
    const placeholder = prep?.env.ANTHROPIC_API_KEY ?? '';
    expect(routes['anthropic-api']?.checkKey(placeholder)).toMatchObject({ rule: 'key-form' });
    expect(JSON.stringify(prep)).not.toContain('/etc/asf/model-key');
  });

  it('usage mode only where deploy.meter.usage says so (spike T-1); a test origin moves the bound host', async () => {
    const usage = anthropicApiRoute({ ...KEY_DEPLOY, meter: { usage: { anthropic: true } } });
    expect((await usage.prepare({ runId: 'r', modelId: MODEL })).model.mode).toBe('usage');
    const other = anthropicApiRoute({ ...KEY_DEPLOY, meter: { usage: { openrouter: true } } });
    expect((await other.prepare({ runId: 'r', modelId: MODEL })).model.mode).toBe('count');
    const fake = anthropicApiRoute(KEY_DEPLOY, { anthropicBaseUrl: 'https://model.e2e.example' });
    expect((await fake.prepare({ runId: 'r', modelId: MODEL })).model.host).toBe('model.e2e.example');
    expect(() => anthropicApiRoute(KEY_DEPLOY, { anthropicBaseUrl: 'https://x.example/v1' })).toThrow(
      DeployWiringError,
    );
    expect(() => anthropicApiRoute(NO_SEAT)).toThrow(DeployWiringError);
  });

  it('route openrouter stays off unless its config loads on; the reasons are kept, the key route still wires', () => {
    const { routes, off } = modelRoutesFor({ ...KEY_DEPLOY, openrouter: { enabled: true } as never });
    expect(routes.openrouter).toBeUndefined();
    expect(routes['anthropic-api']).toBeDefined();
    expect(off.length).toBeGreaterThan(0);
  });

  it('the model map against the route map: unknown pair, route not wired, wired', () => {
    const key = modelRoutesFor(KEY_DEPLOY).routes;
    const seat = modelRoutesFor(SEAT_DEPLOY).routes;
    expect(modelRouteProblem({ provider: 'anthropic', plan: 'api' }, key)).toBeNull();
    expect(modelRouteProblem({ provider: 'anthropic', plan: 'seat' }, seat)).toBeNull();
    expect(modelRouteProblem({ provider: 'anthropic', plan: 'seat' }, key)).toMatchObject({ rule: 'route-not-wired' });
    expect(modelRouteProblem({ provider: 'anthropic', plan: 'api' }, seat)).toMatchObject({ rule: 'route-not-wired' });
    expect(modelRouteProblem({ provider: 'openrouter', plan: 'api' }, key)).toMatchObject({ rule: 'route-not-wired' });
    expect(modelRouteProblem({ provider: 'openrouter', plan: 'seat' }, key)).toMatchObject({ rule: 'route-unknown' });
  });
});

describe('a key-route deployment builds no seat box (inv-64, 3.5)', () => {
  it('the raw microVM, no seat tools, no seat-box host; the harness home is the run user’s', async () => {
    const places = await sandboxAdapters(serviceConfig(KEY_DEPLOY));
    expect(places.sandbox.adapter).toBe('e2b');
    expect(places.sandbox.constructor.name).not.toBe('SeatGuardedSandbox');
    expect(places.seatTools).toBeUndefined();
    expect(places.harnessHosts).toEqual({});
    expect(places.proxy?.adapter).toBe('envoy');
    const a = await createAdapters(serviceConfig(KEY_DEPLOY), { mirrorRoot: join(dir, 'mirrors') });
    expect(Object.keys(a.routes)).toEqual(['anthropic-api']);
    expect(a.budget).toBeDefined();
    const plan = a.harness.launch({
      kind: 'triage',
      modelId: MODEL,
      maxTurns: 2,
      outputSchema: {},
      kitText: '',
      stdinText: '',
      harnessHost: 'sandbox',
    } as never);
    expect(plan.env.HOME).toBe('/home/asf');
  });

  it('a seat box beside a key, or neither, is refused before anything is built', async () => {
    const both = { ...KEY_DEPLOY, seatBox: SEAT_DEPLOY.seatBox };
    await expect(sandboxAdapters(serviceConfig(both))).rejects.toThrow(/exclude each other/);
    await expect(sandboxAdapters(serviceConfig(NO_SEAT))).rejects.toBeInstanceOf(DeployWiringError);
  });

  it('a seat deployment keeps v0.6: the guarded microVM and its seat box', async () => {
    const places = await sandboxAdapters(serviceConfig(SEAT_DEPLOY));
    expect(places.sandbox.constructor.name).toBe('SeatGuardedSandbox');
    expect(places.harnessHosts?.['seat-box']?.name).toBe('seat-box');
  });
});

/** A context the budget reads: an applied key-route map, a store with a month, a log that records. */
function budgetContext(o: { spentMicros?: bigint; deploy?: DeployConfig; cfg?: EffectiveConfig | null } = {}) {
  const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
  const at = (level: string) => (event: string, fields?: Record<string, unknown>) =>
    lines.push({ level, event, fields });
  const cfg =
    o.cfg === undefined
      ? ({
          commit: 'c'.repeat(40),
          runner: { maxTurns: 40, limits: { maxBudgetUsd: 6 } },
          models: {
            provider: 'anthropic',
            plan: 'api',
            tiers: { 'tier/coding-mid': MODEL },
            prices: { [MODEL]: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 } },
            monthlyBudgetUsd: 300,
          },
        } as unknown as EffectiveConfig)
      : o.cfg;
  const loads: Date[] = [];
  const ctx = {
    config: { deploy: o.deploy ?? KEY_DEPLOY },
    routes: modelRoutesFor(o.deploy ?? KEY_DEPLOY).routes,
    factory: { current: () => cfg },
    log: { info: at('info'), warn: at('warn'), error: at('error') },
    clock: { now: () => new Date('2026-12-14T12:00:00Z'), sleep: async () => {} },
    store: {
      monthSpend: async (d: Date) => {
        loads.push(d);
        return { micros: o.spentMicros ?? 0n, reportedMicros: 0n, dayMicros: 0n };
      },
      putNotice: async () => true,
      budgetQueued: async () => [],
      expireBudgetQueued: async () => [],
    },
  } as unknown as ServiceContext;
  return { ctx, lines, loads };
}

describe('the budget, bound to the service (V7-5)', () => {
  it('fails closed until bound; bindBudget binds only a budget budgetFor made', async () => {
    const w = budgetFor();
    expect(() => w.budget.preflight()).toThrow(BudgetNotWired);
    const { ctx } = budgetContext();
    expect(bindBudget(w.budget, () => ctx)).toBe(true);
    expect(w.budget.preflight()).toEqual([]);
    expect(bindBudget({ ...w.budget }, () => ctx)).toBe(false);
    expect(bindBudget(undefined, () => ctx)).toBe(false);
  });

  it('startBudget loads the month before any start, so a key-route start is not refused for a stale month', async () => {
    const { ctx, loads } = budgetContext();
    const w = budgetFor();
    w.bind(() => ctx);
    const facts = {
      route: 'anthropic-api',
      kind: 'run',
      startClass: 'person-accepted',
      modelId: MODEL,
      meterMode: 'count',
    } as const;
    await startBudget({ ...ctx, budget: w.budget });
    expect(loads).toHaveLength(1);
    expect(w.budget.mayStart(facts, ctx.clock.now())).toEqual({ ok: true });
  });

  it('startBudget logs the route map, and preflight rules as budget.warning (decision 59), and never throws', async () => {
    // Count mode with the provider limit above the month: `provider-limit-mismatch` (3.4, inv-68).
    const deploy = { ...KEY_DEPLOY, modelAccount: { ...KEY_DEPLOY.modelAccount, spendLimitUsd: 400 } } as DeployConfig;
    const { ctx, lines } = budgetContext({ deploy });
    const w = budgetFor();
    w.bind(() => ctx);
    await startBudget({ ...ctx, budget: w.budget, routes: { seat: SEAT_ROUTE } });
    const warned = lines.filter((l) => l.level === 'warn').map((l) => [l.event, l.fields?.rule]);
    expect(warned).toContainEqual(['startup.model_route', 'route-not-wired']);
    // Decision 59: record-only; the budget rule is a warning, not a refusal.
    expect(warned).toContainEqual(['budget.warning', 'provider-limit-mismatch']);
    expect(warned).not.toContainEqual(['startup.budget_preflight', 'provider-limit-mismatch']);
    // Unbound: logged, not thrown.
    const unbound = budgetContext();
    await startBudget({ ...unbound.ctx, budget: budgetFor().budget });
    expect(unbound.lines.map((l) => l.event)).toContain('startup.budget_refresh_failed');
  });

  it('a notice sent once is logged by kind (the doors read it from config)', async () => {
    const { ctx, lines } = budgetContext({ spentMicros: 250_000_000n });
    const w = budgetFor();
    w.bind(() => ctx);
    await w.budget.sweep(ctx.clock.now());
    expect(lines.filter((l) => l.event === 'budget.notice_sent').map((l) => l.fields?.kind)).toEqual(['p80']);
  });
});

describe('the budget timer (V7-5: the month never older than 10 minutes)', () => {
  it('sweeps every five minutes by default, with the service clock; ten minutes or more is refused', async () => {
    expect(BUDGET_SWEEP_EVERY_MS).toBeLessThan(10 * 60_000);
    const swept: Date[] = [];
    const now = new Date('2026-12-14T12:00:00Z');
    const log = { info: () => {}, warn: () => {}, error: () => {} };
    const ctx = { budget: { sweep: async (d: Date) => void swept.push(d) }, clock: { now: () => now } };
    expect(() => createBudgetTimer(ctx as never, log, { everyMs: 10 * 60_000 })).toThrow(RangeError);
    const t = createBudgetTimer(ctx as never, log, { everyMs: 5 });
    t.start();
    await new Promise((r) => setTimeout(r, 40));
    await t.stop();
    expect(swept.length).toBeGreaterThan(0);
    expect(swept[0]).toBe(now);
  });

  it('a sweep that throws is logged by name and the timer goes on', async () => {
    const errors: string[] = [];
    const log = { info: () => {}, warn: () => {}, error: (e: string) => void errors.push(e) };
    let n = 0;
    const ctx = {
      budget: {
        sweep: async () => {
          n += 1;
          throw new Error('boom');
        },
      },
      clock: { now: () => new Date() },
    };
    const t = createBudgetTimer(ctx as never, log, { everyMs: 5 });
    t.start();
    await new Promise((r) => setTimeout(r, 40));
    await t.stop();
    expect(n).toBeGreaterThan(1);
    expect(errors).toContain('budget.timer_failed');
  });
});

const OR_CONFIG = {
  enabled: true,
  spikes: { or1: 'passed', t1: 'passed' },
  model: 'anthropic/claude-sonnet-5.5',
  helperModels: [],
  upstream: { slug: 'anthropic', answersAs: 'Anthropic' },
  secretRef: 'openrouter-key',
  byok: { exclusive: true, includeInKeyLimit: true, includeInWorkspaceBudget: true },
  account: { training: 'off', promptLogging: 'off', responseCache: 'off', zdr: false, checkedOn: '2026-11-25' },
} as const;
const OR_DEPLOY: DeployConfig = {
  ...KEY_DEPLOY,
  openrouter: OR_CONFIG as never,
  openrouterKey: { file: '/etc/asf/openrouter-key', secretRef: 'openrouter-key' },
};

describe('v0.7 review fix W1: route openrouter has its own key', () => {
  it('wired only with deploy.openrouterKey under the name its config names, apart from modelKey', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    expect(Object.keys(modelRoutesFor(OR_DEPLOY, { now }).routes).sort()).toEqual(['anthropic-api', 'openrouter']);
    const { openrouterKey: _k, ...noKey } = OR_DEPLOY;
    expect(modelRoutesFor(noKey, { now })).toMatchObject({ off: [{ rule: 'openrouter-key-missing' }] });
    expect(modelRoutesFor(noKey, { now }).routes.openrouter).toBeUndefined();
    const shared = { ...OR_DEPLOY, openrouterKey: { file: '/etc/asf/model-key', secretRef: 'model-key' } };
    expect(modelRoutesFor(shared, { now })).toMatchObject({ off: [{ rule: 'openrouter-key-mismatch' }] });
    const other = { ...OR_DEPLOY, openrouterKey: { file: '/etc/asf/or', secretRef: 'another-key' } };
    expect(modelRoutesFor(other, { now }).routes.openrouter).toBeUndefined();
  });

  it('each route reads its own key file (the lease and the start checks)', async () => {
    const routes = modelRoutesFor(OR_DEPLOY, { now: new Date('2026-12-14T12:00:00Z') }).routes;
    const read: string[] = [];
    const readKey = async (f: string) => {
      read.push(f);
      return f.includes('openrouter')
        ? ['sk', 'or', 'v1', 'ab12'.repeat(16)].join('-')
        : ['sk', 'ant', 'api03', 'Z'.repeat(40)].join('-');
    };
    const ctx = {
      config: { deploy: OR_DEPLOY },
      routes,
      factory: { current: () => ({ runner: { harness: { version: '2.1.7' } } }) },
      proxy: { adapter: 'fake-proxy', carriesModelRule: true },
    } as unknown as ServiceContext;
    expect(await keyRouteStartProblems(ctx, readKey)).toEqual([]);
    expect(read.sort()).toEqual(['/etc/asf/model-key', '/etc/asf/openrouter-key']);
  });
});

describe('v0.7 review fix W2: start-up names what would refuse every key-route step', () => {
  it('a refused key file, a missing digest, a route left off and a proxy with no model rule: each a rule and a Needs-you line', async () => {
    const { ctx, lines } = budgetContext({ deploy: { ...KEY_DEPLOY, openrouter: { enabled: true } as never } });
    const w = budgetFor();
    w.bind(() => ctx);
    const pinless = {
      ...(ctx.factory.current() as object),
      runner: { harness: { version: '9.9.9' }, maxTurns: 40, limits: { maxBudgetUsd: 6 } },
    };
    const full = {
      ...ctx,
      budget: w.budget,
      factory: { current: () => pinless },
      proxy: { adapter: 'envoy', carriesModelRule: false },
    } as unknown as ServiceContext;
    const out = await startBudget(full, { readKey: async () => ['sk', 'ant', 'oat01', 'y'.repeat(40)].join('-') });
    expect(out).toEqual({ monthLoaded: true });
    const rules = lines.filter((l) => l.event === 'startup.key_route').map((l) => l.fields?.rule);
    expect(rules).toEqual(
      expect.arrayContaining(['key-form', 'digest-missing', 'proxy-no-model-rule', 'config-missing']),
    );
    const needs = w.budget.needsYou(ctx.clock.now());
    expect(needs.some((n) => n.includes('cannot carry a model rule'))).toBe(true);
    expect(needs.some((n) => n.includes('no digest for harness 9.9.9'))).toBe(true);
    expect(JSON.stringify(needs)).not.toContain('oat01');
  });

  it('a seat deployment has none', async () => {
    const ctx = { config: { deploy: SEAT_DEPLOY }, routes: {}, factory: { current: () => null }, proxy: {} } as never;
    expect(await keyRouteStartProblems(ctx)).toEqual([]);
  });
});

describe('v0.7 review fix W3: the budget sweep never hangs the timer', () => {
  it('a sweep past its time is logged and the timer goes on; stop returns', async () => {
    const errors: string[] = [];
    const log = { info: () => {}, warn: () => {}, error: (e: string) => void errors.push(e) };
    let calls = 0;
    const ctx = {
      budget: {
        sweep: () => {
          calls += 1;
          return new Promise<void>(() => undefined);
        },
      },
      clock: { now: () => new Date() },
    };
    const t = createBudgetTimer(ctx as never, log, { everyMs: 5, timeoutMs: 10, firstMs: 1 });
    t.start();
    await new Promise((r) => setTimeout(r, 80));
    await t.stop();
    expect(calls).toBeGreaterThan(1);
    expect(errors).toContain('budget.sweep_timeout');
  });
});
