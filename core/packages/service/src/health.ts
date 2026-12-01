// Factory health (plan §1 `factory status`, §14 WP-10): Postgres, the harness pin, the VM probe,
// the applied `.factory/` commit, the CI credential check per app and the extra-usage date.
//
// The VM probe is the sandbox's own fail-closed `create` (no leftover run-user process, the host
// unreachable from the VM, no host mount) followed by `destroy`; the pin check reads `--version`
// of the pinned binary in that same sandbox. Both need the sandbox slot, so a probe never runs
// beside a step: when the slot is busy the last result stands. Probes are cached because
// `status` is polled (the Slack door every 15 s); Postgres and the config are read live.
// v0.4 §1: the export line (on or off, backlog rows, oldest unsent age), read live from the cursor.
import type { ExportHealth, Store } from '@asf/api';
import { type Harness, type Sandbox, type SandboxHandle, SandboxRefused, sandboxHarnessHost } from '@asf/seams';
import type { FactoryHealth, Gates, HealthReporter, ServiceConfig, ServiceLogger } from './context.js';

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

export function createHealth(deps: HealthDeps): HealthProbe {
  let vm: Check = { status: 'unknown', rule: 'not-probed' };
  let found: string | null = null;
  let pinRule: string | undefined = 'not-probed';
  let ci: CiCheckView[] = [];
  let probing: Promise<void> | null = null;

  async function probeVm(): Promise<void> {
    const stepId = `probe-${deps.now().getTime()}-${++probeSeq}`;
    let h: SandboxHandle | null = null;
    try {
      h = await deps.sandbox.create(PROBE_RUN, stepId, {});
      vm = { status: 'ok' };
      try {
        // v0.5 path (until V6-11): the harness runs in the sandbox (the PoC VM).
        found = await deps.harness.version(
          sandboxHarnessHost(deps.sandbox, h, { holdsLogin: true }),
          h.runId,
          h.stepId,
        );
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
      if (h) await deps.sandbox.destroy(h).catch(() => deps.log.warn('health.vm_destroy_failed'));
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
