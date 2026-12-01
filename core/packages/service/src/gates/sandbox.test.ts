// v0.6 gates (plan-v0.6 §3.6): inv-50 (the isolation floor over ceiling × Runner × delivered) and
// inv-52 (`egress: open` never with a private repo or a credential, nor when either is unknown).
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  type EffectiveConfig,
  type EffectiveSandbox,
  type IsolationLevel,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { RepoFacts } from '../context.js';
import { SANDBOX_GATE_RULES as G, gateFailure, openEgressGate, sandboxStartGate } from './sandbox.js';

const DEPLOY: DeployConfig = {
  sandbox: {
    adapter: 'e2b',
    e2bUrl: 'http://127.0.0.1:3000',
    templateId: 'asf-runner',
    templateDigest: `sha256:${'a'.repeat(64)}`,
    maxConcurrent: 1,
    mirrors: ['registry.npmjs.org'],
  },
  proxy: {
    envoyBin: '/opt/envoy',
    envoyDigest: `sha256:${'b'.repeat(64)}`,
    listenHost: '10.0.0.1',
    seatPort: 15001,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
};

type Ceilings = EffectiveConfig['policy']['ceilings'];

function config(sandbox: Partial<EffectiveSandbox> | null, ceilings: Partial<Ceilings> = {}) {
  return {
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
      ...(sandbox ? { sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX, ...sandbox } } : {}),
    },
    policy: {
      name: 'local',
      apps: {},
      areas: [],
      approveMerge: null,
      ceilings: { maxTurns: 50, timeoutMinutes: 30, maxOpenPRs: 2, models: [], ...ceilings },
      deny: [],
    },
  } as unknown as Pick<EffectiveConfig, 'lane' | 'policy'>;
}

const E2B = { isolation: 'vm', egress: 'package-mirrors' };
const PROXY = { adapter: 'envoy' };

