// Health (WP-10 acceptance): reports Postgres, the harness pin and the VM probe; plus config and
// the CI check. FakeSandbox and FakeHarness stand in for the VM; the store is stubbed.
import type { FactoryState, Store } from '@asf/api';
import { type HarnessHost, SANDBOX_CREATE_RULES } from '@asf/seams';
import { FakeHarness, FakeProxy, FakeSandbox } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CiCheckResult, ServiceLogger } from './context.js';
import { createHealth, type HealthDeps } from './health.js';

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const COMMIT = 'c'.repeat(40);

type StubStore = Pick<Store, 'ping' | 'getFactoryState' | 'withSandboxSlot' | 'exportBacklog'> & {
  down: boolean;
  slotBusy: boolean;
  backlog: { cursor: number; rows: number; oldestAt: Date | null } | 'throws';
};

function stubStore(state: Partial<FactoryState> = {}): StubStore {
  const s: StubStore = {
    down: false,
    slotBusy: false,
    backlog: { cursor: 0, rows: 0, oldestAt: null },
    async exportBacklog() {
      if (s.backlog === 'throws') throw new Error('relation does not exist');
      return s.backlog;
    },
    async ping() {
      if (s.down) throw new Error('connection refused');
    },
    async getFactoryState() {
      if (s.down) throw new Error('connection refused');
      return {
        controlRepo: null,
        appliedCommit: COMMIT,
        lastFailedCommit: null,
        paused: false,
        pauseReason: null,
        modelMap: {},
        ...state,
      };
    },
    async withSandboxSlot<T>(fn: (slot: number) => Promise<T>) {
      if (s.slotBusy) return { acquired: false as const };
      return { acquired: true as const, value: await fn(1) };
    },
  };
  return s;
}

let sandbox: FakeSandbox;
beforeEach(() => {
  sandbox = new FakeSandbox();
});
afterEach(async () => {
  await sandbox.cleanup();
});

function deps(over: Partial<HealthDeps> = {}): HealthDeps & { store: StubStore } {
  const ci: CiCheckResult = { passed: true, treeSha: 'd'.repeat(40), failures: [] };
  return {
    config: { extraUsageOffConfirmedAt: '2026-11-30' },
    store: stubStore(),
    sandbox,
    harness: new FakeHarness({ version: '2.1.7' }),
    gates: () => ({ ciCheck: async () => ci }),
    factory: {
      current: () => ({ commit: COMMIT, runner: { harness: { version: '2.1.7' } }, apps: { 'my-app': {} } }),
      lastProblems: () => [],
    },
    log: quiet,
    now: () => new Date('2026-11-30T09:00:00Z'),
    ...over,
  } as HealthDeps & { store: StubStore };
}

