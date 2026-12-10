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
// v0.8 (3.1): `createHealthz`, the fixed fields of `GET /healthz` and `factory-admin health`.
import { stat } from 'node:fs/promises';
import {
  type AppToolchains,
  anyToolchains,
  type ExportHealth,
  type LocalModeView,
  LocalModeViewSchema,
  parseToolchainProbe,
  planVmToolchains,
  type Store,
  type ToolchainsCheck,
  type ToolchainsFound,
  toolchainsCheck,
  VM_DEFAULT_NODE_MAJOR,
  type VmToolchainsView,
} from '@asf/api';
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
import { z } from 'zod';
import type { FactoryHealth, Gates, HarnessHosts, HealthReporter, ServiceConfig, ServiceLogger } from './context.js';
import { ageHours } from './ops/rules.js';
import { listedGone } from './slot-view.js';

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
  /**
   * AU-7: the optional `vmToolchains` action's answer: the apps' declared toolchains and wanted
   * against found (the manifest as last probed). Null: not the PoC VM (the action is not served).
   */
  vmToolchains(): VmToolchainsView | null;
  /** Decision 93: each slot VM as last probed (null: one slot). */
  slots(): SlotHealth[] | null;
}

/** Decision 93: one slot VM as `factory status` shows it (codes and versions only). */
export interface SlotHealth {
  slot: number;
  vm: 'ok' | 'fail' | 'unknown';
  rule?: string;
  /** `node <x.y.z>` / `rust <x.y.z>` as last read; null when not read. */
  toolchains: string[] | null;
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
  /** Decision 80: local mode's view (what it sets aside); null or absent in cloud mode. */
  localMode?: LocalModeView | null;
  /**
   * AU-7: the PoC VM's toolchain manifest (the runner's read-only `toolchains` verb). Absent: not
   * the PoC VM, and status shows no toolchain line.
   */
  vmToolchains?: () => Promise<string>;
  /**
   * Decision 93: the slot VMs (`run.maxLiveSteps` above 1, local mode): how many, and slot k's
   * toolchain manifest. Slots 2..N are probed each in its own slot (never waiting): a `create` in
   * that slot's VM, then `destroy`. Absent: one slot, and status shows no slot lines.
   */
  slotVms?: { count: number; toolchains(slot: number): Promise<string> };
}