describe('inv-50: the isolation floor', () => {
  // Independent of `isolationRank`: the order of 3.6, strongest first.
  const RANK: Record<string, number> = { vm: 0, gvisor: 1, container: 2 };
  const LEVELS: IsolationLevel[] = ['vm', 'gvisor', 'container'];
  const rows: [IsolationLevel | undefined, IsolationLevel, string][] = [];
  for (const ceiling of [undefined, ...LEVELS]) {
    for (const runner of LEVELS)
      for (const delivered of [...LEVELS, 'poc-vm', 'kvm-ish']) rows.push([ceiling, runner, delivered]);
  }

  it.each(rows)('ceiling %s × runner %s × delivered %s', (ceiling, runner, delivered) => {
    const r = sandboxStartGate({
      config: config({ isolation: runner }, ceiling ? { isolation: ceiling } : {}),
      delivered: { isolation: delivered, egress: 'package-mirrors' },
      deploy: DEPLOY,
      proxy: PROXY,
    });
    const runnerOk = (RANK[runner] ?? 9) <= (RANK[ceiling ?? 'vm'] ?? 0);
    const deliveredOk = delivered in RANK && (RANK[delivered] ?? 9) <= (RANK[runner] ?? 0);
    const underCeiling = delivered in RANK && (RANK[delivered] ?? 9) <= (RANK[ceiling ?? 'vm'] ?? 0);
    if (runnerOk && deliveredOk) {
      expect(r).toEqual({ ok: true, sandbox: { isolation: runner, egress: 'none', allowHosts: [] } });
      return;
    }
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.check).toBe('isolation-floor');
    if (!runnerOk) expect(r.rules).toContain(G.runnerBelowCeiling);
    if (!deliveredOk) expect(r.rules).toContain(G.deliveredBelowRunner);
    if (!underCeiling) expect(r.rules).toContain(G.deliveredBelowCeiling);
    // What this deployment delivers does not change while the run waits: such a run fails at once.
    expect(r.fatal).toBe(!deliveredOk || !underCeiling);
  });

  it('(bi) a container Runner with no local ceiling is refused; with a local container ceiling it runs on vm', () => {
    const refused = sandboxStartGate({
      config: config({ isolation: 'container' }),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(refused).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.runnerBelowCeiling], fatal: false });
    const runs = sandboxStartGate({
      config: config({ isolation: 'container' }, { isolation: 'container' }),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(runs.ok).toBe(true);
  });

  it('a configuration without a sandbox block reads as vm, none, no hosts', () => {
    expect(sandboxStartGate({ config: config(null), delivered: E2B, deploy: DEPLOY, proxy: PROXY })).toEqual({
      ok: true,
      sandbox: { isolation: 'vm', egress: 'none', allowHosts: [] },
    });
  });

  it('decision 55: the poc-vm adapter (poc-vm, open egress) never starts a v0.6 run', () => {
    const r = sandboxStartGate({
      config: config(null),
      delivered: { isolation: 'poc-vm', egress: 'open' },
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r).toMatchObject({
      ok: false,
      check: 'isolation-floor',
      rules: [G.deliveredBelowRunner, G.deliveredBelowCeiling, G.egressNotEnforced],
      fatal: true,
    });
  });

  it('an adapter that reports open egress is refused even at vm (its network is not closed)', () => {
    const r = sandboxStartGate({
      config: config({ egress: 'open' }, { egress: 'open' }),
      delivered: { isolation: 'vm', egress: 'open' },
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.egressNotEnforced], fatal: true });
  });

  it('an adapter with no way to its proxy holds only an egress-none lane', () => {
    const closed = { isolation: 'vm', egress: 'none' };
    expect(sandboxStartGate({ config: config(null), delivered: closed, deploy: DEPLOY, proxy: PROXY }).ok).toBe(true);
    const r = sandboxStartGate({
      config: config({ egress: 'package-mirrors' }, { egress: 'package-mirrors' }),
      delivered: closed,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r).toMatchObject({ ok: false, rules: [G.egressUnavailable], fatal: true });
  });

  it('no sandbox adapter configured: isolation-floor, the run stays queued', () => {
    const r = sandboxStartGate({
      config: config(null),
      delivered: E2B,
      deploy: { ...DEPLOY, sandbox: null },
      proxy: PROXY,
    });
    expect(r).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.noSandboxAdapter], fatal: false });
    expect(sandboxStartGate({ config: config(null), delivered: E2B, deploy: undefined, proxy: PROXY })).toMatchObject({
      ok: false,
      check: 'isolation-floor',
      rules: [G.noSandboxAdapter],
    });
  });
});

describe('runtime 1: no run without its proxy', () => {
  it('no proxy configured, or the placeholder proxy: proxy-refused', () => {
    expect(
      sandboxStartGate({ config: config(null), delivered: E2B, deploy: { ...DEPLOY, proxy: null }, proxy: PROXY }),
    ).toMatchObject({ ok: false, check: 'proxy-refused', rules: [G.noProxyConfig], fatal: false });
    expect(
      sandboxStartGate({ config: config(null), delivered: E2B, deploy: DEPLOY, proxy: { adapter: 'not-wired' } }),
    ).toMatchObject({ ok: false, check: 'proxy-refused', rules: [G.proxyNotWired] });
  });
});