describe('createHealth', () => {
  it('reports every check ok after a probe, and the probe leaves no sandbox', async () => {
    const h = createHealth(deps());
    await h.probe();
    const r = await h.report();
    expect(r).toEqual({
      postgres: { status: 'ok' },
      vm: { status: 'ok' },
      harnessPin: { status: 'ok', pinned: '2.1.7', found: '2.1.7' },
      config: { status: 'ok', appliedCommit: COMMIT, lastFailedCommit: null },
      ciCheck: [{ app: 'my-app', status: 'ok', failures: [] }],
      extraUsageOffConfirmedAt: '2026-11-30',
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
    });
    expect(await sandbox.list()).toEqual([]);
  });

  it('v0.4: the export line is on or off, the backlog rows and the oldest unsent age; nothing else', async () => {
    const on = deps({ config: { extraUsageOffConfirmedAt: null, telemetry: { enabled: true, environment: 'local' } } });
    on.store.backlog = { cursor: 7, rows: 12, oldestAt: new Date('2026-11-30T08:58:30Z') };
    expect((await createHealth(on).report()).export).toEqual({ on: true, backlog: 12, oldestAgeSeconds: 90 });
    // Off (no endpoint): the line still says so; the cursor follows the log.
    const off = deps();
    expect((await createHealth(off).report()).export).toEqual({ on: false, backlog: 0, oldestAgeSeconds: null });
    // Unreadable backlog: the line is absent ("unknown" at the doors), never a guess.
    off.store.backlog = 'throws';
    expect(await createHealth(off).report()).not.toHaveProperty('export');
    off.store.down = true;
    expect(await createHealth(off).report()).not.toHaveProperty('export');
  });

  it('is unknown, not ok, before the first probe', async () => {
    const r = await createHealth(deps()).report();
    expect(r.vm).toEqual({ status: 'unknown', rule: 'not-probed' });
    expect(r.harnessPin.status).toBe('unknown');
  });

  it('fails the pin when the VM binary differs from the runner pin', async () => {
    const h = createHealth(deps({ harness: new FakeHarness({ version: '2.1.8' }) }));
    await h.probe();
    expect((await h.report()).harnessPin).toEqual({
      status: 'fail',
      rule: 'harness-version',
      pinned: '2.1.7',
      found: '2.1.8',
    });
  });

  it('fails the VM probe on a create refusal and leaves the pin unknown', async () => {
    sandbox.refuseNextCreate([{ rule: SANDBOX_CREATE_RULES.hostReachable, message: 'the host answered' }]);
    const h = createHealth(deps());
    await h.probe();
    const r = await h.report();
    expect(r.vm).toEqual({ status: 'fail', rule: 'host-reachable' });
    expect(r.harnessPin).toMatchObject({ status: 'unknown', rule: 'vm-unavailable', found: null });
  });

  it('fails the VM probe when the sandbox cannot be reached', async () => {
    const broken = new FakeSandbox();
    broken.create = async () => {
      throw new Error('ssh: connect to host lima-asf port 22: Connection refused');
    };
    const h = createHealth(deps({ sandbox: broken }));
    await h.probe();
    expect((await h.report()).vm).toEqual({ status: 'fail', rule: 'vm-unreachable' });
  });

  it('fails Postgres when the store does not answer', async () => {
    const d = deps();
    d.store.down = true;
    const r = await createHealth(d).report();
    expect(r.postgres).toEqual({ status: 'fail', rule: 'postgres-unavailable' });
  });

  it('keeps the last VM result while a step holds the sandbox slot', async () => {
    const d = deps();
    const h = createHealth(d);
    await h.probe();
    d.store.slotBusy = true;
    let created = 0;
    const orig = sandbox.create.bind(sandbox);
    sandbox.create = (...a) => {
      created++;
      return orig(...a);
    };
    await h.probe();
    expect(created).toBe(0);
    expect((await h.report()).vm.status).toBe('ok');
  });

  it('shows a refused head and a missing config as failed config', async () => {
    const failing = createHealth(
      deps({
        store: stubStore({ lastFailedCommit: 'e'.repeat(40) }),
        factory: {
          current: () => ({ commit: COMMIT, runner: { harness: { version: '2.1.7' } }, apps: {} }),
          lastProblems: () => [{}],
        },
      }),
    );
    expect((await failing.report()).config).toEqual({
      status: 'fail',
      rule: 'config-invalid',
      appliedCommit: COMMIT,
      lastFailedCommit: 'e'.repeat(40),
    });
    const none = createHealth(
      deps({ store: stubStore({ appliedCommit: null }), factory: { current: () => null, lastProblems: () => [] } }),
    );
    const r = await none.report();
    expect(r.config).toMatchObject({ status: 'fail', rule: 'not-applied' });
    expect(r.harnessPin).toMatchObject({ status: 'unknown', rule: 'no-config', pinned: null });
  });

  it('reports CI check failures per app, and unknown when the check cannot run', async () => {
    const failures = [{ file: '.github/workflows/ci.yml', line: 3, rule: 'secrets', fix: 'use GITHUB_TOKEN only' }];
    const d = deps({
      factory: {
        current: () => ({ commit: COMMIT, runner: { harness: { version: '2.1.7' } }, apps: { a: {}, b: {} } }),
        lastProblems: () => [],
      },
      gates: () => ({
        ciCheck: async (app: string) => {
          if (app === 'b') throw new Error('forge down');
          return { passed: false, treeSha: null, failures };
        },
      }),
    });
    const h = createHealth(d);
    await h.probe();
    expect((await h.report()).ciCheck).toEqual([
      { app: 'a', status: 'fail', rule: 'secrets', failures },
      { app: 'b', status: 'unknown', rule: 'ci-check-unavailable', failures: [] },
    ]);
  });
});

