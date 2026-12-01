// sandboxContract from @asf/seams against E2bSandbox on its real HTTP client and the fake E2B
// server (plan-v0.6 V6-3). Every create gets the run's proxy through `createOpts` (V6-0, request
// ahead-v06-e2b 2). The fake's VMs have a closed network, so the contract's egress-escape case
// fails to connect for a real reason. `egressContract`'s policy group runs here with `NodeProxy`
// in wave B (V6-3; see core/.build/notes/V6-0.md).
import { sandboxContract } from '@asf/seams/contract';
import { describe, it } from 'vitest';
import { namespacesAvailable } from './testing/fake-e2b-server.js';
import { type Rig, startRig } from './testing/harness.js';

const ns = await namespacesAvailable();

if (ns.ok) {
  sandboxContract('e2b (fake E2B server)', async () => {
    const rig: Rig = await startRig();
    return {
      sandbox: rig.adapter,
      createOpts: async () => ({ proxy: rig.proxy }),
      pathOf: (h) => `${rig.fake.homeOf(h.id)}/asf/step`,
      cleanup: rig.close,
    };
  });
} else {
  describe('sandboxContract: e2b (fake E2B server)', () => {
    it.skip(`needs Linux user, PID, mount and network namespaces: ${ns.reason}`, () => {});
  });
}
