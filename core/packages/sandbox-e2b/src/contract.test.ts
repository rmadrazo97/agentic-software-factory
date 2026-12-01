// The seam suites on E2bSandbox over its real HTTP client and the fake E2B server (plan-v0.6 V6-3):
// `sandboxContract`, and `egressContract` with the reference `NodeProxy` as the run's proxy. Every
// create gets the run's proxy (`createOpts`; `egressContract` passes its own proxy's handle).
//
// Both declare `boundary: 'simulated'` (inv-48): the fake's VMs sit in a network namespace the
// fake closes by itself, not E2B's network settings, so a boundary case passing here would prove
// nothing about the adapter. The boundary group and `sandboxContract`'s escape case are reported
// as skipped, never as passed; wave D runs them on real E2B with `boundary: 'real'`. The policy
// group runs for real: from inside the fake VM (bash `/dev/tcp`), through the one forwarded
// address and port, to the proxy.
import { egressContract, sandboxContract } from '@asf/seams/contract';
import { describe, it } from 'vitest';
import { namespacesAvailable } from './testing/fake-e2b-server.js';
import { contractProxy, type Rig, startRig } from './testing/harness.js';

const ns = await namespacesAvailable();

if (ns.ok) {
  sandboxContract('e2b (fake E2B server)', async () => {
    const rig: Rig = await startRig();
    return {
      sandbox: rig.adapter,
      createOpts: async () => ({ proxy: rig.proxy }),
      boundary: 'simulated',
      pathOf: (h) => `${rig.fake.homeOf(h.id)}/asf/step`,
      cleanup: rig.close,
    };
  });

  egressContract('e2b (fake E2B server) with NodeProxy', async (up) => {
    const rig: Rig = await startRig();
    const proxy = contractProxy(up);
    return {
      sandbox: rig.adapter,
      proxy,
      boundary: 'simulated',
      cleanup: async () => {
        for (const h of await proxy.list()) await proxy.stop(h);
        await rig.close();
      },
    };
  });
} else {
  describe('sandboxContract and egressContract: e2b (fake E2B server)', () => {
    it.skip(`needs Linux user, PID, mount and network namespaces: ${ns.reason}`, () => {});
  });
}
