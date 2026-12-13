// The ssh channel as wiring uses it (ASF_ROOT_TESTS=1, as root, with ASF_SSH_TARGET pointing at
// this machine, e.g. the CI `checks` job's `asf-ctl@localhost`, whose key is forced to the runner).
// The runner uses its defaults there (`asf-run`); the fixture adds test binaries and placeholders.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sandboxContract, sandboxVmContract } from '@asf/seams/contract';
import { describe, it, vi } from 'vitest';
import { sshChannel } from './channel.js';
import { PocVmSandbox } from './poc-vm.js';
import { isRoot, makeSystemFixture, PinnedArgvSandbox, type RootFixture } from './testing/fixtures.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 120_000 });

const target = process.env.ASF_SSH_TARGET ?? '';
// The plant and probe hooks act on this machine, so the target must be this machine.
const local = /@(localhost|127\.0\.0\.1)$/.test(target);
const enabled = process.env.ASF_ROOT_TESTS === '1' && local && (await isRoot());

function sandbox(): PocVmSandbox {
  const home = process.env.HOME;
  const knownHosts =
    process.env.ASF_SSH_KNOWN_HOSTS ??
    (home && existsSync(join(home, '.ssh/known_hosts')) ? join(home, '.ssh/known_hosts') : undefined);
  const port = process.env.ASF_SSH_PORT ? Number(process.env.ASF_SSH_PORT) : undefined;
  return new PocVmSandbox({
    channel: sshChannel({
      target,
      ...(process.env.ASF_SSH_KEY ? { identityFile: process.env.ASF_SSH_KEY } : {}),
      ...(knownHosts ? { knownHostsFile: knownHosts } : {}),
      ...(port ? { port } : {}),
    }),
  });
}

if (enabled) {
  // One fixture for both suites: they share the run user, so they must not run at once.
  let made: Promise<RootFixture> | undefined;
  const fixture = () => {
    made ??= makeSystemFixture();
    return made;
  };

  sandboxContract('poc-vm (ssh, pinned binaries)', async () => {
    const f = await fixture();
    const inner = sandbox();
    return {
      sandbox: new PinnedArgvSandbox(inner, f.pinned),
      pathOf: (h) => `${f.base}/${h.runId}/${h.stepId}`,
      cleanup: async () => {
        for (const h of await inner.list()) await inner.destroy(h);
      },
    };
  });

  sandboxVmContract('poc-vm (ssh)', async () => {
    const f = await fixture();
    const sb = sandbox();
    return {
      sandbox: sb,
      home: f.home,
      keepList: f.keepList,
      harnessBinary: f.harnessBinary,
      plantInHome: f.plantInHome,
      homeHas: f.homeHas,
      plantLeftoverProcess: f.plantLeftoverProcess,
      openHostProbe: f.openHostProbe,
      cleanup: async () => {
        for (const h of await sb.list()) await sb.destroy(h);
        await f.cleanup();
      },
    };
  });
} else {
  describe('poc-vm over ssh', () => {
    it.skip('needs ASF_ROOT_TESTS=1, root and ASF_SSH_TARGET=<user>@localhost', () => {});
  });
}
