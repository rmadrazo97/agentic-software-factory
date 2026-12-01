// V6-8: the egress plan (plan-v0.6 §3.3, §3.6; inv-51's "model and login hosts only under seat",
// inv-52's gate through the plan, inv-54's `inject: []`) and the denial collector (§3.5).
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  DENIED_HOST_MASKED,
  DENIED_HOST_UNREADABLE,
  type DenialInput,
  type DeployConfig,
  type EffectiveLane,
  type EffectiveSandbox,
  mask,
  SEAT_PASS_THROUGH_HOSTS,
} from '@asf/api';
import {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type ProxyDenial,
  type ProxyHandle,
  ProxyRefused,
  type Proxy as ProxySeam,
  type Refusal,
  type RoutePrep,
} from '@asf/seams';
import { FakeProxy } from '@asf/seams/fakes';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { EgressPlanRequest, RepoFacts, ServiceContext } from '../context.js';
import { SANDBOX_GATE_RULES as G } from '../gates/sandbox.js';
import { createEgress, DENIED_PAIRS_MAX, egressModule, egressStartFailure, planEgress } from './index.js';
import { isInternalDestination } from './internal.js';

const RUN = '0b9f5a52-6a4e-4b8e-9a51-0d9d3e0e0a01';
const SEAT_HOSTS = [...SEAT_PASS_THROUGH_HOSTS];
const DEPLOY: DeployConfig = {
  sandbox: {
    adapter: 'e2b',
    e2bUrl: 'http://e2b.example.net:3000',
    templateId: 'asf-runner',
    templateDigest: `sha256:${'a'.repeat(64)}`,
    maxConcurrent: 1,
    mirrors: ['registry.npmjs.org', 'pypi.org'],
  },
  proxy: {
    envoyBin: '/opt/envoy',
    envoyDigest: `sha256:${'b'.repeat(64)}`,
    listenHost: 'proxy.example.net',
    seatPort: 15001,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
};
const SEAT_ROUTE: RoutePrep = { env: {}, passThroughHosts: SEAT_HOSTS, harnessHost: 'seat-box' };
const PUBLIC: RepoFacts = { repo: { owner: 'owner', name: 'app' }, private: false };

function lane(sandbox?: Partial<EffectiveSandbox>): EffectiveLane {
  return {
    name: 'development',
    triggers: ['request'],
    agent: 'core:implementer',
    intake: 'core:triage',
    maxOpenPRs: 2,
    ...(sandbox ? { sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX, ...sandbox } } : {}),
  };
}

function req(over: Partial<EgressPlanRequest> = {}): EgressPlanRequest {
  return { runId: RUN, lane: lane(), route: SEAT_ROUTE, repos: [PUBLIC], appCredentials: [], deploy: DEPLOY, ...over };
}

function plan(over: Partial<EgressPlanRequest> = {}): EgressPlan {
  const p = planEgress(req(over));
  if (Array.isArray(p)) throw new Error(`refused: ${p.map((r) => r.rule).join(',')}`);
  return p;
}

function refused(over: Partial<EgressPlanRequest>): Refusal[] {
  const p = planEgress(req(over));
  if (!Array.isArray(p)) throw new Error('planned');
  return p;
}

