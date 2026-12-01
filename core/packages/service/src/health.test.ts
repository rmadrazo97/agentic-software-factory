// Health (WP-10 acceptance): reports Postgres, the harness pin and the VM probe; plus config and
// the CI check. FakeSandbox and FakeHarness stand in for the VM; the store is stubbed.
import type { FactoryState, Store } from '@asf/api';
import { SANDBOX_CREATE_RULES } from '@asf/seams';
import { FakeHarness, FakeSandbox } from '@asf/seams/fakes';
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
    async withSandboxSlot<T>(fn: () => Promise<T>) {
      if (s.slotBusy) return { acquired: false as const };
      return { acquired: true as const, value: await fn() };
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