/** AU-7: each applied app's declared toolchains. */
function appToolchains(apps: Record<string, unknown>): { name: string; toolchains?: AppToolchains }[] {
  return Object.entries(apps).map(([name, a]) => {
    const t = (a as { toolchains?: AppToolchains } | null)?.toolchains;
    return t ? { name, toolchains: t } : { name };
  });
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
  // AU-7: the VM's toolchains as last read, and why not when they could not be.
  let tcFound: ToolchainsFound | null = null;
  let tcRule: string | undefined = 'not-probed';
  // Decision 93: slots 2..N as last probed.
  const slotChecks = new Map<number, Omit<SlotHealth, 'slot'>>();
  let slot1Toolchains: string[] | null = null;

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
      // Decision 93: not listed is gone only when the handle's slot VM answered the list.
      return listedGone(deps.sandbox, h, await deps.sandbox.list(h.runId));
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

  /** AU-7: reads the VM's manifest when some app declares toolchains (no sandbox slot: read only). */
  async function probeToolchains(): Promise<void> {
    const cfg = deps.factory.current();
    if (!deps.vmToolchains || !cfg || !anyToolchains(appToolchains(cfg.apps))) return;
    try {
      tcFound = parseToolchainProbe(await deps.vmToolchains());
      tcRule = undefined;
    } catch {
      tcFound = null;
      tcRule = 'vm-unavailable';
      deps.log.warn('health.toolchains_unreadable');
    }
  }

  /** AU-7: wanted against found; null (no line) when no app declares toolchains or not the PoC VM. */
  function toolchainsLine(cfg: ReturnType<HealthDeps['factory']['current']>): ToolchainsCheck | null {
    if (!deps.vmToolchains || !cfg) return null;
    const apps = appToolchains(cfg.apps);
    if (!anyToolchains(apps)) return null;
    const p = planVmToolchains(apps);
    if (!p.ok) {
      return {
        status: 'fail',
        rule: 'toolchain-conflict',
        wanted: { node: VM_DEFAULT_NODE_MAJOR, rust: null },
        found: tcFound,
      };
    }
    return toolchainsCheck(p.plan, tcFound, tcRule);
  }

  /** Decision 93: slot k's VM, inside slot k: reachable (a `create` and `destroy`), and its toolchains. */
  async function probeSlotVm(k: number): Promise<void> {
    const stepId = `probe-${deps.now().getTime()}-${++probeSeq}`;
    let h: SandboxHandle | null = null;
    let check: Omit<SlotHealth, 'slot'>;
    try {
      h = await deps.sandbox.create(PROBE_RUN, stepId, { slot: k });
      check = { vm: 'ok', toolchains: null };
    } catch (e) {
      check = {
        vm: 'fail',
        rule: e instanceof SandboxRefused ? rule(e.refusals[0]?.rule ?? 'sandbox-refused') : 'vm-unreachable',
        toolchains: null,
      };
      deps.log.warn('health.slot_vm_failed', { slot: k, rule: check.rule ?? null });
    } finally {
      if (h) await destroyedOrGone(h);
    }
    if (check.vm === 'ok' && deps.slotVms) {
      try {
        const t = parseToolchainProbe(await deps.slotVms.toolchains(k));
        check.toolchains = [...(t.node ? [`node ${t.node}`] : []), ...(t.rust ? [`rust ${t.rust}`] : [])];
      } catch {
        deps.log.warn('health.toolchains_unreadable', { slot: k });
      }
    }
    slotChecks.set(k, check);
  }

  async function doProbe(): Promise<void> {
    const count = deps.slotVms?.count ?? 1;
    const slot = await deps.store.withSandboxSlot(
      probeVm,
      count === 1 ? { wait: false } : { wait: false, slots: count, slot: 1 },
    );
    if (!slot.acquired) deps.log.info('health.vm_skipped', { rule: 'slot-busy' });
    if (count > 1 && deps.slotVms) {
      try {
        const t = parseToolchainProbe(await deps.slotVms.toolchains(1));
        slot1Toolchains = [...(t.node ? [`node ${t.node}`] : []), ...(t.rust ? [`rust ${t.rust}`] : [])];
      } catch {
        slot1Toolchains = null;
      }
    }
    for (let k = 2; k <= count; k += 1) {
      const s = await deps.store.withSandboxSlot(() => probeSlotVm(k), { wait: false, slots: count, slot: k });
      if (!s.acquired) deps.log.info('health.vm_skipped', { rule: 'slot-busy', slot: k });
    }
    await probeCi();
    await probeToolchains();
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
        // Decision 80: local mode, first in every door (absent in cloud mode).
        ...(deps.localMode ? { localMode: deps.localMode } : {}),
      };
    },

    slots() {
      const count = deps.slotVms?.count ?? 1;
      if (count < 2) return null;
      const one: SlotHealth = {
        slot: 1,
        vm: vm.status === 'ok' ? 'ok' : vm.status === 'fail' ? 'fail' : 'unknown',
        ...(vm.rule ? { rule: vm.rule } : {}),
        toolchains: slot1Toolchains,
      };
      const rest: SlotHealth[] = [];
      for (let k = 2; k <= count; k += 1) {
        rest.push({ slot: k, ...(slotChecks.get(k) ?? { vm: 'unknown', rule: 'not-probed', toolchains: null }) });
      }
      return [one, ...rest];
    },

    vmToolchains() {
      if (!deps.vmToolchains) return null;
      const cfg = deps.factory.current();
      const apps = cfg
        ? appToolchains(cfg.apps)
            .flatMap((a) => (a.toolchains ? [{ name: a.name, toolchains: structuredClone(a.toolchains) }] : []))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [];
      return { appliedCommit: cfg?.commit ?? null, apps, check: toolchainsLine(cfg) };
    },
  };
}

// ---- v0.8: `GET /healthz` (plan-v0.8 3.1; V8-11) ----
//
// Fixed fields, codes, ages and numbers only: the release and image digest the service runs, the
// isolation probe, the export backlog, the last dump and restore-check ages, the host-update and
// image ages, and the last offered release. Nothing names a person, a path, a host or a key, so
// the same view serves `factory-admin health` on the host and the route (V8-14 wires the route).

export const HEALTHZ_PATH = '/healthz';
/** The host's unattended-upgrades stamps, mounted read-only into the service (compose.yaml). */
export const HOST_APT_STAMPS = ['/run/asf/host-apt/upgrade-stamp', '/run/asf/host-apt/update-success-stamp'] as const;