describe('plan', () => {
  it('a lane with no sandbox block: no sandbox egress; the seat box gets the model and login hosts', () => {
    expect(plan()).toEqual({
      runId: RUN,
      sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
      seat: { passThrough: [...SEAT_HOSTS].sort() },
    });
  });

  it('package-mirrors: the deployment mirrors are read-only, allowHosts are tunnels', () => {
    const p = plan({ lane: lane({ egress: 'package-mirrors', allowHosts: ['api.example.com', 'pypi.org'] }) });
    expect(p.sandbox).toEqual({
      mirrors: ['pypi.org', 'registry.npmjs.org'],
      tunnels: ['api.example.com'],
      open: false,
      inject: [],
    });
  });

  it('none drops the mirrors and allowHosts (narrowing)', () => {
    const p = plan({ lane: lane({ egress: 'none', allowHosts: ['api.example.com'] }) });
    expect(p.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
  });

  it('the sandbox harness host (v0.7) gets no seat plan and no pass-through host', () => {
    const p = plan({ route: { env: {}, passThroughHosts: SEAT_HOSTS, harnessHost: 'sandbox' } });
    expect(p.seat).toBeNull();
    expect(JSON.stringify(p)).not.toContain('anthropic');
  });

  it('the model and login hosts appear only under seat, for any lane (inv-51)', () => {
    const pool = ['api.example.com', 'cdn.example.org', 'pypi.org', 'files.example.net'];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let n = 0; n < 200; n++) {
      const egress = (['none', 'package-mirrors', 'open'] as const)[Math.floor(rnd() * 3)] ?? 'none';
      const allowHosts = pool.filter(() => rnd() < 0.5);
      const host = rnd() < 0.8 ? 'seat-box' : 'sandbox';
      const p = plan({ lane: lane({ egress, allowHosts }), route: { ...SEAT_ROUTE, harnessHost: host } });
      const sandboxHosts = [...p.sandbox.mirrors, ...p.sandbox.tunnels, ...p.sandbox.inject.map((r) => r.host)];
      for (const h of SEAT_HOSTS) expect(sandboxHosts).not.toContain(h);
      expect(p.sandbox.inject).toEqual([]);
      if (host === 'seat-box') expect(p.seat?.passThrough).toEqual([...SEAT_HOSTS].sort());
      else expect(p.seat).toBeNull();
    }
  });

  it('a lane or mirror naming a model or login host is refused, whatever the harness host', () => {
    for (const harnessHost of ['seat-box', 'sandbox'] as const) {
      const viaLane = refused({
        lane: lane({ egress: 'package-mirrors', allowHosts: ['API.anthropic.com'] }),
        route: { ...SEAT_ROUTE, harnessHost },
      });
      expect(viaLane.map((r) => r.rule)).toContain(EGRESS_PLAN_RULES.seatHostInSandbox);
      const viaMirror = refused({
        lane: lane({ egress: 'package-mirrors' }),
        route: { ...SEAT_ROUTE, harnessHost },
        deploy: {
          ...DEPLOY,
          sandbox: { ...(DEPLOY.sandbox as NonNullable<DeployConfig['sandbox']>), mirrors: ['console.anthropic.com'] },
        },
      });
      expect(viaMirror.map((r) => r.rule)).toContain(EGRESS_PLAN_RULES.seatHostInSandbox);
    }
  });

  it('type: the sandbox half of a plan has no pass-through list', () => {
    expectTypeOf<EgressPlan['sandbox']>().not.toHaveProperty('passThrough');
    expectTypeOf<NonNullable<EgressPlan['seat']>>().toHaveProperty('passThrough');
  });

  it('inv-52 through the plan: open with a private, unknown or credentialed run is refused', () => {
    const open = lane({ egress: 'open' });
    const cases: [Partial<EgressPlanRequest>, string][] = [
      [{ repos: [{ ...PUBLIC, private: true }] }, G.repoPrivate],
      [{ repos: [{ ...PUBLIC, private: null }] }, G.repoVisibilityUnknown],
      [{ repos: [] }, G.noRepo],
      [{ appCredentials: ['npm-token'] }, G.appCredential],
      [{ appCredentials: null }, G.appCredentialsUnknown],
    ];
    for (const [over, rule] of cases) {
      const r = refused({ lane: open, ...over });
      expect(r.every((x) => x.rule === 'egress-open-private')).toBe(true);
      expect(egressStartFailure(r)).toEqual({ check: 'egress-open-private', rules: [rule] });
    }
    const ok = plan({ lane: open });
    expect(ok.sandbox.open).toBe(true);
    expect(ok.sandbox.mirrors).toEqual(['pypi.org', 'registry.npmjs.org']);
  });

  it('a private repo is fine below open', () => {
    expect(
      plan({ lane: lane({ egress: 'package-mirrors' }), repos: [{ ...PUBLIC, private: true }] }).sandbox.open,
    ).toBe(false);
  });

  it('no proxy or sandbox configured: proxy-refused', () => {
    const r = refused({ deploy: { sandbox: null, proxy: null } });
    expect(egressStartFailure(r)).toEqual({ check: 'proxy-refused', rules: ['no-proxy-config', 'no-sandbox-config'] });
  });

  it('bad hosts and run IDs keep their EGRESS_PLAN_RULES codes, never the host text', () => {
    const r = refused({
      runId: 'not a run id',
      lane: lane({ egress: 'package-mirrors', allowHosts: ['*.evil.example', '10.0.0.5', 'host:22'] }),
    });
    expect(egressStartFailure(r)).toEqual({ check: 'proxy-refused', rules: ['bad-run-id', 'bad-host'] });
    expect(JSON.stringify(r)).not.toMatch(/evil|10\.0\.0\.5|host:22/);
  });

  it('a gate refusal and a plan refusal together: the gate is the check', () => {
    const r = refused({
      lane: lane({ egress: 'open', allowHosts: ['*.x.example'] }),
      repos: [{ ...PUBLIC, private: true }],
    });
    expect(egressStartFailure(r)).toEqual({ check: 'egress-open-private', rules: ['repo-private'] });
  });

  it('unknown lane egress and harness host refuse', () => {
    const r = refused({
      lane: lane({ egress: 'wide' as never }),
      route: { env: {}, passThroughHosts: [], harnessHost: 'laptop' as never },
    });
    expect(egressStartFailure(r)?.rules).toEqual(['bad-egress', 'bad-harness-host']);
  });

  it('Proxy.start refusals fold to proxy-refused', () => {
    const err = new ProxyRefused([{ rule: EGRESS_PLAN_RULES.missingSecret, message: 'inject[0]: no secret' }]);
    expect(egressStartFailure(err.refusals)).toEqual({ check: 'proxy-refused', rules: ['missing-secret'] });
    expect(egressStartFailure([])).toBeNull();
  });

  it('the module record has no route and no tick', () => {
    expect(egressModule.name).toBe('egress');
    expect(egressModule.tick).toBeUndefined();
  });
});

