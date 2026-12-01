// Decision 80 (`deploy.mode: local`): the sandbox gate's local branch. It accepts exactly the Lima VM
// (`poc-vm`, open egress) behind the open-local proxy; the Runner and lane ceilings still hold; cloud
// mode is untouched (a `poc-vm` adapter, an open-local proxy or no deploy block still refuse there).
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  type EffectiveConfig,
  type EffectiveSandbox,
  LOCAL_OPEN_PROXY_ADAPTER,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { SANDBOX_GATE_RULES as G, sandboxStartGate } from './sandbox.js';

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

const LOCAL: DeployConfig = { mode: 'local', clientWork: false, sandbox: null, proxy: null };
const LIMA = { isolation: 'poc-vm', egress: 'open' };
const OPEN = { adapter: LOCAL_OPEN_PROXY_ADAPTER };

describe('decision 80: the sandbox gate in local mode', () => {
  it('passes the Lima VM behind the open-local proxy, with no deploy.sandbox or deploy.proxy', () => {
    expect(sandboxStartGate({ config: config(null), delivered: LIMA, deploy: LOCAL, proxy: OPEN })).toEqual({
      ok: true,
      sandbox: DEFAULT_EFFECTIVE_SANDBOX,
    });
  });

  it('anything but exactly poc-vm and open is fatal (the run fails, as a delivery below the floor)', () => {
    for (const delivered of [
      { isolation: 'vm', egress: 'package-mirrors' },
      { isolation: 'poc-vm', egress: 'none' },
      { isolation: 'container', egress: 'open' },
      { isolation: 'unknown', egress: 'open' },
    ]) {
      const r = sandboxStartGate({ config: config(null), delivered, deploy: LOCAL, proxy: OPEN });
      expect(r).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.localSandboxMismatch], fatal: true });
    }
  });

  it('any other proxy is refused (the run stays queued: a restart fixes wiring)', () => {
    for (const proxy of [{ adapter: 'envoy' }, { adapter: 'not-wired' }, { adapter: 'node' }]) {
      const r = sandboxStartGate({ config: config(null), delivered: LIMA, deploy: LOCAL, proxy });
      expect(r).toMatchObject({ ok: false, check: 'proxy-refused', rules: [G.localProxyMismatch], fatal: false });
    }
  });

  it('the Runner and lane ceilings still hold', () => {
    const weak = sandboxStartGate({
      config: config({ isolation: 'container' }, { isolation: 'vm' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(weak).toMatchObject({ ok: false, check: 'isolation-floor', rules: [G.runnerBelowCeiling] });
    const wide = sandboxStartGate({
      config: config({ egress: 'open' }, { egress: 'package-mirrors' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(wide).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.egressOverCeiling] });
    const host = sandboxStartGate({
      config: config({ egress: 'package-mirrors', allowHosts: ['x.example.com'] }, { egress: 'package-mirrors' }),
      delivered: LIMA,
      deploy: LOCAL,
      proxy: OPEN,
    });
    expect(host).toMatchObject({ ok: false, check: 'limits-over-ceiling', rules: [G.allowHostsOverCeiling] });
  });

  it('cloud mode is unchanged: the Lima VM, the open-local proxy or no deploy block still refuse', () => {
    for (const deploy of [null, undefined, { sandbox: null, proxy: null }, { ...LOCAL, mode: 'cloud' as const }]) {
      const r = sandboxStartGate({ config: config(null), delivered: LIMA, deploy, proxy: OPEN });
      expect(r).toMatchObject({ ok: false, check: 'isolation-floor', fatal: true });
      if (!r.ok) {
        const rules = r.refusals.map((x) => x.rule);
        expect(rules).toEqual(
          expect.arrayContaining([G.noSandboxAdapter, G.deliveredBelowRunner, G.egressNotEnforced]),
        );
        expect(rules).toContain(G.noProxyConfig);
        expect(rules).not.toContain(G.localSandboxMismatch);
      }
    }
  });
});