/** A release name as `/healthz` shows it. */
export const RELEASE_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
/** Decision 63: an offered release is a release name or the image digest the update bot offers. */
export const OFFERED_RE = /^(?:[A-Za-z0-9][A-Za-z0-9._+-]{0,63}|sha256:[0-9a-f]{64})$/;
const hours = z.number().int().nonnegative().nullable();

export const HealthzSchema = z
  .object({
    version: z.string().regex(RELEASE_RE).nullable(),
    imageDigest: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .nullable(),
    isolation: z
      .object({ status: z.enum(['ok', 'fail', 'unknown']), rule: z.string().regex(RULE_RE).optional() })
      .strict(),
    export: z
      .object({
        on: z.boolean(),
        backlog: z.number().int().nonnegative(),
        oldestAgeSeconds: z.number().int().nonnegative().nullable(),
      })
      .strict()
      .nullable(),
    lastDumpAgeHours: hours,
    restoreCheckAgeHours: hours,
    hostUpdateAgeHours: hours,
    imageAgeHours: hours,
    lastOfferedRelease: z
      .object({ release: z.string().regex(OFFERED_RE), offeredAgeDays: z.number().int().nonnegative().nullable() })
      .strict()
      .nullable(),
    /** Decision 80: present only in local mode (`deploy.mode: local`): the seat route and what is off. */
    localMode: LocalModeViewSchema.optional(),
  })
  .strict();
export type Healthz = z.infer<typeof HealthzSchema>;

export interface HealthzDeps {
  /** The service's reporter; `factory-admin health` passes its own (no probe: `not-probed`). */
  health: { report(): Promise<Pick<FactoryHealth, 'vm' | 'export' | 'localMode'>> };
  store: Pick<Store, 'getFactoryState'>;
  now: () => Date;
  /** `ASF_RELEASE`, `ASF_BUILT_AT` (the Dockerfile), `ASF_SERVICE_IMAGE` (compose.yaml). Default `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** When the host last ran its updates; default: the newest of `HOST_APT_STAMPS`' times. */
  hostUpdatedAt?: () => Promise<Date | null>;
}

/** The release the image runs (`ASF_RELEASE`), or null when the image carries none. */
export function runningRelease(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const v = env.ASF_RELEASE;
  return v !== undefined && RELEASE_RE.test(v) ? v : null;
}

/** The running image's digest (`ASF_SERVICE_IMAGE`, `<image>@sha256:<64 hex>`), or null. */
export function runningDigest(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  return /@(sha256:[0-9a-f]{64})$/.exec(env.ASF_SERVICE_IMAGE ?? '')?.[1] ?? null;
}

async function aptStampTime(): Promise<Date | null> {
  let best: Date | null = null;
  for (const p of HOST_APT_STAMPS) {
    const st = await stat(p).catch(() => null);
    if (st && (best === null || st.mtime > best)) best = st.mtime;
  }
  return best;
}

export function createHealthz(d: HealthzDeps): { read(): Promise<Healthz> } {
  const env = d.env ?? process.env;
  const hostUpdatedAt = d.hostUpdatedAt ?? aptStampTime;
  return {
    async read() {
      const now = d.now();
      const [report, state, hostAt] = await Promise.all([
        d.health.report(),
        d.store.getFactoryState().catch(() => null),
        hostUpdatedAt().catch(() => null),
      ]);
      const digest = runningDigest(env);
      const built = env.ASF_BUILT_AT ? new Date(env.ASF_BUILT_AT) : null;
      const offered = state?.lastOfferedRelease ?? null;
      const offeredAt = state?.offeredAt ?? null;
      return HealthzSchema.parse({
        version: runningRelease(env),
        imageDigest: digest,
        isolation: { status: report.vm.status, ...(report.vm.rule ? { rule: rule(report.vm.rule) } : {}) },
        export: report.export ?? null,
        lastDumpAgeHours: ageHours(state?.lastDumpAt ?? null, now),
        restoreCheckAgeHours: ageHours(state?.restoreCheckedAt ?? null, now),
        hostUpdateAgeHours: ageHours(hostAt, now),
        imageAgeHours: ageHours(built && !Number.isNaN(built.getTime()) ? built : null, now),
        lastOfferedRelease:
          offered !== null && OFFERED_RE.test(offered)
            ? {
                release: offered,
                offeredAgeDays:
                  offeredAt === null
                    ? null
                    : Math.max(0, Math.floor((now.getTime() - offeredAt.getTime()) / 86_400_000)),
              }
            : null,
        ...(report.localMode ? { localMode: report.localMode } : {}),
      });
    },
  };
}
