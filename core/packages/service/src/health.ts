// Factory health (plan §1 `factory status`, §14 WP-10): Postgres, the harness pin, the VM probe,
// the applied `.factory/` commit, the CI credential check per app and the extra-usage date.
//
// The VM probe is the sandbox's own fail-closed `create` (no leftover run-user process, the host
// unreachable from the VM, no host mount) followed by `destroy`; the pin check reads `--version`
// of the pinned binary in that same sandbox. v0.6 (3.5): with a run proxy wired, the probe starts
// one first with a plan that allows nothing (runtime 1: no sandbox without its proxy; a host
// without Envoy's firewall fails here, `proxy-unguarded`), creates the microVM behind it, reads
// the pin on the seat box (`HarnessHost`, where the harness runs) and ends all three in the
// kill switch's order. Both need the sandbox slot, so a probe never runs
// beside a step: when the slot is busy the last result stands. Probes are cached because
// `status` is polled (the Slack door every 15 s); Postgres and the config are read live.
// v0.4 §1: the export line (on or off, backlog rows, oldest unsent age), read live from the cursor.
import type { ExportHealth, Store } from '@asf/api';
import {
  type EgressPlan,
  type Harness,
  type HarnessHost,
  type ProxyHandle,
  ProxyRefused,
  type Proxy as ProxySeam,
  type Sandbox,
  type SandboxHandle,
  SandboxRefused,
  sandboxHarnessHost,
} from '@asf/seams';
import type { FactoryHealth, Gates, HarnessHosts, HealthReporter, ServiceConfig, ServiceLogger } from './context.js';

export type { FactoryHealth, HealthReporter };

type Check = FactoryHealth['postgres'];
type PinCheck = FactoryHealth['harnessPin'];
type CiCheckView = FactoryHealth['ciCheck'][number];

/** The context's `HealthReporter` (what `status` reads) plus the probe the core loop runs. */
export interface HealthProbe extends HealthReporter {
  /**
   * Runs the VM probe, the pin check and the CI check now. Skips the VM part when the sandbox
   * slot is busy (a step is running), keeping the last result.
   */
  probe(): Promise<void>;
}

export interface HealthDeps {
  config: Pick<ServiceConfig, 'extraUsageOffConfirmedAt' | 'telemetry'>;
  store: Pick<Store, 'ping' | 'getFactoryState' | 'withSandboxSlot' | 'exportBacklog'>;
  sandbox: Sandbox;
  harness: Pick<Harness, 'version'>;
  /**
   * v0.6: the run proxy (`not-wired`: the v0.5 path, the PoC VM probed with no proxy) and the
   * harness hosts (the pin is read on the seat box when one is wired). Absent: the v0.5 path.
   */
  proxy?: ProxySeam;
  harnessHosts?: HarnessHosts;
  gates: () => Pick<Gates, 'ciCheck'>;
  /** The applied config (pin and apps), and whether the head's last refresh was refused. */
  factory: {
    current(): { commit: string; runner: { harness: { version: string } }; apps: Record<string, unknown> } | null;
    lastProblems(): readonly unknown[];
  };
  log: ServiceLogger;
  now: () => Date;
}

const RULE_RE = /^[a-z0-9-]{1,64}$/;
/** A rule code safe for `CheckView.rule` (codes only, never text). */
function rule(code: string): string {
  const c = code
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .slice(0, 64);
  return RULE_RE.test(c) ? c : 'unknown';
}

const PROBE_RUN = 'health';
let probeSeq = 0;

/** The probe's run proxy plan: no mirror, tunnel, seat listener or inject rule (nothing goes out). */
const PROBE_PLAN: EgressPlan = Object.freeze({
  runId: PROBE_RUN,
  sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
  seat: null,
});

/** A failed proxy start as a rule code (the error's text is never shown). */
function proxyRule(e: unknown): string {
  if (e instanceof ProxyRefused) return 'proxy-refused';
  const code = e instanceof Error && 'code' in e ? (e as { code: unknown }).code : null;
  // `EnvoyRunnerError` (`@asf/proxy`): `unguarded` is the host firewall missing (request V6-5).
  if (e instanceof Error && e.name === 'EnvoyRunnerError' && typeof code === 'string') return rule(`proxy-${code}`);
  return 'proxy-unavailable';
}

