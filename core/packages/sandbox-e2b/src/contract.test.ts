// sandboxContract from @asf/seams, unchanged, against E2bSandbox on its real HTTP client and the
// fake E2B server (plan-v0.6 V6-3). The fake's VMs have a closed network, so the contract's
// egress-escape case fails to connect for a real reason. `egressContract` does not exist before
// V6-0; its policy group runs here once it does (see notes/ahead-v06-e2b.md).
import { sandboxContract } from '@asf/seams/contract';
import { describe, it } from 'vitest';
import { namespacesAvailable } from './testing/fake-e2b-server.js';
import { type Rig, startRig, withCreateOpts } from './testing/harness.js';

const ns = await namespacesAvailable();

if (ns.ok) {
  sandboxContract('e2b (fake E2B server)', async () => {
    const rig: Rig = await startRig();
    return {
      sandbox: withCreateOpts(rig.adapter, async () => ({ proxy: rig.proxy })),
      pathOf: (h) => `${rig.fake.homeOf(h.id)}/asf/step`,
      cleanup: rig.close,
    };
  });
} else {
  describe('sandboxContract: e2b (fake E2B server)', () => {
    it.skip(`needs Linux user, PID, mount and network namespaces: ${ns.reason}`, () => {});
  });
}