// AU-7 (plan-autonomy §3): the toolchain line, wanted (the applied apps) against found (the VM's
// manifest through the runner's read-only `toolchains` verb). It is the optional `vmToolchains`
// action's answer; `status`'s report never carries it (inv-X-1).
describe('AU-7: the toolchain line', () => {
  const withApps = (apps: Record<string, unknown>) => ({
    current: () => ({ commit: COMMIT, runner: { harness: { version: '2.1.7' } }, apps }),
    lastProblems: () => [],
  });
  const rusty = { getrusty: { toolchains: { rust: '1.91.1', packages: ['libgtk-3-dev'] } } };

  it('absent when no app declares toolchains, or the sandbox is not the PoC VM (the default is unchanged)', async () => {
    const none = createHealth(deps({ vmToolchains: async () => 'node 24.23.0\n' }));
    await none.probe();
    expect(none.vmToolchains()).toEqual({ appliedCommit: COMMIT, apps: [], check: null });
    expect(await none.report()).not.toHaveProperty('toolchains');
    const notVm = createHealth(deps({ factory: withApps(rusty) }));
    await notVm.probe();
    expect(notVm.vmToolchains()).toBeNull();
    expect(await notVm.report()).not.toHaveProperty('toolchains');
  });

  it('ok when the VM holds what the apps want; toolchain-missing names a sync otherwise', async () => {
    let manifest = 'node 24.23.0\nrust 1.91.1\n';
    const h = createHealth(deps({ factory: withApps(rusty), vmToolchains: async () => manifest }));
    expect(h.vmToolchains()?.check).toMatchObject({ status: 'unknown', rule: 'not-probed' });
    await h.probe();
    expect(h.vmToolchains()).toEqual({
      appliedCommit: COMMIT,
      apps: [{ name: 'getrusty', toolchains: rusty.getrusty.toolchains }],
      check: { status: 'ok', wanted: { node: 24, rust: '1.91.1' }, found: { node: '24.23.0', rust: '1.91.1' } },
    });
    expect(await h.report()).not.toHaveProperty('toolchains');
    manifest = 'node 24.23.0\n';
    await h.probe();
    expect(h.vmToolchains()?.check).toMatchObject({ status: 'fail', rule: 'toolchain-missing' });
  });

  it('an unreadable VM is unknown, never ok', async () => {
    const h = createHealth(
      deps({
        factory: withApps(rusty),
        vmToolchains: async () => {
          throw new Error('ssh failed');
        },
      }),
    );
    await h.probe();
    expect(h.vmToolchains()?.check).toMatchObject({ status: 'unknown', rule: 'vm-unavailable', found: null });
  });
});

