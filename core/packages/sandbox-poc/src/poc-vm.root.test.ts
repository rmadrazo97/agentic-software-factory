// Root mode through the direct channel (ASF_ROOT_TESTS=1, as root): the runner as it runs in the
// VM, against a throwaway account it creates and removes. The sandbox contract runs with the
// binary pin on (contract binaries are copied into the harness folder); the VM contract checks
// the home reset, the pin and create's fail-closed checks.
import { sandboxContract, sandboxVmContract } from '@asf/seams/contract';
import { describe, it, vi } from 'vitest';
import { directChannel } from './channel.js';
import { PocVmSandbox } from './poc-vm.js';
import { isRoot, makeThrowawayFixture, PinnedArgvSandbox, type RootFixture } from './testing/fixtures.js';
import { RUNNER_PATH } from './testing/paths.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 120_000 });

const enabled = process.env.ASF_ROOT_TESTS === '1' && (await isRoot());

function sandboxFor(f: RootFixture): PocVmSandbox {
  const env: Record<string, string> = f.conf ? { ASF_RUNNER_CONF: f.conf } : {};
  return new PocVmSandbox({ channel: directChannel({ runnerPath: RUNNER_PATH, env }) });
}

if (enabled) {
  sandboxContract('poc-vm (direct channel, root mode, pinned binaries)', async () => {
    const f = await makeThrowawayFixture();
    const inner = sandboxFor(f);
    return {
      sandbox: new PinnedArgvSandbox(inner, f.pinned),
      pathOf: (h) => `${f.base}/${h.runId}/${h.stepId}`,
      cleanup: async () => {
        for (const h of await inner.list()) await inner.destroy(h);
        await f.cleanup();
      },
    };
  });

  sandboxVmContract('poc-vm (direct channel, root mode)', async () => {
    const f = await makeThrowawayFixture();
    const sandbox = sandboxFor(f);
    return {
      sandbox,
      home: f.home,
      keepList: f.keepList,
      harnessBinary: f.harnessBinary,
      plantInHome: f.plantInHome,
      homeHas: f.homeHas,
      plantLeftoverProcess: f.plantLeftoverProcess,
      openHostProbe: f.openHostProbe,
      cleanup: async () => {
        for (const h of await sandbox.list()) await sandbox.destroy(h);
        await f.cleanup();
      },
    };
  });
} else {
  describe('poc-vm root mode', () => {
    it.skip('needs ASF_ROOT_TESTS=1 and root', () => {});
  });
}
