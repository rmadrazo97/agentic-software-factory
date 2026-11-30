// sandboxContract through the direct channel in user mode: the real runner script and the real
// adapter, run as the caller. It tests the plumbing (framing, tar, timeouts, caps, kill by
// session and folder); the isolation guarantees are root mode's (poc-vm.root.test.ts).
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sandboxContract } from '@asf/seams/contract';
import { vi } from 'vitest';
import { directChannel } from './channel.js';
import { PocVmSandbox } from './poc-vm.js';
import { RUNNER_PATH } from './testing/paths.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

sandboxContract('poc-vm (direct channel, user mode)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'asf-pocvm-user-'));
  const base = join(dir, 'runs');
  const conf = join(dir, 'runner.conf');
  await writeFile(conf, `base=${base}\n`);
  const sandbox = new PocVmSandbox({
    channel: directChannel({ runnerPath: RUNNER_PATH, env: { ASF_RUNNER_MODE: 'user', ASF_RUNNER_CONF: conf } }),
  });
  return {
    sandbox,
    pathOf: (h) => join(base, h.runId, h.stepId),
    cleanup: async () => {
      for (const h of await sandbox.list()) await sandbox.destroy(h);
      await rm(dir, { recursive: true, force: true });
    },
  };
});