describe('internal destinations', () => {
  const known = new Set(['proxy.example.net', 'e2b.example.net']);
  it.each([
    ['169.254.169.254', true],
    ['10.1.2.3', true],
    ['127.1', true],
    ['0x7f.1', true],
    ['2130706433', true],
    ['[::1]', true],
    ['::ffff:127.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['fd00:ec2::254', true],
    ['100.64.0.1', true],
    ['metadata.google.internal', true],
    ['localhost', true],
    ['postgres', true],
    ['Proxy.Example.NET.', true],
    ['e2b.example.net', true],
    ['8.8.8.8', false],
    ['2606:4700::1111', false],
    ['example.com', false],
    ['evil.example', false],
  ])('%s → %s', (raw, want) => {
    expect(isInternalDestination(raw, known)).toBe(want);
  });
});

// ---- collect ----

class ScriptedProxy implements ProxySeam {
  readonly adapter = 'scripted';
  next: ProxyDenial[] | Error = [];
  async start(): Promise<ProxyHandle> {
    throw new Error('unused');
  }
  async stop(): Promise<void> {}
  async list(): Promise<ProxyHandle[]> {
    return [];
  }
  onExit(): void {}
  async denials(): Promise<ProxyDenial[]> {
    if (this.next instanceof Error) throw this.next;
    return this.next.map((d) => ({ ...d }));
  }
}

interface Batch {
  runId: string;
  rows: DenialInput[];
}

function collectWorld(o: { proxy?: ProxySeam; storeFails?: () => boolean; storeDelayMs?: number } = {}) {
  const batches: Batch[] = [];
  const warnings: { event: string; fields: unknown }[] = [];
  const proxy = o.proxy ?? new ScriptedProxy();
  const ctx = {
    proxy,
    mask,
    config: { deploy: DEPLOY, postgres: { url: 'postgresql://db.example.net:5432/asf' } },
    log: {
      info() {},
      warn(event: string, fields?: unknown) {
        warnings.push({ event, fields });
      },
      error() {},
    },
    store: {
      async addDenials(runId: string, rows: readonly DenialInput[]) {
        if (o.storeDelayMs) await new Promise((r) => setTimeout(r, o.storeDelayMs));
        if (o.storeFails?.()) throw new Error('store down');
        batches.push({ runId, rows: rows.map((r) => ({ ...r })) });
        return { added: rows.length };
      },
    },
  } as unknown as Pick<ServiceContext, 'proxy' | 'store' | 'mask' | 'log' | 'config'>;
  return { egress: createEgress(ctx), proxy, batches, warnings };
}

const HANDLE: ProxyHandle = { id: 'px-1', runId: RUN, sandbox: { url: 'http://127.0.0.1:1', caPem: '' }, seat: null };

describe('collect', () => {
  it('stores only what is new since the last read, labelled and marked internal', async () => {
    const w = collectWorld();
    const p = w.proxy as ScriptedProxy;
    p.next = [
      { host: 'Evil.Example.COM.', port: 443, count: 3 },
      { host: '169.254.169.254', port: 80, count: 1 },
      { host: 'proxy.example.net', port: 7461, count: 2 },
      { host: 'db.example.net', port: 5432, count: 1 },
    ];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches).toEqual([
      {
        runId: RUN,
        rows: [
          { host: 'evil.example.com', port: 443, internal: false, count: 3 },
          { host: '169.254.169.254', port: 80, internal: true, count: 1 },
          { host: 'proxy.example.net', port: 7461, internal: true, count: 2 },
          { host: 'db.example.net', port: 5432, internal: true, count: 1 },
        ],
      },
    ]);
    // Same totals: nothing new, no write.
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches).toHaveLength(1);
    p.next = [
      { host: 'Evil.Example.COM.', port: 443, count: 5 },
      { host: '169.254.169.254', port: 80, count: 1 },
    ];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[1]?.rows).toEqual([{ host: 'evil.example.com', port: 443, internal: false, count: 2 }]);
  });

  it('a host that is not a plain name, or that the mask changes, is stored as a fixed label', async () => {
    const w = collectWorld();
    (w.proxy as ScriptedProxy).next = [
      { host: '::1', port: 22, count: 1 },
      { host: 'sk-ant-abcdefgh1234.evil.example', port: 443, count: 4 },
      { host: 'a\u0000b.example', port: 443, count: 1 },
    ];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[0]?.rows).toEqual([
      { host: DENIED_HOST_UNREADABLE, port: 22, internal: true, count: 1 },
      { host: DENIED_HOST_MASKED, port: 443, internal: false, count: 4 },
      { host: DENIED_HOST_UNREADABLE, port: 443, internal: false, count: 1 },
    ]);
    expect(JSON.stringify(w.batches)).not.toContain('sk-ant');
  });

  it('a failed write is offered again on the next call; collect never throws', async () => {
    let fail = true;
    const w = collectWorld({ storeFails: () => fail });
    (w.proxy as ScriptedProxy).next = [{ host: 'evil.example', port: 443, count: 3 }];
    await expect(w.egress.collect(HANDLE, RUN)).resolves.toBeUndefined();
    expect(w.batches).toHaveLength(0);
    expect(w.warnings.map((x) => x.event)).toEqual(['egress.collect_failed']);
    fail = false;
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[0]?.rows).toEqual([{ host: 'evil.example', port: 443, internal: false, count: 3 }]);
  });

  it('an unreadable proxy is logged, not thrown, and the log carries no host', async () => {
    const w = collectWorld();
    (w.proxy as ScriptedProxy).next = new Error('evil.example exploded');
    await expect(w.egress.collect(HANDLE, RUN)).resolves.toBeUndefined();
    expect(JSON.stringify(w.warnings)).not.toContain('evil.example');
    expect(w.warnings[0]?.event).toBe('egress.collect_failed');
  });

  it("never stores one run's denials under another", async () => {
    const w = collectWorld();
    (w.proxy as ScriptedProxy).next = [{ host: 'evil.example', port: 443, count: 3 }];
    await w.egress.collect(HANDLE, '6b1e9a2c-1f6e-4d2a-8f0e-111111111111');
    expect(w.batches).toHaveLength(0);
    expect(w.warnings[0]?.event).toBe('egress.collect_refused');
  });

  it('overlapping calls for one proxy store each delta once', async () => {
    const w = collectWorld({ storeDelayMs: 20 });
    (w.proxy as ScriptedProxy).next = [{ host: 'evil.example', port: 443, count: 7 }];
    await Promise.all([w.egress.collect(HANDLE, RUN), w.egress.collect(HANDLE, RUN), w.egress.collect(HANDLE, RUN)]);
    const total = w.batches.flatMap((b) => b.rows).reduce((n, r) => n + r.count, 0);
    expect(total).toBe(7);
  });

  it('malformed proxy entries are dropped; a counter that starts again counts in full', async () => {
    const w = collectWorld();
    const p = w.proxy as ScriptedProxy;
    p.next = [
      { host: 'evil.example', port: 70000, count: 1 },
      { host: 'evil.example', port: 443, count: -1 },
      { host: 42 as unknown as string, port: 443, count: 1 },
      { host: 'evil.example', port: 443, count: 5 },
    ];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[0]?.rows).toEqual([{ host: 'evil.example', port: 443, internal: false, count: 5 }]);
    expect(w.warnings).toEqual([{ event: 'egress.denials_dropped', fields: { runId: RUN, count: 3 } }]);
    p.next = [{ host: 'evil.example', port: 443, count: 2 }];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[1]?.rows).toEqual([{ host: 'evil.example', port: 443, internal: false, count: 2 }]);
  });

  it(`more than ${DENIED_PAIRS_MAX} destinations: the rest are counted under one fixed pair`, async () => {
    const w = collectWorld();
    const p = w.proxy as ScriptedProxy;
    p.next = Array.from({ length: DENIED_PAIRS_MAX + 50 }, (_, n) => ({
      host: `h${n}.evil.example`,
      port: 443,
      count: 2,
    }));
    await w.egress.collect(HANDLE, RUN);
    const rows = w.batches[0]?.rows ?? [];
    expect(rows).toHaveLength(DENIED_PAIRS_MAX + 1);
    expect(rows.find((r) => r.host === DENIED_HOST_UNREADABLE)).toEqual({
      host: DENIED_HOST_UNREADABLE,
      port: 0,
      internal: false,
      count: 100,
    });
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe((DENIED_PAIRS_MAX + 50) * 2);
    // A known pair keeps its own row after the cap; a new one still folds.
    const earlier = p.next instanceof Error ? [] : p.next;
    p.next = [
      { host: 'h0.evil.example', port: 443, count: 3 },
      ...earlier.slice(1),
      { host: 'late.evil.example', port: 443, count: 1 },
    ];
    await w.egress.collect(HANDLE, RUN);
    expect(w.batches[1]?.rows).toEqual([
      { host: 'h0.evil.example', port: 443, internal: false, count: 1 },
      { host: DENIED_HOST_UNREADABLE, port: 0, internal: false, count: 1 },
    ]);
  });

  it('reads FakeProxy denials end to end', async () => {
    const fake = new FakeProxy();
    try {
      const w = collectWorld({ proxy: fake });
      const h = await fake.start(
        { runId: RUN, sandbox: { mirrors: [], tunnels: [], open: false, inject: [] }, seat: null },
        {},
      );
      fake.addDenial(h, '10.0.0.9', 5432, 2);
      fake.addDenial(h, 'unlisted.example', 443);
      await w.egress.collect(h, RUN);
      expect(w.batches[0]?.rows).toEqual([
        { host: '10.0.0.9', port: 5432, internal: true, count: 2 },
        { host: 'unlisted.example', port: 443, internal: false, count: 1 },
      ]);
    } finally {
      await fake.cleanup();
    }
  });
});