describe('v0.6: the probe behind its own run proxy, the pin on the seat box (3.5)', () => {
  function seatHost(calls: string[], version = '2.1.7'): HarnessHost {
    return {
      name: 'seat-box',
      holdsLogin: true,
      async exec(runId, _stepId, plan) {
        calls.push(`exec:${runId}:${plan.argv.includes('--version') ? 'version' : 'other'}`);
        return { exitCode: 0, stdout: `${version} (Claude Code)\n`, stderr: '', timedOut: false };
      },
      async kill(runId) {
        calls.push(`kill:${runId}`);
      },
    };
  }

  it('starts a proxy that allows nothing, creates the microVM behind it, reads the pin on the seat box, ends all three', async () => {
    const proxy = new FakeProxy();
    const calls: string[] = [];
    try {
      const h = createHealth(deps({ proxy, harnessHosts: { 'seat-box': seatHost(calls) } }));
      await h.probe();
      const r = await h.report();
      expect(r.vm.status).toBe('ok');
      expect(r.harnessPin).toMatchObject({ status: 'ok', found: '2.1.7' });
      expect(proxy.starts).toHaveLength(1);
      expect(proxy.starts[0]?.plan.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
      expect(proxy.starts[0]?.plan.seat).toBeNull();
      expect(proxy.starts[0]?.secretNames).toEqual([]);
      // Runtime 1: the sandbox was created with the live proxy's sandbox listener.
      expect(sandbox.createLog[0]?.proxy).toEqual(proxy.starts[0]?.handle?.sandbox);
      expect(calls).toEqual(['exec:health:version', 'kill:health']);
      expect(await proxy.list()).toEqual([]);
      expect(await sandbox.list()).toEqual([]);
    } finally {
      await proxy.cleanup();
    }
  });

  it('review M1: the probe ends the harness, the sandbox, then the proxy; a failed destroy keeps the proxy', async () => {
    const proxy = new FakeProxy();
    const order: string[] = [];
    const destroy = sandbox.destroy.bind(sandbox);
    const stop = proxy.stop.bind(proxy);
    proxy.stop = async (p) => {
      order.push('proxy.stop');
      return stop(p);
    };
    try {
      const h = createHealth(deps({ proxy, harnessHosts: { 'seat-box': seatHost(order) } }));
      sandbox.destroy = async (x) => {
        order.push('sandbox.destroy');
        return destroy(x);
      };
      await h.probe();
      expect(order).toEqual(['exec:health:version', 'kill:health', 'sandbox.destroy', 'proxy.stop']);

      order.length = 0;
      sandbox.destroy = async () => {
        order.push('sandbox.destroy(failed)');
        throw new Error('E2B answered 500');
      };
      await h.probe();
      expect(order).toEqual(['exec:health:version', 'kill:health', 'sandbox.destroy(failed)']);
      expect(await proxy.list()).toHaveLength(1);
      expect(await sandbox.list()).toHaveLength(1);
    } finally {
      sandbox.destroy = destroy;
      for (const x of await sandbox.list()) await destroy(x);
      await proxy.cleanup();
    }
  });

  it('a refused or unguarded proxy fails the VM check with a code and creates no sandbox', async () => {
    const proxy = new FakeProxy();
    try {
      proxy.refuseNextStart([{ rule: 'bad-plan', message: 'x' }]);
      const h = createHealth(deps({ proxy, harnessHosts: { 'seat-box': seatHost([]) } }));
      await h.probe();
      expect((await h.report()).vm).toEqual({ status: 'fail', rule: 'proxy-refused' });
      expect(sandbox.createLog).toEqual([]);

      class EnvoyRunnerError extends Error {
        override readonly name = 'EnvoyRunnerError';
        readonly code = 'unguarded';
      }
      const unguarded = {
        ...proxy,
        adapter: 'envoy',
        start: () => Promise.reject(new EnvoyRunnerError('no firewall')),
      };
      const h2 = createHealth(deps({ proxy: unguarded as never }));
      await h2.probe();
      expect((await h2.report()).vm).toEqual({ status: 'fail', rule: 'proxy-unguarded' });
      expect((await h2.report()).harnessPin.rule).toBe('vm-unavailable');
    } finally {
      await proxy.cleanup();
    }
  });
});

describe('decision 93: slot VMs', () => {
  it('probes each slot VM in its own slot, never waiting; reports each with its toolchains', async () => {
    const d = deps();
    const taken: unknown[] = [];
    d.store.withSandboxSlot = async (fn, opts) => {
      taken.push(opts);
      return { acquired: true as const, value: await fn(opts.slot ?? 1) };
    };
    const created: unknown[] = [];
    const real = d.sandbox;
    d.sandbox = Object.assign(Object.create(real), {
      async create(runId: string, stepId: string, opts: { slot?: number }) {
        created.push(opts.slot ?? 1);
        if (opts.slot === 3) throw new Error('ssh: connect refused');
        return real.create(runId, stepId, {});
      },
    });
    const h = createHealth({
      ...d,
      slotVms: { count: 3, toolchains: async (k) => (k === 1 ? 'node 24.11.0\n' : 'node 24.11.0\nrust 1.91.0\n') },
    });
    expect(h.slots()).toEqual([
      { slot: 1, vm: 'unknown', rule: 'not-probed', toolchains: null },
      { slot: 2, vm: 'unknown', rule: 'not-probed', toolchains: null },
      { slot: 3, vm: 'unknown', rule: 'not-probed', toolchains: null },
    ]);
    await h.probe();
    expect(taken).toEqual([
      { wait: false, slots: 3, slot: 1 },
      { wait: false, slots: 3, slot: 2 },
      { wait: false, slots: 3, slot: 3 },
    ]);
    expect(created).toEqual([1, 2, 3]);
    expect(h.slots()).toEqual([
      { slot: 1, vm: 'ok', toolchains: ['node 24.11.0'] },
      { slot: 2, vm: 'ok', toolchains: ['node 24.11.0', 'rust 1.91.0'] },
      { slot: 3, vm: 'fail', rule: 'vm-unreachable', toolchains: null },
    ]);
    expect(await sandbox.list()).toEqual([]);
  });

  it('one slot (the default): no slot view, and the probe takes the one slot as before', async () => {
    const d = deps();
    const taken: unknown[] = [];
    d.store.withSandboxSlot = async (fn, opts) => {
      taken.push(opts);
      return { acquired: true as const, value: await fn(1) };
    };
    const h = createHealth(d);
    await h.probe();
    expect(taken).toEqual([{ wait: false }]);
    expect(h.slots()).toBeNull();
  });
});