describe('egress and allowHosts within their ceilings (re-checked at start)', () => {
  it.each([
    ['none', undefined, true],
    ['package-mirrors', undefined, false],
    ['package-mirrors', 'package-mirrors', true],
    ['open', 'package-mirrors', false],
    ['open', 'open', true],
    ['package-mirrors', 'none', false],
  ] as const)('lane %s under ceiling %s → ok %s', (egress, ceiling, ok) => {
    const r = sandboxStartGate({
      config: config({ egress }, ceiling ? { egress: ceiling } : {}),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r.ok).toBe(ok);
    if (!r.ok) expect(r).toMatchObject({ check: 'limits-over-ceiling', rules: [G.egressOverCeiling], fatal: false });
  });

  it('allowHosts must be within the ceiling (case and trailing dot ignored); absent ceiling allows none', () => {
    const ok = sandboxStartGate({
      config: config(
        { egress: 'package-mirrors', allowHosts: ['API.example.com.'] },
        { egress: 'package-mirrors', allowHosts: ['api.example.com'] },
      ),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(ok.ok).toBe(true);
    for (const allowHosts of [undefined, ['other.example.com']]) {
      const r = sandboxStartGate({
        config: config(
          { egress: 'package-mirrors', allowHosts: ['api.example.com'] },
          { egress: 'package-mirrors', ...(allowHosts ? { allowHosts } : {}) },
        ),
        delivered: E2B,
        deploy: DEPLOY,
        proxy: PROXY,
      });
      expect(r).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.allowHostsOverCeiling] });
    }
  });

  it('an unknown egress ceiling reads as none', () => {
    const r = sandboxStartGate({
      config: config({ egress: 'package-mirrors' }, { egress: 'everything' as never }),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.egressOverCeiling] });
  });

  it('an unreadable sandbox block refuses', () => {
    const r = sandboxStartGate({
      config: config({ egress: 'everything' as never, isolation: 'vm' }),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(r).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.badSandboxBlock] });
    const unknownRunner = sandboxStartGate({
      config: config({ isolation: 'firecracker' as never }, { isolation: 'container' }),
      delivered: E2B,
      deploy: DEPLOY,
      proxy: PROXY,
    });
    expect(unknownRunner).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.runnerBelowCeiling] });
  });

  it('several checks refuse: the first in order is reported, all are kept', () => {
    const r = gateFailure([
      { check: 'proxy-refused', rule: G.noProxyConfig, message: 'x' },
      { check: 'isolation-floor', rule: G.noSandboxAdapter, message: 'x' },
    ]);
    expect(r).toMatchObject({ check: 'isolation-floor', rules: [G.noSandboxAdapter], fatal: false });
    expect(r?.refusals).toHaveLength(2);
    expect(gateFailure([])).toBeNull();
  });
});

describe('inv-52: egress open only with public repos and no credential, both known', () => {
  const repo = (p: boolean | null): RepoFacts => ({ repo: { owner: 'owner', name: `r${String(p)}` }, private: p });
  const rows: [string, RepoFacts[] | null, string[] | null, string[]][] = [
    ['public, no credential', [repo(false)], [], []],
    ['two public repos', [repo(false), repo(false)], [], []],
    ['private repo', [repo(true)], [], [G.repoPrivate]],
    ['visibility unknown', [repo(null)], [], [G.repoVisibilityUnknown]],
    ['public and private', [repo(false), repo(true)], [], [G.repoPrivate]],
    ['no repo named', [], [], [G.noRepo]],
    ['repos unknown', null, [], [G.noRepo]],
    ['a credential', [repo(false)], ['npm-token'], [G.appCredential]],
    ['credentials unknown', [repo(false)], null, [G.appCredentialsUnknown]],
    [
      'everything wrong',
      [repo(true), repo(null)],
      null,
      [G.repoPrivate, G.repoVisibilityUnknown, G.appCredentialsUnknown],
    ],
  ];
  it.each(rows)('%s', (_name, repos, appCredentials, want) => {
    const out = openEgressGate({ egress: 'open', repos, appCredentials });
    expect(out.map((r) => r.rule)).toEqual(want);
    for (const r of out) {
      expect(r.check).toBe('egress-open-private');
      // Fixed text: never a repo name.
      expect(r.message).not.toMatch(/owner|rtrue|rnull|rfalse/);
    }
  });

  it('only open is gated: none and package-mirrors pass with a private repo', () => {
    for (const egress of ['none', 'package-mirrors']) {
      expect(openEgressGate({ egress, repos: [repo(true)], appCredentials: null })).toEqual([]);
    }
  });
});