// v0.8 (plan-v0.8 3.1, inv-79): the app's credentials become the plan's inject rules, from the
// registry only, each bound to host, methods and path prefixes; the builder still refuses every one
// while `INJECTION_MODE` is `off` (inv-54).
describe('v0.8 credential registry in the plan (inv-79)', () => {
  const PAY = {
    name: 'payments',
    file: '/run/secrets/payments',
    host: 'api.payments.example',
    methods: ['POST' as const],
    pathPrefixes: ['/v1/charges/'],
    header: 'authorization',
    owner: 'platform-team',
    rotatesOn: 'on-departure',
    production: false as const,
  };
  const withRegistry: DeployConfig = { ...DEPLOY, credentials: [PAY] };
  const allowing = lane({ egress: 'package-mirrors', allowHosts: ['api.payments.example'] });

  it('an app with no credential plans as before: no inject rule', () => {
    expect(plan({ deploy: withRegistry, appCredentials: [] }).sandbox.inject).toEqual([]);
    expect(plan({ deploy: withRegistry, appCredentials: ['model'] }).sandbox.inject).toEqual([]);
  });

  it('a registered credential becomes its bound rule, refused while injection is off', () => {
    const r = refused({ lane: allowing, deploy: withRegistry, appCredentials: ['payments'] });
    expect(r.map((x) => x.rule)).toEqual([EGRESS_PLAN_RULES.injectionOff]);
    expect(egressStartFailure(r)).toEqual({ check: 'proxy-refused', rules: ['injection-off'] });
  });

  it('an unregistered or unknown name refuses the plan; open is the gate’s refusal', () => {
    expect(egressStartFailure(refused({ deploy: withRegistry, appCredentials: ['npm-token'] }))).toEqual({
      check: 'proxy-refused',
      rules: ['credential-unregistered'],
    });
    expect(egressStartFailure(refused({ deploy: withRegistry, appCredentials: null }))).toEqual({
      check: 'proxy-refused',
      rules: ['credentials-unknown'],
    });
    const open = refused({ lane: lane({ egress: 'open' }), deploy: withRegistry, appCredentials: ['npm-token'] });
    expect(egressStartFailure(open)).toEqual({ check: 'egress-open-private', rules: [G.appCredential] });
  });

  it('a credential host outside allowHosts is refused too (identity 5)', () => {
    const r = refused({ deploy: withRegistry, appCredentials: ['payments'] });
    expect(r.map((x) => x.rule).sort()).toEqual([
      EGRESS_PLAN_RULES.injectHostNotAllowed,
      EGRESS_PLAN_RULES.injectionOff,
    ]);
  });
});