export function createHealth(deps: HealthDeps): HealthProbe {
  let vm: Check = { status: 'unknown', rule: 'not-probed' };
  let found: string | null = null;
  let pinRule: string | undefined = 'not-probed';
  let ci: CiCheckView[] = [];
  let probing: Promise<void> | null = null;

  async function probeVm(): Promise<void> {
    const stepId = `probe-${deps.now().getTime()}-${++probeSeq}`;
    const proxySeam = deps.proxy && deps.proxy.adapter !== 'not-wired' ? deps.proxy : null;
    const seatHost: HarnessHost | undefined = deps.harnessHosts?.['seat-box'];
    let proxy: ProxyHandle | null = null;
    let h: SandboxHandle | null = null;
    let hostUsed: HarnessHost | null = null;
    try {
      if (proxySeam) {
        try {
          proxy = await proxySeam.start(PROBE_PLAN, {});
        } catch (e) {
          found = null;
          pinRule = 'vm-unavailable';
          vm = { status: 'fail', rule: proxyRule(e) };
          deps.log.warn('health.vm_failed', { rule: vm.rule ?? null });
          return;
        }
      }
      h = await deps.sandbox.create(PROBE_RUN, stepId, proxy ? { proxy: proxy.sandbox } : {});
      vm = { status: 'ok' };
      try {
        // v0.6: the pin on the seat box when one is wired; the v0.5 path (the PoC VM) otherwise.
        hostUsed = seatHost ?? sandboxHarnessHost(deps.sandbox, h, { holdsLogin: true });
        found = await deps.harness.version(hostUsed, h.runId, h.stepId);
        pinRule = undefined;
      } catch {
        found = null;
        pinRule = 'version-unreadable';
      }
    } catch (e) {
      found = null;
      pinRule = 'vm-unavailable';
      vm =
        e instanceof SandboxRefused
          ? { status: 'fail', rule: rule(e.refusals[0]?.rule ?? 'sandbox-refused') }
          : { status: 'fail', rule: 'vm-unreachable' };
      deps.log.warn('health.vm_failed', { rule: vm.rule ?? null });
    } finally {
      // A step's normal end (3.5): the harness, the sandbox, then the proxy, and the proxy only
      // once the sandbox is confirmed gone (review M1); otherwise the reaper ends both in order.
      if (seatHost && hostUsed === seatHost && h) {
        await seatHost.kill(h.runId, h.stepId).catch(() => deps.log.warn('health.harness_kill_failed'));
      }
      const gone = h ? await destroyedOrGone(h) : true;
      if (proxy && proxySeam) {
        if (gone) await proxySeam.stop(proxy).catch(() => deps.log.warn('health.proxy_stop_failed'));
        else deps.log.warn('health.proxy_kept');
      }
    }
  }

  async function destroyedOrGone(h: SandboxHandle): Promise<boolean> {
    try {
      await deps.sandbox.destroy(h);
      return true;
    } catch {
      deps.log.warn('health.vm_destroy_failed');
    }
    try {
      return !(await deps.sandbox.list(h.runId)).some((x) => x.id === h.id);
    } catch {
      return false;
    }
  }

  async function probeCi(): Promise<void> {
    const cfg = deps.factory.current();
    if (!cfg) {
      ci = [];
      return;
    }
    const out: CiCheckView[] = [];
    for (const app of Object.keys(cfg.apps).sort()) {
      try {
        const r = await deps.gates().ciCheck(app);
        out.push({
          app,
          status: r.passed ? 'ok' : 'fail',
          ...(r.passed ? {} : { rule: rule(r.failures[0]?.rule ?? 'ci-check') }),
          failures: r.failures.map((f) => ({ file: f.file, line: f.line, rule: f.rule, fix: f.fix })),
        });
      } catch {
        out.push({ app, status: 'unknown', rule: 'ci-check-unavailable', failures: [] });
      }
    }
    ci = out;
  }

  async function doProbe(): Promise<void> {
    const slot = await deps.store.withSandboxSlot(probeVm, { wait: false });
    if (!slot.acquired) deps.log.info('health.vm_skipped', { rule: 'slot-busy' });
    await probeCi();
  }

  /**
   * On or off, and the rows after the cursor with the oldest one's age. Counts only: never the
   * endpoint, a header or a key (invariant 33). With export off the cursor follows the log, so
   * the backlog is what the next tick will skip.
   */
  async function exportLine(): Promise<ExportHealth | null> {
    try {
      const b = await deps.store.exportBacklog();
      const age =
        b.oldestAt === null ? null : Math.max(0, Math.floor((deps.now().getTime() - b.oldestAt.getTime()) / 1000));
      return { on: deps.config.telemetry?.enabled === true, backlog: b.rows, oldestAgeSeconds: age };
    } catch {
      deps.log.warn('health.export_unreadable');
      return null;
    }
  }

  async function postgres(): Promise<Check> {
    try {
      await deps.store.ping();
      return { status: 'ok' };
    } catch {
      return { status: 'fail', rule: 'postgres-unavailable' };
    }
  }

  return {
    probe() {
      if (!probing) {
        probing = doProbe().finally(() => {
          probing = null;
        });
      }
      return probing;
    },

    async report() {
      const pg = await postgres();
      const state = pg.status === 'ok' ? await deps.store.getFactoryState().catch(() => null) : null;
      const cfg = deps.factory.current();
      const pinned = cfg?.runner.harness.version ?? null;

      let harnessPin: PinCheck;
      if (pinned === null) harnessPin = { status: 'unknown', rule: 'no-config', pinned, found };
      else if (found === null) harnessPin = { status: 'unknown', rule: pinRule ?? 'not-probed', pinned, found };
      else if (found !== pinned) harnessPin = { status: 'fail', rule: 'harness-version', pinned, found };
      else harnessPin = { status: 'ok', pinned, found };

      const appliedCommit = cfg?.commit ?? state?.appliedCommit ?? null;
      const lastFailedCommit = state?.lastFailedCommit ?? null;
      const config: FactoryHealth['config'] =
        cfg === null
          ? {
              status: 'fail',
              rule: lastFailedCommit ? 'config-invalid' : 'not-applied',
              appliedCommit,
              lastFailedCommit,
            }
          : deps.factory.lastProblems().length > 0
            ? // Running on the last valid version; the head was refused.
              { status: 'fail', rule: 'config-invalid', appliedCommit, lastFailedCommit }
            : { status: 'ok', appliedCommit, lastFailedCommit };

      const exp = pg.status === 'ok' ? await exportLine() : null;
      return {
        postgres: pg,
        vm,
        harnessPin,
        config,
        ciCheck: ci,
        extraUsageOffConfirmedAt: deps.config.extraUsageOffConfirmedAt,
        // Absent when the backlog cannot be read: the doors show "unknown", never a guess.
        ...(exp ? { export: exp } : {}),
      };
    },
  };
}
