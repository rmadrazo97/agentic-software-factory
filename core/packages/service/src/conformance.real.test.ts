// Plan-v0.6 §10 check 2, wave D (the owner, on the KVM host): `sandboxContract` and
// `egressContract` against real E2B Embed behind real Envoy, `boundary: 'real'`. Run by
// `scripts/conformance.sh --adapter e2b --proxy envoy`, which also runs `proxyContract` on the real
// Envoy (`@asf/proxy`'s `envoy-runner.envoy.test.ts`) and fails on any skipped case.
//
// Everywhere else (CI, the build container) this file reports one skipped case and nothing else:
// nothing in CI touches a real microVM (§11), and a skip is never a pass (inv-48).
//
// Inputs (environment):
//   ASF_CONFORMANCE_CONFIG  the deployment's `service.yaml` (its `deploy` block names E2B and Envoy)
//   ASF_CONFORMANCE_PROBES  a JSON file: `egressContract`'s `EgressBoundaryProbes`, plus
//                           `egressProbe` ({host, port}: a public TCP endpoint for `sandboxContract`)
// The contract names (`PROXY_CONTRACT_NAMES`) must resolve, for Envoy, to the suite's upstreams on
// this host: the runbook's "Conformance" section says how (a hosts file and the conformance allows).
import { readFileSync } from 'node:fs';
import type { EgressPlan, ProxyHandle } from '@asf/seams';
import {
  type EgressBoundaryProbes,
  egressContract,
  type SandboxContractEnv,
  sandboxContract,
} from '@asf/seams/contract';
import { describe, it } from 'vitest';
import { loadServiceConfig } from './config.js';
import { outsideVantages } from './testing/outside.js';
import { conformanceAdapters } from './wiring.js';

const configPath = process.env.ASF_CONFORMANCE_CONFIG;
const probesPath = process.env.ASF_CONFORMANCE_PROBES;

/** The plan every `create` of `sandboxContract` gets its proxy from: nothing goes out. */
const closedPlan = (runId: string): EgressPlan => ({
  runId,
  sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
  seat: null,
});

if (!configPath || !probesPath) {
  describe('conformance: e2b + envoy (real, plan-v0.6 §10 check 2)', () => {
    it.skip('needs ASF_CONFORMANCE_CONFIG and ASF_CONFORMANCE_PROBES (the owner, on the KVM host)', () => {});
  });
} else {
  const config = await loadServiceConfig(configPath);
  const probes = JSON.parse(readFileSync(probesPath, 'utf8')) as EgressBoundaryProbes & {
    egressProbe: { host: string; port: number };
  };
  const { sandbox, proxy, watch } = await conformanceAdapters(config);
  const started: ProxyHandle[] = [];

  const e2bReal = async (): Promise<SandboxContractEnv> => ({
    sandbox,
    boundary: 'real',
    egressProbe: probes.egressProbe,
    // The run user's processes are in the microVMs, not in this machine's list.
    listProcesses: () => watch.listProcesses(),
    createOpts: async () => {
      const h = await proxy.start(closedPlan(`conformance-sb-${started.length + 1}`), {});
      started.push(h);
      return { proxy: h.sandbox };
    },
  });
  // Measured on real E2B: a create takes 5.2 to 5.3 s and a case with one 5.5 to 5.8 s. A create
  // that waits out a dropped reply again (30.5 s and more, before #354) must fail here.
  sandboxContract('e2b (real)', e2bReal, { createLimitMs: 15_000 });

  egressContract('e2b + envoy (real)', async () => {
    const outside = await outsideVantages();
    return {
      sandbox,
      proxy,
      boundary: 'real',
      probes,
      outside,
      sandboxAddress: async (h) => watch.sandboxAddress(h.id),
      cleanup: async () => {
        for (const h of started) await proxy.stop(h).catch(() => undefined);
        await outside.close();
      },
    };
  });
}
