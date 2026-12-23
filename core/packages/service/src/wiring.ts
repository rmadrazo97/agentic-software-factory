// The one wiring file (plan §3): maps the service config to the real adapters, and assembles the
// service modules. It is the only file that imports an adapter package (dependency-cruiser rule
// `only-wiring-imports-adapters`); everything else sees the seams.
import { rename as renameFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { type OsvFetch, osvScanner, osvSource } from '@asf/advisory-osv';
import {
  type AskStore,
  chatHistoryOn,
  type DeployConfig,
  type DeployCredential,
  type DeployProxyConfig,
  deployModeOf,
  type EffectiveModels,
  type FactoryFormat,
  type ModelRouteName,
  type Repo,
  routeOf,
  SEAT_PASS_THROUGH_HOSTS,
  type StepInputSource,
  type Store,
} from '@asf/api';
import { dumpStoreFromDeploy } from '@asf/dump-s3';
import { createGitHubForge, GitHubAllowance } from '@asf/forge-github';
import { ClaudeHarness } from '@asf/harness-claude';
import { EnvoyRunner, type GuardResult, probeHostFirewall } from '@asf/proxy';
import { anthropicRoute, openRouterRoute } from '@asf/route-key';
import { createE2bSandbox, MicroVmWatch, STEP_ROOT } from '@asf/sandbox-e2b';
import {
  OpenLocalProxy,
  PocVmSandbox,
  type RunnerChannel,
  SlotSandbox,
  sshChannel,
  vmSandboxHost,
} from '@asf/sandbox-poc';
import {
  type AdvisorySource,
  type Clock,
  type DumpStore,
  type Environment,
  type KeyRoute,
  type ModelRoute,
  type ModelRoutes,
  noopTelemetry,
  type Proxy as ProxySeam,
  type Refusal,
  type Sandbox,
  type SeatListener,
  type SeatRoute,
  systemClock,
  type Telemetry,
  type Tracker,
} from '@asf/seams';
import { createSeatBox, type SeatBox, type SeatRunnerChannel, sshSeatChannel } from '@asf/seat-box';
import { spec as specApi } from '@asf/spec';
import type { PgStore } from '@asf/store';
import { OtlpTelemetry, otlpConfigFromEnv } from '@asf/telemetry-otlp';
import { createGitHubTracker } from '@asf/tracker-github';
import { linkedAccount } from './account.js';
import { createAppliedConfig } from './apply.js';
import { type BudgetOptions, createBudget, type LedgerBudget, meterModeOf } from './budget/index.js';
import { readPrivateFile } from './config.js';
import {
  type AppliedConfig,
  type Budget,
  BudgetNotWired,
  type ControlPublisher,
  type DefencePorts,
  type Digests,
  type EgressModule,
  type Exporter,
  type Gates,
  type Handover,
  type Module,
  notWiredSandboxParts,
  type Parked,
  type Programs,
  type Publisher,
  type Raises,
  type Reaper,
  type Recovery,
  type Retention,
  type Reviewer,
  type RunControl,
  type ServiceAdapters,
  type ServiceConfig,
  type ServiceContext,
  type SessionLane,
  type StepExecutor,
} from './context.js';
import { readCredentialFile } from './credentials/index.js';
import * as egressFolder from './egress/index.js';
import * as gatesFolder from './gates/index.js';
import * as intakeFolder from './intake/index.js';
import { privateTracker, withFollowUpStarts } from './items/index.js';
import { isLocalMode, localEgress, localModeRefusal, localModeStartProblems } from './local-mode.js';
import type { ServiceParts, ServicePartsFactory } from './loop.js';
import { contextReviewScopeOf, denyForAllRepos } from './mounts.js';
import * as observeFolder from './observe/index.js';
import * as onboardFolder from './onboard/index.js';
import * as programFolder from './program/index.js';
import * as publishFolder from './publish/index.js';
import * as raiseFolder from './raise/index.js';
import * as reaperFolder from './reaper/index.js';
import * as recoveryFolder from './recovery/index.js';
import * as replayFolder from './replay/index.js';
import * as reviewFolder from './review/index.js';
import * as runFolder from './run/index.js';
import * as sessionFolder from './session/index.js';
import { schedulesOn } from './triggers/clock.js';
import { hooksOn } from './triggers/hooks.js';
import { registryMeta } from './watch/registry.js';
import { sandboxScannerExec } from './watch/scanner-exec.js';
import { type DepWatchAppReport, runDepWatch } from './watch/watch.js';

/**
 * Route `seat` (plan §3: "one constant in wiring"): the owner's own plan inside decision 47's
 * scope. It adds nothing to the step environment and counts no spend. v0.6 §3.4: it names its
 * pass-through hosts (the seat listener's, `SEAT_PASS_THROUGH_HOSTS`) and runs the harness in the
 * seat box (candidate A).
 */
export const SEAT_ROUTE: SeatRoute = Object.freeze({
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {}, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS], harnessHost: 'seat-box' as const }),
});

/**
 * Draft decision 85: route `seat` in local mode (`deploy.mode: local`, decision 80). The same route,
 * with the harness on the `sandbox` host: the Lima VM step folder, Claude's built-in tools
 * (`STEP_TOOLS`), the task over MCP (`get_step_input`) through the runner's ssh forward. Local mode
 * already shares one VM between the login and the agent (`LOCAL_MODE_PROTECTIONS_OFF`), so the
 * seat-box split adds no protection there; cloud installs keep `SEAT_ROUTE`.
 */
export const LOCAL_SEAT_ROUTE: SeatRoute = Object.freeze({
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {}, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS], harnessHost: 'sandbox' as const }),
});

// ---- v0.7: the key routes and the budget (plan-v0.7 3.1 to 3.6) ----

/**
 * What `anthropicRoute` needs as a default model. Never used: `KeyRoute.prepare` always gets the
 * run's concrete model from the model map's tier (`run.modelId`), and the rule pins that one.
 */
const NO_DEFAULT_MODEL = 'claude-from-the-model-map';

export interface KeyRouteWiringOptions {
  /**
   * Tests only: the origin of a fake Messages API (its host is what the rule binds). Default the
   * provider's own (`https://api.anthropic.com`). No config field sets it.
   */
  anthropicBaseUrl?: string;
  /** For route `openrouter`'s console-check age (default now). */
  now?: Date;
}

/**
 * Route `anthropic-api` for this deployment (3.1): the key's SDS name from `deploy.modelKey`, the
 * meter mode from `deploy.meter.usage.anthropic` (count mode until spike T-1). Holds no key.
 */
export function anthropicApiRoute(deploy: DeployConfig, o: KeyRouteWiringOptions = {}): KeyRoute {
  if (!deploy.modelKey) throw new DeployWiringError('route anthropic-api needs deploy.modelKey');
  try {
    return anthropicRoute({
      secretRef: deploy.modelKey.secretRef,
      mode: meterModeOf(deploy, 'anthropic'),
      defaultModel: NO_DEFAULT_MODEL,
      ...(o.anthropicBaseUrl ? { baseUrl: o.anthropicBaseUrl } : {}),
    });
  } catch (e) {
    // The route's messages name the field, never a value.
    throw new DeployWiringError(`route anthropic-api: ${e instanceof Error ? e.message : 'not configured'}`);
  }
}

/** The routes a deployment wires (the route map), and why a route it names is off. */
export interface ModelRouteWiring {
  routes: ModelRoutes;
  /** Route `openrouter` configured but off (spikes OR-1 and T-1, the console checks): its reasons. */
  off: Refusal[];
}

/**
 * The route map (3.1, 3.6, inv-64). A deployment with `deploy.modelKey` is on a key route: it wires
 * `anthropic-api`, and `openrouter` when `deploy.openrouter` loads on, and **no `seat` route** (before
 * V7-11 a key-route deployment builds no seat listener or host). Without `modelKey`: `seat` only, as
 * v0.6. A run uses the route its row names (fixed at its start); a route missing here fails the
 * step closed (`route-not-wired`), so a `seat` run never crosses the switch.
 */
export function modelRoutesFor(deploy: DeployConfig | undefined, o: KeyRouteWiringOptions = {}): ModelRouteWiring {
  // Draft decision 85: local mode's seat route runs the harness on the VM's `sandbox` host. (Local
  // mode never starts with `deploy.modelKey`: `localModeStartProblems`.)
  if (!deploy?.modelKey)
    return { routes: { seat: deployModeOf(deploy) === 'local' ? LOCAL_SEAT_ROUTE : SEAT_ROUTE }, off: [] };
  const routes: { -readonly [K in keyof ModelRoutes]: ModelRoutes[K] } = {
    'anthropic-api': anthropicApiRoute(deploy, o),
  };
  const off: Refusal[] = [];
  if (deploy.openrouter !== undefined) {
    const r = openRouterRoute(deploy.openrouter, o.now ?? new Date());
    if (!r.on) off.push(...r.refusals);
    else {
      // Review fix W1: one key per file. The route is wired only with its own key file, under the
      // secret name its config names, apart from `anthropic-api`'s.
      const own = deploy.openrouterKey;
      if (!own) off.push({ rule: 'openrouter-key-missing', message: OPENROUTER_KEY_LINE });
      else if (own.secretRef !== r.route.config.secretRef || own.secretRef === deploy.modelKey.secretRef)
        off.push({ rule: 'openrouter-key-mismatch', message: OPENROUTER_KEY_LINE });
      else routes.openrouter = r.route;
    }
  }
  return { routes, off };
}

const OPENROUTER_KEY_LINE =
  'route openrouter needs its own key: deploy.openrouterKey, with the secretRef deploy.openrouter names (not deploy.modelKey’s)';

/**
 * The model map against the route map (3.1): the route its provider and plan select, and whether
 * this deployment wires it. Null when it does; else one refusal (fixed text, rule first).
 */
export function modelRouteProblem(
  models: Pick<EffectiveModels, 'provider' | 'plan'>,
  routes: ModelRoutes,
): Refusal | null {
  const name: ModelRouteName | null = routeOf(models.provider, models.plan);
  if (name === null) return { rule: 'route-unknown', message: 'models.provider and models.plan name no model route.' };
  const route: ModelRoute | undefined = routes[name];
  if (!route) {
    return {
      rule: 'route-not-wired',
      message: `the model map selects route ${name}; this deployment does not wire it (deploy.modelKey, deploy.openrouter)`,
    };
  }
  return null;
}

/** Marks a budget `defaultServiceParts` binds to the finished context. */
const BUDGET_BINDER: unique symbol = Symbol('asf.budget.bind');
/** Review fix W2: start-up's key-route problems, kept as "Needs you" lines by a budget `budgetFor` made. */
const BUDGET_STARTUP: unique symbol = Symbol('asf.budget.startup');

type BindableBudget = LedgerBudget & {
  readonly [BUDGET_BINDER]: (ctx: () => ServiceContext) => void;
  readonly [BUDGET_STARTUP]: (lines: string[]) => void;
};

export interface BudgetWiring {
  budget: LedgerBudget;
  /** Gives the budget its context (the store, the applied config, the log, the clock). */
  bind(ctx: () => ServiceContext): void;
}

/**
 * V7-5's budget for `ServiceAdapters.budget`, over a context it is given once the service exists
 * (`defaultServiceParts` binds it; before that every call fails closed: `BudgetNotWired`). A notice
 * sent once (3.3) is logged by kind; the doors read it from `config` (`ConfigView.budget`).
 */
export function budgetFor(o: BudgetOptions = {}): BudgetWiring {
  let ctx: (() => ServiceContext) | null = null;
  const budget = createBudget(
    () => {
      if (!ctx) throw new BudgetNotWired();
      return ctx();
    },
    {
      ...o,
      onNotice: async (n) => {
        ctx?.().log.info('budget.notice_sent', { kind: n.kind, period: n.period, counted: n.counted });
        await o.onNotice?.(n);
      },
    },
  );
  const bind = (c: () => ServiceContext) => {
    ctx = c;
  };
  Object.defineProperty(budget, BUDGET_BINDER, { value: bind });
  // Review fixes W2, C10: "Needs you" holds the provider check's lines, start-up's key-route
  // problems and route openrouter's own console-check lines, aged at each call (not at boot).
  let startup: string[] = [];
  Object.defineProperty(budget, BUDGET_STARTUP, {
    value: (lines: string[]) => {
      startup = [...lines];
    },
  });
  const own = budget.needsYou.bind(budget);
  budget.needsYou = (at?: Date) => {
    const lines = [...own(at), ...startup];
    const deploy = ctx?.().config.deploy;
    if (deploy?.modelKey && deploy.openrouter !== undefined) {
      const r = openRouterRoute(deploy.openrouter, at ?? new Date());
      if (r.on) lines.push(...r.needsYou.map((n) => n.message));
    }
    return lines;
  };
  return { budget, bind };
}

/** Decision 80: the egress module as local mode needs it (cloud mode: unchanged). */
function withLocalEgress(c: Pick<ServiceContext, 'config'>, real: EgressModule): EgressModule {
  return isLocalMode(c.config) ? localEgress(real) : real;
}

/** Binds a budget made by `budgetFor` to the context; false for any other budget (left as it is). */
export function bindBudget(budget: Budget | undefined, ctx: () => ServiceContext): boolean {
  const bind = budget ? (budget as Partial<BindableBudget>)[BUDGET_BINDER] : undefined;
  if (typeof bind !== 'function') return false;
  bind(ctx);
  return true;
}

/**
 * Review fix W2: what would refuse every key-route step of this deployment, found at start-up
 * instead of at each step: a route the deployment names but could not wire (`off`), each wired
 * route's key file (present, this user's 0600 regular file, its form), the runner pin's harness
 * digest, and a proxy adapter that cannot carry a model rule (`EnvoyRunner` until spikes T-1 and
 * ID-1). Rules and fixed text only, never a value. Empty on a `seat` deployment.
 */
export async function keyRouteStartProblems(
  ctx: Pick<ServiceContext, 'routes' | 'factory' | 'config' | 'proxy'>,
  readKey: (file: string) => Promise<string> = runFolder.readModelKey,
): Promise<Refusal[]> {
  const deploy = ctx.config.deploy;
  if (!deploy?.modelKey) return [];
  const out: Refusal[] = [...modelRoutesFor(deploy).off];
  for (const name of ['anthropic-api', 'openrouter'] as const) {
    const route = ctx.routes[name];
    if (!route) continue;
    try {
      await runFolder.checkedModelKey(deploy, route, null, readKey);
    } catch (e) {
      const rule = e instanceof runFolder.LeaseRefused ? e.rule : 'key-unreadable';
      out.push({ rule, message: `route ${name}: its key file is refused (${rule}); every step on it is refused` });
    }
  }
  const pin = ctx.factory.current()?.runner.harness.version;
  if (pin && !deploy.harness?.digests?.[pin])
    out.push({
      rule: 'digest-missing',
      message: `deploy.harness.digests has no digest for harness ${pin}; every key-route step is refused`,
    });
  if (ctx.proxy.carriesModelRule !== true)
    out.push({
      rule: 'proxy-no-model-rule',
      message: `the ${ctx.proxy.adapter} proxy cannot carry a model rule yet (spikes T-1, ID-1); every key-route step is refused`,
    });
  return out;
}

/**
 * Service start (plan 3.4, V7-5): loads the month before any step can ask, then logs what would
 * stop a key-route start (the route map, `preflight`, review fix W2's key-route problems) by rule,
 * and (decision 59, record-only) each budget rule preflight reports without refusing as
 * `budget.warning {kind: 'preflight', rule}`,
 * and keeps those problems as "Needs you" lines (`needs-you`, the doors). Never throws: every
 * key-route start stays refused (fail closed) and says why, it does not stop the service.
 * Returns whether the month loaded (a failed load is retried soon, review fix W3).
 */
export async function startBudget(
  ctx: Pick<ServiceContext, 'budget' | 'routes' | 'factory' | 'log' | 'clock' | 'config' | 'proxy'>,
  o: { readKey?: (file: string) => Promise<string> } = {},
): Promise<{ monthLoaded: boolean }> {
  const b = ctx.budget as Partial<LedgerBudget>;
  let monthLoaded = true;
  try {
    if (typeof b.refresh === 'function') await b.refresh(ctx.clock.now());
  } catch (e) {
    monthLoaded = false;
    ctx.log.error('startup.budget_refresh_failed', { error: e instanceof Error ? e.name : 'unknown' });
  }
  const lines: string[] = [];
  const cfg = ctx.factory.current();
  if (cfg) {
    const p = modelRouteProblem(cfg.models, ctx.routes);
    if (p) {
      ctx.log.warn('startup.model_route', { rule: p.rule });
      if (ctx.config.deploy?.modelKey) lines.push(p.message);
    }
  }
  try {
    for (const p of await keyRouteStartProblems(ctx, o.readKey)) {
      ctx.log.error('startup.key_route', { rule: p.rule });
      lines.push(p.message);
    }
  } catch (e) {
    ctx.log.error('startup.key_route_check_failed', { error: e instanceof Error ? e.name : 'unknown' });
  }
  const keep = (ctx.budget as Partial<BindableBudget>)[BUDGET_STARTUP];
  if (typeof keep === 'function') keep(lines);
  try {
    for (const r of ctx.budget.preflight()) ctx.log.warn('startup.budget_preflight', { rule: r.rule });
    // Decision 59: the budget rules preflight no longer refuses are logged as `budget.warning`.
    if (typeof b.warnPreflight === 'function') b.warnPreflight(ctx.clock.now());
    const needs = typeof b.needsYou === 'function' ? b.needsYou(ctx.clock.now()) : [];
    if (needs.length > 0) ctx.log.warn('startup.budget_needs_you', { lines: needs.length });
  } catch (e) {
    ctx.log.error('startup.budget_preflight_failed', { error: e instanceof Error ? e.name : 'unknown' });
  }
  return { monthLoaded };
}

export interface WiringOptions {
  /** Host folder for the forge's bare mirrors (default `~/.local/share/asf/mirrors`). */
  mirrorRoot?: string;
  /** The trace exporter (`telemetryFromEnv`); default `noopTelemetry` (export off). */
  telemetry?: Telemetry;
  /** Where the forge's hourly count and limit lines go (default: nowhere). */
  log?: ServiceContext['log'];
}

/** The `OTEL_*` variables could not be used (fixed text; a header value is never quoted). */
export class TelemetryConfigError extends Error {
  override readonly name = 'TelemetryConfigError';
}

/** What `telemetryFromEnv` hands to `main`: the adapter, and the two fields `ServiceConfig.telemetry` holds. */
export interface TelemetryWiring {
  telemetry: Telemetry;
  settings: { enabled: boolean; environment: Environment };
  /** `OTEL_RESOURCE_ATTRIBUTES` keys the adapter dropped (a count: a key may be text). */
  droppedResourceKeys: number;
}

/**
 * v0.4 §3.1 steps 7 to 9: the adapter by environment. Telemetry's four standard variables
 * (`OTEL_EXPORTER_OTLP_ENDPOINT`, `_PROTOCOL`, `_HEADERS`, `OTEL_RESOURCE_ATTRIBUTES`) are read
 * here and nowhere else; the endpoint and headers go to the adapter's constructor only and are
 * never logged, shown or stored (invariant 33). No endpoint: `noopTelemetry`, export off (valid).
 * Set but unusable (not `http/protobuf`, `http://` off loopback, a malformed header list): refused,
 * so an owner who meant export on is never silently off.
 */
export function telemetryFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  config: Pick<ServiceConfig, 'environment'>,
  opts: { fetch?: typeof fetch; clock?: Clock } = {},
): TelemetryWiring {
  try {
    const otlp = otlpConfigFromEnv(env, config.environment);
    if (otlp === null) {
      return {
        telemetry: noopTelemetry,
        settings: { enabled: false, environment: config.environment },
        droppedResourceKeys: 0,
      };
    }
    const telemetry = new OtlpTelemetry({
      url: otlp.url,
      headers: otlp.headers,
      environment: otlp.environment,
      serviceName: otlp.serviceName,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.clock ? { clock: opts.clock } : {}),
    });
    return {
      telemetry,
      settings: { enabled: true, environment: otlp.environment },
      droppedResourceKeys: otlp.droppedResourceKeys,
    };
  } catch (e) {
    // The adapter's messages name the variable, never its value.
    throw new TelemetryConfigError(e instanceof Error ? e.message : 'the OTEL_* variables are invalid');
  }
}

/**
 * Review m4: the variable naming the 0600 file that holds the `OTEL_EXPORTER_OTLP_HEADERS` value.
 * `scripts/poc.sh` passes this path, never the value: a variable deleted after start-up stays in
 * the kernel's copy of the start environment (`/proc/<pid>/environ`), readable by any process of
 * the same user. Other launchers may still set the standard variable; setting both is refused.
 */
export const OTLP_HEADERS_FILE_VAR = 'ASF_OTLP_HEADERS_FILE';

/**
 * The `OTEL_*` variables as `telemetryFromEnv` reads them: a copy of `env` whose headers come from
 * `ASF_OTLP_HEADERS_FILE` when it is set (the file's first line; it must be a 0600 file of this
 * user, as every key file the service reads). Never logs or returns the value in an error.
 */
export async function otlpEnvWithHeadersFile(
  env: Readonly<Record<string, string | undefined>>,
): Promise<Record<string, string | undefined>> {
  const path = env[OTLP_HEADERS_FILE_VAR];
  const out: Record<string, string | undefined> = { ...env };
  delete out[OTLP_HEADERS_FILE_VAR];
  if (path === undefined || path === '') return out;
  if (env.OTEL_EXPORTER_OTLP_HEADERS !== undefined) {
    throw new TelemetryConfigError(`set ${OTLP_HEADERS_FILE_VAR} or OTEL_EXPORTER_OTLP_HEADERS, not both`);
  }
  let text: string;
  try {
    text = (await readPrivateFile(path)).toString('utf8');
  } catch (e) {
    // The config error names the path and the fault (mode, owner, missing), never the content.
    throw new TelemetryConfigError(`${OTLP_HEADERS_FILE_VAR}: ${e instanceof Error ? e.message : 'unreadable'}`);
  }
  const line = text.split('\n')[0]?.replace(/\r$/, '') ?? '';
  if (line === '') throw new TelemetryConfigError(`${OTLP_HEADERS_FILE_VAR}: the file is empty`);
  out.OTEL_EXPORTER_OTLP_HEADERS = line;
  return out;
}

/** The deployment could not be wired (fixed text: a path or field, never a key or a file's content). */
export class DeployWiringError extends Error {
  override readonly name = 'DeployWiringError';
  /** `main` prints it: `asf service: start refused (deploy): <message>`. */
  readonly code = 'deploy';
}

/**
 * Review M3 (V6-11: the adapter map is `e2b` only, no switch back to `poc-vm`): without the
 * `deploy` block the service refuses to start, rather than starting and failing every queued run
 * and new item at the isolation floor. The floor is not relaxed: no config makes `poc-vm` pass it.
 */
export const NO_DEPLOY_MESSAGE =
  'v0.6 needs deploy.sandbox, deploy.proxy and deploy.seatBox in service.yaml (README §8.2); ' +
  'until the real conformance run (plan-v0.6 §10 check 2, README §8.8) has passed, ring 0 stays on the v0.5 release, ' +
  'or runs deploy.mode: local on the owner’s own machine (decision 80)';

/**
 * v0.6 (request V6-5): the run proxy, one Envoy per run. No `guard` override: the default
 * (`probeHostFirewall` as `envoyUser`) refuses every start until the host firewall is installed
 * (`scripts/envoy-firewall.sh`), so no run starts on a host where Envoy could reach a private
 * address. Envoy never runs as root or as the service's own user (the firewall could not tell it
 * apart): refused here, before anything starts.
 */
export function envoyRunnerFor(p: DeployProxyConfig, opts: { serviceUid?: number } = {}): EnvoyRunner {
  const own = opts.serviceUid ?? (typeof process.getuid === 'function' ? process.getuid() : -1);
  if (p.envoyUser.uid === 0 || p.envoyUser.uid === own) {
    throw new DeployWiringError('deploy.proxy.envoyUser must be its own user, never root or the service user');
  }
  return new EnvoyRunner({
    envoyBin: p.envoyBin,
    envoyDigest: p.envoyDigest,
    listenHost: p.listenHost,
    seatPort: p.seatPort,
    runRoot: p.runRoot,
    runAs: { ...p.envoyUser },
  });
}

/** v0.6: whether the host firewall holds for Envoy's user (for `startup.proxy`; never throws). */
export async function hostFirewallHolds(p: DeployProxyConfig): Promise<GuardResult> {
  try {
    return await probeHostFirewall(p.envoyUser);
  } catch {
    return { ok: false, reason: 'the probe could not run' };
  }
}

/**
 * v0.6 §3.4 (request V6-6 §4): candidate A over a microVM adapter. `sandbox` is the guarded
 * microVM (the only `Sandbox` the service may use on `seat`), `host` the seat box's harness host,
 * `tools` the MCP door's sink and `startStep` the executor's binding. Also what the e2e suite
 * wires (with the runner reached directly, in user mode), so the scenarios run the shipped code.
 */
export function seatBoxParts(o: {
  microVm: Sandbox;
  seatRunner: SeatRunnerChannel;
  seat: SeatListener;
  harnessBinary: string;
}): SeatBox {
  return createSeatBox(o);
}

/** The ssh channel to the seat box's runner: its own login and key, the PoC VM's ssh config. */
export function seatChannel(
  config: Pick<ServiceConfig, 'vm' | 'ports'>,
  seatBox: NonNullable<DeployConfig['seatBox']>,
): SeatRunnerChannel {
  return sshSeatChannel({
    target: seatBox.sshTarget,
    identityFile: seatBox.sshKeyPath,
    configFile: config.vm.sshConfigPath ?? 'none',
    ...(config.ports.mcp > 0 ? { mcpPort: config.ports.mcp } : {}),
  });
}

/**
 * Decision 80 (`deploy.mode: local`): the sandbox, proxy and harness host over one VM sandbox (the
 * Lima VM's `PocVmSandbox` in wiring; a fake in the e2e suite, so the scenarios run this code). The
 * open-local proxy starts nothing (egress is open, decision 66). Draft decision 85: the `sandbox`
 * host runs the harness in the step's own VM folder with Claude's built-in tools, as v0.5 did; no
 * seat tools are wired, so the MCP door lists none of the four. There is no seat guard: the login,
 * the harness folder and the agent's commands share the VM (what local mode sets aside,
 * `LOCAL_MODE_PROTECTIONS_OFF`).
 */
export function localModeParts(o: {
  vm: Sandbox;
}): Required<Pick<ServiceAdapters, 'sandbox' | 'proxy' | 'harnessHosts'>> {
  return { sandbox: o.vm, proxy: new OpenLocalProxy(), harnessHosts: { sandbox: vmSandboxHost(o.vm) } };
}

/**
 * Decision 80: local mode's adapters, after its start checks (`localModeStartProblems`: client work,
 * an organisation, a key route, cloud sandbox parts, the tracker and control repo outside the
 * owner's account all refuse). The Lima VM is reached through the PoC VM's runner channel
 * (`vm`, `vmChannel`); its delivery (`poc-vm`, open egress) is recorded on every run row.
 */
export function localSandboxAdapters(
  config: ServiceConfig,
): Required<Pick<ServiceAdapters, 'sandbox' | 'proxy' | 'harnessHosts'>> {
  const problems = localModeStartProblems(config);
  if (problems.length > 0) throw new DeployWiringError(localModeRefusal(problems));
  // The harness in the VM reaches the MCP door through the channel's forward of `ports.mcp`.
  if (!(config.ports.mcp > 0))
    throw new DeployWiringError('local mode needs ports.mcp: the Lima VM reaches the MCP door through its ssh forward');
  const slots = config.run?.maxLiveSteps ?? 1;
  if (slots === 1) return localModeParts({ vm: new PocVmSandbox({ channel: vmChannel(config) }) });
  // Decision 93: one Lima VM per slot: slot 1 is `vm`, slot k `vm.slots[k - 2]` (the config parser
  // refused fewer slot VMs than `run.maxLiveSteps`). Each VM has its own key and its own forward.
  const vms = [config.vm, ...(config.vm.slots ?? [])].slice(0, slots).map(
    (v) =>
      new PocVmSandbox({
        channel: vmChannel({
          ports: config.ports,
          vm: {
            sshTarget: v.sshTarget,
            sshKeyPath: v.sshKeyPath,
            ...(config.vm.sshConfigPath ? { sshConfigPath: config.vm.sshConfigPath } : {}),
          },
        }),
      }),
  );
  return localModeParts({ vm: slotSandbox(vms) });
}

/**
 * Decision 93: local mode's sandbox over one VM sandbox per slot (`vms[k - 1]` is slot k's), the
 * `SlotSandbox` of `@asf/sandbox-poc`. Exported for the service's tests, which see adapters only
 * through this file.
 */
export function slotSandbox(vms: readonly Sandbox[]): Sandbox & {
  readonly slots: number;
  toolchains(slot?: number): Promise<string>;
} {
  return new SlotSandbox(vms as readonly PocVmSandbox[]);
}

/**
 * v0.6: the sandbox, proxy, harness host and tools a deployment wires (plan §3, §5): the guarded
 * E2B microVM, the seat box and its tools, and Envoy. Without `deploy.sandbox`, `deploy.proxy` and
 * `deploy.seatBox` it refuses (`DeployWiringError`, review M3): the PoC VM is not wired in cloud
 * mode, and ring 0 stays on the v0.5 release until the real conformance run (plan §8 wave D, §10
 * check 2). Decision 80: only an explicit `deploy.mode: local` wires the Lima VM instead.
 */
export async function sandboxAdapters(
  config: ServiceConfig,
  o: { fetch?: typeof fetch } = {},
): Promise<Pick<ServiceAdapters, 'sandbox' | 'proxy' | 'harnessHosts' | 'seatTools'>> {
  const deploy = config.deploy;
  if (deployModeOf(deploy) === 'local') return localSandboxAdapters(config);
  if (!deploy?.sandbox) throw new DeployWiringError(NO_DEPLOY_MESSAGE);
  // v0.7 (3.5, inv-64): a key-route deployment runs the harness in the microVM and builds no seat
  // box, no seat tools and no `seat-box` host; a seat box beside a key is refused.
  if (deploy.modelKey && deploy.seatBox)
    throw new DeployWiringError('deploy.modelKey and deploy.seatBox exclude each other (inv-64)');
  if (!deploy.proxy || (!deploy.seatBox && !deploy.modelKey))
    throw new DeployWiringError('deploy.sandbox needs deploy.proxy and deploy.seatBox (or deploy.modelKey)');
  const proxy = envoyRunnerFor(deploy.proxy);
  let microVm: Sandbox | null;
  try {
    microVm = await createE2bSandbox(deploy, o.fetch ? { fetch: o.fetch } : {});
  } catch (e) {
    // The adapter's messages are fixed text naming the field (never the key or the path's content).
    throw new DeployWiringError(e instanceof Error ? e.message : 'deploy.sandbox could not be wired');
  }
  if (!microVm) throw new DeployWiringError('deploy.sandbox could not be wired');
  // v0.7: the raw microVM (the harness folder lives there, 3.5); the step's `sandbox` harness host
  // is the harness's own (`Harness.sandboxHost`), made per microVM by the run module.
  if (!deploy.seatBox) return { sandbox: microVm, proxy, harnessHosts: {} };
  const seatBox = seatBoxParts({
    microVm,
    seatRunner: seatChannel(config, deploy.seatBox),
    seat: { host: deploy.proxy.listenHost, port: deploy.proxy.seatPort },
    harnessBinary: config.harnessBinaryPath,
  });
  return {
    sandbox: seatBox.sandbox,
    proxy,
    harnessHosts: { 'seat-box': seatBox.host },
    seatTools: seatBox,
  };
}

/**
 * Plan §10 check 2 (`pnpm conformance --adapter e2b --proxy envoy`, wave D): the raw E2B adapter
 * (not the seat box's guarded one: the contracts test the adapter itself) and Envoy, as this
 * deployment configures them. Only the conformance suite uses it; it refuses a deployment
 * without both. `watch` sees the microVMs the adapter makes from this host: what the contracts ask
 * for beside the seam.
 */
export async function conformanceAdapters(
  config: ServiceConfig,
): Promise<{ sandbox: Sandbox; proxy: EnvoyRunner; deploy: DeployConfig; watch: MicroVmWatch }> {
  const deploy = config.deploy;
  if (!deploy?.sandbox || !deploy.proxy)
    throw new DeployWiringError('conformance needs deploy.sandbox and deploy.proxy');
  // Review m7: the suite's microVMs carry their own owner tag, so a service running on the same
  // host never reaps them, and the suite never sees the service's.
  const watch = new MicroVmWatch();
  const sandbox = await createE2bSandbox(deploy, { owner: 'conformance', fetch: watch.fetch }).catch((e: unknown) => {
    throw new DeployWiringError(e instanceof Error ? e.message : 'deploy.sandbox could not be wired');
  });
  if (!sandbox) throw new DeployWiringError('deploy.sandbox could not be wired');
  return { sandbox, proxy: envoyRunnerFor(deploy.proxy), deploy, watch };
}

/**
 * v0.8 (3.2): the tracker door on GitHub Issues, from `deploy.tracker` and the client's own App
 * (C1: the same App key as the forge, held in this process only). Null without `deploy.tracker`:
 * the service then keeps the fail-closed placeholder (`notWiredLaunchParts`) and v0.7's intake.
 */
export function trackerFromDeploy(
  config: ServiceConfig,
  privateKey: string,
  allowance = new GitHubAllowance(),
): Tracker | null {
  const t = config.deploy?.tracker;
  if (!t) return null;
  try {
    return createGitHubTracker({
      appId: config.githubApp.appId,
      privateKey,
      repo: { owner: t.repo.owner, name: t.repo.name },
      keyPrefix: t.keyPrefix,
      label: t.label,
      allowanceHook: (owner) => allowance.hook(owner),
    });
  } catch (e) {
    // The adapter's messages name the option, never the key.
    throw new DeployWiringError(`deploy.tracker: ${e instanceof Error ? e.message : 'not configured'}`);
  }
}

/**
 * AU-2 (plan-autonomy §3): the builder of an app's own tracker (`apps.<app>.tracker: issues`): the
 * GitHub adapter on the app's repo with the deployment's App, label and the app's key prefix. Null
 * without `deploy.tracker` (no app tracker without the control tracker).
 */
export function appTrackerFromDeploy(
  config: ServiceConfig,
  privateKey: string,
  allowance = new GitHubAllowance(),
): ((repo: Repo, keyPrefix: string) => Tracker) | null {
  const t = config.deploy?.tracker;
  if (!t) return null;
  return (repo, keyPrefix) =>
    createGitHubTracker({
      appId: config.githubApp.appId,
      privateKey,
      repo: { owner: repo.owner, name: repo.name },
      keyPrefix,
      label: t.label,
      allowanceHook: (owner) => allowance.hook(owner),
    });
}

/**
 * v0.8 (3.1, inv-82): the dump store from `deploy.dump` (the credential is the host's instance role;
 * the config names none). Null without `deploy.dump`: every dump-store call fails closed.
 */
export function dumpStoreOf(config: ServiceConfig): DumpStore | null {
  const d = config.deploy?.dump;
  if (!d) return null;
  try {
    return dumpStoreFromDeploy(d);
  } catch (e) {
    throw new DeployWiringError(`deploy.dump: ${e instanceof Error ? e.message : 'not configured'}`);
  }
}

/**
 * `factory-admin`'s adapters (`ops/factory-admin.ts` looks this export up by name,
 * `ADMIN_ADAPTERS_EXPORT`; request V8-11 §1): the tracker (for `tracker export`) and the dump store,
 * built exactly as `createAdapters` builds them. Each absent from the deployment stays a placeholder.
 */
export async function adminAdapters(config: ServiceConfig): Promise<{
  tracker?: Tracker;
  dumpStore?: DumpStore;
  depWatchWith?: (store: Store, o: { apps?: readonly string[] }) => Promise<DepWatchAppReport[]>;
}> {
  const dumpStore = dumpStoreOf(config);
  const t = config.deploy?.tracker;
  let tracker: Tracker | null = null;
  if (t) {
    const privateKey = (await readPrivateFile(config.githubApp.privateKeyPath)).toString('utf8');
    const raw = trackerFromDeploy(config, privateKey);
    if (raw) {
      // v0.8 security review 2: `tracker export` writes only to a private (or internal) tracker repo.
      // This process reads no applied config, so no app list can excuse a public one.
      const forge = createGitHubForge({
        appId: config.githubApp.appId,
        clientId: config.githubApp.clientId,
        privateKey,
        mirrorRoot: config.mirrorRoot ?? join(homedir(), '.local', 'share', 'asf', 'mirrors'), // AU-11
      });
      tracker = privateTracker(raw, { forge, trackerRepo: t.repo, appRepos: () => null });
    }
  }
  const depWatchWith = config.deploy?.depWatch?.scannerDigest ? adminDepWatch(config) : undefined;
  return {
    ...(tracker ? { tracker } : {}),
    ...(dumpStore ? { dumpStore } : {}),
    ...(depWatchWith ? { depWatchWith } : {}),
  };
}

/**
 * VS-6: `factory-admin depwatch`'s watch run, built as the service builds the watch: the forge, the
 * tracker, the applied configuration read now, the routes and sandbox facts a run insert records,
 * the app blocks (inv-83) and the store's watch ports with the pinned scanner (`defencePortsFor`).
 */
function adminDepWatch(
  config: ServiceConfig,
): (store: Store, o: { apps?: readonly string[] }) => Promise<DepWatchAppReport[]> {
  return async (store, o) => {
    const privateKey = (await readPrivateFile(config.githubApp.privateKeyPath)).toString('utf8');
    const forge = createGitHubForge({
      appId: config.githubApp.appId,
      clientId: config.githubApp.clientId,
      privateKey,
      mirrorRoot: config.mirrorRoot ?? join(homedir(), '.local', 'share', 'asf', 'mirrors'), // AU-11
    });
    const raw = trackerFromDeploy(config, privateKey);
    const t = config.deploy?.tracker;
    if (!raw || !t) throw new DeployWiringError('depwatch needs deploy.tracker');
    const log = silentLogger();
    const factory = createAppliedConfig({
      controlRepo: config.controlRepo,
      forge,
      spec: specApi,
      store,
      log,
      ...(config.deploy ? { deploy: config.deploy } : {}),
    });
    await factory.refresh();
    const tracker = privateTracker(raw, {
      forge,
      trackerRepo: t.repo,
      appRepos: () => {
        const applied = factory.current();
        return applied ? Object.values(applied.apps).map((a) => a.repo) : null;
      },
    });
    const places = await sandboxAdapters(config);
    const proxy = places.proxy ?? notWiredSandboxParts().proxy;
    const defence = defencePortsFor(
      config,
      store,
      { registry: registryMeta() },
      {
        sandbox: () => places.sandbox,
        proxy: () => proxy,
      },
    );
    const blocks = async (app: string) => {
      const rows = await store.digestRows({
        from: new Date(0),
        to: new Date(Date.now() + 60_000),
        events: [...runFolder.APP_BLOCK_EVENTS],
        limit: 50_000,
      });
      if (runFolder.blocksFromLog(rows).has(app)) return true;
      // plan-ofs WP7a (§7.4): or the applied code pauses the app (never set on a legacy install).
      return (await store.getFactoryState()).operations?.codePausedApps.includes(app) ?? false;
    };
    return runDepWatch(
      {
        store,
        forge,
        tracker,
        factory,
        clock: systemClock,
        log,
        config,
        routes: modelRoutesFor(config.deploy).routes,
        sandbox: places.sandbox,
        control: {
          paused: async () => (await store.getFactoryState()).paused,
          appKilled: blocks,
        } as unknown as ServiceContext['control'],
        ...(defence ? { defence } : {}),
      },
      o,
    );
  };
}

/** A logger that writes nothing (the admin command prints its own counts). */
function silentLogger(): ServiceContext['log'] {
  return { info: () => undefined, warn: () => undefined, error: () => undefined };
}

// ---- v0.8 agentic defence (plan-v0.8-security §5 VS-6): the alert path's and the watch's ports ----

/** The store's own defence ports (`PgStore`); a store without them (a test's) gives none. */
type DefenceStore = Partial<Pick<PgStore, 'triggers' | 'depWatch' | 'pagedKeys'>>;

/** PEP 503 for PyPI names; case-folded for every ecosystem's prefix match. */
function prefixKey(ecosystem: string, name: string): string {
  const n = name.toLowerCase();
  return ecosystem === 'pip' ? n.replace(/[-_.]+/g, '-') : n;
}

/**
 * Security review 6 at the wiring: what reaches `api.osv.dev` is only public-registry rows whose
 * names match no `privatePrefixes` entry (compared case-folded, PyPI names PEP 503-normalised).
 * Applied to every advisory source the watch is given, on top of the watch's own filter.
 */
export function publicRowsOnly(source: AdvisorySource, privatePrefixes: readonly string[]): AdvisorySource {
  return {
    query(rows) {
      const kept = rows.filter(
        (r) =>
          r.publicRegistry === true &&
          !privatePrefixes.some((p) => prefixKey(r.ecosystem, r.name).startsWith(prefixKey(r.ecosystem, p))),
      );
      return kept.length === 0 ? Promise.resolve([]) : source.query(kept);
    },
  };
}

/**
 * `ServiceContext.defence` (VS-6): each port only when its module is configured, else absent (off,
 * inv-X-1). `given` (tests: the seams fakes) wins over what is built here.
 * - `triggers`: `deploy.hooks` names a source, on the Postgres store.
 * - `pagedKeys`: with hooks or the watch (the `alert.raise` and `security.fix` pages, once per key).
 * - `depWatch`: the store's watch port, always (the `MAL-` guard and the poll's cap read it).
 * - `dependencyScanner`: `deploy.depWatch` with `scannerDigest` (the pinned scanner; never
 *   unpinned), in a sandbox with no model, credential or egress. Without it the watch is off.
 * - `advisories` (`api.osv.dev`): only when `deploy.depWatch.osv` is literally `true` (the owner opted
 *   in; security review 6), and only public rows outside `privatePrefixes` ever reach it.
 * - `registry` (decision 82): the read-only publish-time lookups; kept as given.
 */
export function defencePortsFor(
  config: Pick<ServiceConfig, 'deploy'>,
  store: Store,
  given: DefencePorts | undefined,
  o: { sandbox: () => Sandbox; proxy: () => ProxySeam; osvFetch?: OsvFetch },
): DefencePorts | undefined {
  const pg = store as Store & DefenceStore;
  const deploy = config.deploy;
  const hooks = hooksOn(deploy?.hooks);
  // v1.x TRG: the clock's rows live in the same trigger store.
  const scheduled = schedulesOn(deploy?.schedules);
  const watch = deploy?.depWatch;
  const out: { -readonly [K in keyof DefencePorts]: DefencePorts[K] } = { ...given };
  if ((hooks || scheduled) && !out.triggers && pg.triggers) out.triggers = pg.triggers;
  if ((hooks || watch) && !out.pagedKeys && pg.pagedKeys) out.pagedKeys = pg.pagedKeys;
  // Defence-fix §2, §3: the watch's store is always given (a read port; it turns nothing on): the
  // `MAL-` run guard reads it (absent: "none open"), and the forge poll counts the per-app cap with it.
  if (!out.depWatch && pg.depWatch) out.depWatch = pg.depWatch;
  if (watch) {
    if (!out.dependencyScanner && watch.scannerDigest) {
      out.dependencyScanner = osvScanner({
        exec: sandboxScannerExec({ sandbox: o.sandbox, proxy: o.proxy }),
        digest: watch.scannerDigest,
      });
    }
    if (watch.osv === true) {
      const src = out.advisories ?? osvSource(o.osvFetch ? { fetch: o.osvFetch } : {});
      out.advisories = publicRowsOnly(src, watch.privatePrefixes);
    } else delete out.advisories;
  } else {
    // No watch configured: no scanner and no advisory source, whatever was given (off by default).
    delete out.dependencyScanner;
    delete out.advisories;
  }
  if (!hooks && !scheduled) delete out.triggers;
  return Object.values(out).some((v) => v !== undefined) ? out : undefined;
}

/** The review App's client ID from the host config as loaded (RV-7), or undefined. */
export function reviewClientOf(config: ServiceConfig): string | undefined {
  const app = (config as { reviewApp?: { clientId?: unknown } }).reviewApp;
  return typeof app?.clientId === 'string' ? app.clientId : undefined;
}

/** The real adapters for `startService`. Reads the App key from its 0600 file; makes no network call. */
export async function createAdapters(config: ServiceConfig, opts: WiringOptions = {}): Promise<ServiceAdapters> {
  const privateKey = (await readPrivateFile(config.githubApp.privateKeyPath)).toString('utf8');
  // One for the forge and every tracker: GitHub counts the installation's calls together.
  const allowance = new GitHubAllowance((event, fields) =>
    event === 'forge.limit_reached' ? opts.log?.warn(event, fields) : opts.log?.info(event, fields),
  );
  const reviewClientId = reviewClientOf(config);
  const forge = createGitHubForge({
    allowance,
    appId: config.githubApp.appId,
    clientId: config.githubApp.clientId,
    // Review M1: user sessions are proved with the identity-only client, never the factory App.
    ...(config.identityApp ? { identityClient: { ...config.identityApp } } : {}),
    // Remote MCP door (spec 5.2): the public listener's bearers must belong to this App, by name.
    ...(config.mcp?.public ? { remoteDoorClientId: config.mcp.public.clientId } : {}),
    // Reviews from the console (RV-7): the review App's one-use tokens must belong to this App, by
    // name. Absent, the forge refuses every review session (fail closed). `reviewApp` (H-1) is in
    // the host config as loaded, not yet on `ServiceConfig`'s type (as `main.ts` reads it).
    ...(reviewClientId ? { reviewClientId } : {}),
    privateKey,
    mirrorRoot: opts.mirrorRoot ?? config.mirrorRoot ?? join(homedir(), '.local', 'share', 'asf', 'mirrors'), // AU-11
  });
  const places = await sandboxAdapters(config);
  // v0.7: the route map (3.1, inv-64); a key-route deployment wires no `seat`.
  const { routes } = modelRoutesFor(config.deploy);
  // Spike S3-1 (request V3-3 #3): undefined keeps the safe default (settings may load mid-run).
  const harness = new ClaudeHarness({
    binaryPath: config.harnessBinaryPath,
    // v0.7 (3.5; request V7-7 §4): on a key route the harness runs as the microVM's run user
    // (the template's `/opt/asf/harness/<pin>/claude`, `harnessBinaryPath`), whose home is the
    // step root's parent; on `seat` the seat box's own default.
    ...(config.deploy?.modelKey ? { home: dirname(STEP_ROOT) } : {}),
    ...(config.spikeS3?.settingsMayLoadMidRun !== undefined
      ? { settingsMayLoadMidRun: config.spikeS3.settingsMayLoadMidRun }
      : {}),
  });
  // v0.8: the tracker door and the dump store, when the deployment names them.
  const tracker = trackerFromDeploy(config, privateKey, allowance);
  const dumpStore = dumpStoreOf(config);
  // AU-2: app trackers use the same App key and label as the control tracker (built on first use).
  const appTracker = appTrackerFromDeploy(config, privateKey, allowance);
  return {
    forge,
    ...places,
    harness,
    routes,
    ...(tracker ? { tracker } : {}),
    ...(appTracker ? { appTracker } : {}),
    ...(dumpStore ? { dumpStore } : {}),
    // v0.7 (V7-5): spend, caps, the month; bound to the context by `defaultServiceParts`.
    budget: budgetFor().budget,
    // Decision 82: the read-only publish-time lookups (npm registry, PyPI) of the post-install check.
    defence: { registry: registryMeta() },
    telemetry: opts.telemetry ?? noopTelemetry,
    clock: systemClock,
  };
}

/**
 * The ssh channel to the VM's runner (isolation review 8). It reads only the factory's own ssh
 * config (`vm.sshConfigPath`, written by setup), or no config file at all (`-F none`): the
 * owner's `~/.ssh/config` and its `Host *` options (mux masters, forwards, proxies) never apply.
 */
export function vmChannel(
  config: Pick<ServiceConfig, 'vm' | 'ports'>,
  o: { mcpForward?: boolean } = {},
): RunnerChannel {
  return sshChannel({
    target: config.vm.sshTarget,
    identityFile: config.vm.sshKeyPath,
    configFile: config.vm.sshConfigPath ?? 'none',
    // `exec` carries `-R <mcp>` with ExitOnForwardFailure. Only the harness's own exec needs it: a
    // second exec while the harness holds the port (a tool call) would fail its forward and exit.
    ...(o.mcpForward === false ? {} : { mcpPort: config.ports.mcp }),
  });
}

// ---- modules ----

/**
 * What each module folder's `index.ts` exports for the default assembly (WP-11..14):
 *   intake/index.ts   intakeModule: Module
 *   run/index.ts      createRunParts(ctx: () => ServiceContext): { module, steps, control, stepInputs }
 *   publish/index.ts  createPublisher(ctx: ServiceContext): Publisher
 *   review/index.ts   createReviewModule(): Module
 *                     createReviewer(ctx: ServiceContext): Reviewer            (v0.2, V2-5)
 *   gates/index.ts    createGates(ctx: ServiceContext): Gates
 *   session/index.ts  createSessionParts(ctx: () => ServiceContext): { module, sessionLane, handover }  (v0.2, V2-4)
 *   recovery/index.ts recoveryModule: Module; createRecovery(ctx, live): Recovery      (v0.3, V3-13)
 *   onboard/index.ts  onboardModule: Module; createControlPublisher(deps)               (v0.3, V3-14)
 *   program/index.ts  createPrograms(deps); textSpecSource(store, textIdOf)             (v0.3, V3-14)
 *   observe/index.ts  observeModule: Module; createExporter(ctx): Exporter (V4-6);
 *                     createDigests(ctx): Digests (V4-7); createRetention(ctx): Retention (V4-8)   (v0.4)
 *   raise/index.ts    raiseModule: Module; createRaises(ctx: () => ServiceContext): Raises  (v0.5, V5-6)
 *   egress/index.ts   egressModule: Module; createEgress(ctx): EgressModule                 (v0.6, V6-8)
 *   reaper/index.ts   reaperModule: Module; createReaper(ctx: () => ServiceContext): Reaper (v0.6, V6-9)
 *   replay/index.ts   replayModule: Module                                                 (v0.8, V8-10)
 * v0.6: the run parts get candidate A's tool binding (`seatTools`, request V6-9 §2) as executor
 * options; `defaultServiceParts` takes it from the adapters.
 * The run parts also give `parked` and `isLive` (v0.3, V3-10): the crash sweep never touches a
 * run or step this process holds live.
 * `createRunParts` and `createSessionParts` get a getter (their parts read the context when they
 * work); the publisher, gates and reviewer get the context object, whose adapters, store and
 * applied config are already set (only `steps`, `publisher`, `control`, `gates`, `stepInputs`,
 * `sessionLane`, `handover` and `reviewer` throw until assembly ends).
 */
export const MODULE_EXPORTS = {
  intake: { path: './intake/index.js', module: 'intakeModule' },
  run: { path: './run/index.js', factory: 'createRunParts' },
  publish: { path: './publish/index.js', factory: 'createPublisher' },
  review: { path: './review/index.js', module: 'createReviewModule', reviewer: 'createReviewer' },
  gates: { path: './gates/index.js', factory: 'createGates' },
  session: { path: './session/index.js', factory: 'createSessionParts' },
  recovery: { path: './recovery/index.js', module: 'recoveryModule', factory: 'createRecovery' },
  onboard: { path: './onboard/index.js', module: 'onboardModule', factory: 'createControlPublisher' },
  program: { path: './program/index.js', factory: 'createPrograms', specs: 'textSpecSource' },
  // v0.4: the `observe` module (the `digest` action) and its three parts; their timers are main's.
  observe: {
    path: './observe/index.js',
    module: 'observeModule',
    exporter: 'createExporter',
    digests: 'createDigests',
    retention: 'createRetention',
  },
  // v0.5: the `raise` module (the `close` action) and the `Raises` part (the MCP door's `raise`
  // sink); its evidence and expiry timers are main's (`createRaiseTimers`).
  raise: { path: './raise/index.js', module: 'raiseModule', factory: 'createRaises' },
  // v0.6: the run's egress (V6-8) and the reaper (V6-9); the reaper's timer is main's
  // (`createReaperTimer`).
  egress: { path: './egress/index.js', module: 'egressModule', factory: 'createEgress' },
  reaper: { path: './reaper/index.js', module: 'reaperModule', factory: 'createReaper' },
  // v0.8: the `replay` action (V8-10; a refusing scaffold until then).
  replay: { path: './replay/index.js', module: 'replayModule' },
} as const;

export type ModuleImporter = (path: string) => Promise<Record<string, unknown>>;

export class ModuleWiringError extends Error {
  override readonly name = 'ModuleWiringError';
}

/** The module folders, imported statically (so `tsc` and the build see them); keyed by `MODULE_EXPORTS` path. */
const MODULE_FOLDERS: Readonly<Record<string, Record<string, unknown>>> = {
  [MODULE_EXPORTS.intake.path]: intakeFolder,
  [MODULE_EXPORTS.run.path]: runFolder,
  [MODULE_EXPORTS.publish.path]: publishFolder,
  [MODULE_EXPORTS.review.path]: reviewFolder,
  [MODULE_EXPORTS.gates.path]: gatesFolder,
  [MODULE_EXPORTS.session.path]: sessionFolder,
  [MODULE_EXPORTS.recovery.path]: recoveryFolder,
  [MODULE_EXPORTS.onboard.path]: onboardFolder,
  [MODULE_EXPORTS.program.path]: programFolder,
  [MODULE_EXPORTS.observe.path]: observeFolder,
  [MODULE_EXPORTS.raise.path]: raiseFolder,
  [MODULE_EXPORTS.egress.path]: egressFolder,
  [MODULE_EXPORTS.reaper.path]: reaperFolder,
  [MODULE_EXPORTS.replay.path]: replayFolder,
};

/** A module folder by its `MODULE_EXPORTS` path. Tests inject another importer to check the start-up checks. */
export const importServiceModule: ModuleImporter = async (path) => {
  const folder = Object.hasOwn(MODULE_FOLDERS, path) ? MODULE_FOLDERS[path] : undefined;
  if (!folder) throw new ModuleWiringError(`${path} is not a module folder`);
  return folder;
};

function isModule(v: unknown): v is Module {
  return typeof v === 'object' && v !== null && typeof (v as Module).register === 'function';
}

function hasMethods<T>(v: unknown, methods: readonly string[], what: string): T {
  if (
    typeof v !== 'object' ||
    v === null ||
    methods.some((m) => typeof (v as Record<string, unknown>)[m] !== 'function')
  ) {
    throw new ModuleWiringError(`${what} does not implement ${methods.join(', ')}`);
  }
  return v as T;
}

function exported(mod: Record<string, unknown>, name: string, path: string): unknown {
  const v = mod[name];
  if (v === undefined) throw new ModuleWiringError(`${path} does not export ${name}`);
  return v;
}

/** A module export is the module itself or a factory with no argument. */
function moduleFrom(v: unknown, what: string): Module {
  const m = typeof v === 'function' ? (v as () => unknown)() : v;
  if (!isModule(m)) throw new ModuleWiringError(`${what} is not a Module`);
  return m;
}

function factoryOf(mod: Record<string, unknown>, name: string, path: string): (arg: unknown) => unknown {
  const f = exported(mod, name, path);
  if (typeof f !== 'function') throw new ModuleWiringError(`${path} ${name} is not a function`);
  return f as (arg: unknown) => unknown;
}

/**
 * The default assembly of WP-11..14 and the v0.2 session parts (`MODULE_EXPORTS`). Fails closed:
 * a missing export refuses start-up (a missing `Handover` or `SessionLane` would otherwise refuse
 * every accept and grant no review slot, silently).
 */
export function defaultServiceParts(
  importer: ModuleImporter = importServiceModule,
  o: { seatTools?: ServiceAdapters['seatTools']; replay?: replayFolder.ReplayWiring } = {},
): ServicePartsFactory {
  return async (ctx) => {
    const load = async (path: string) => {
      try {
        return await importer(path);
      } catch {
        throw new ModuleWiringError(`${path} could not be loaded`);
      }
    };
    const E = MODULE_EXPORTS;
    const [
      intake,
      run,
      publish,
      review,
      gates,
      session,
      recovery,
      onboard,
      program,
      observe,
      raise,
      egress,
      reaper,
      replay,
    ] = await Promise.all([
      load(E.intake.path),
      load(E.run.path),
      load(E.publish.path),
      load(E.review.path),
      load(E.gates.path),
      load(E.session.path),
      load(E.recovery.path),
      load(E.onboard.path),
      load(E.program.path),
      load(E.observe.path),
      load(E.raise.path),
      load(E.egress.path),
      load(E.reaper.path),
      load(E.replay.path),
    ]);

    const runFactory = factoryOf(run, E.run.factory, E.run.path) as unknown as (
      c: unknown,
      opts: unknown,
    ) => Record<string, unknown>;
    // v0.7: a budget made by `budgetFor` reads this context (the store, the applied map, the log).
    bindBudget(ctx().budget, ctx);
    const runParts = runFactory(ctx, o.seatTools ? { executor: { seatTools: o.seatTools } } : {});
    const sessionParts = factoryOf(session, E.session.factory, E.session.path)(ctx) as Record<string, unknown>;
    const modules: Module[] = [
      moduleFrom(exported(recovery, E.recovery.module, E.recovery.path), E.recovery.module),
      moduleFrom(exported(intake, E.intake.module, E.intake.path), E.intake.module),
      moduleFrom(runParts.module, `${E.run.factory}().module`),
      moduleFrom(sessionParts.module, `${E.session.factory}().module`),
      moduleFrom(exported(review, E.review.module, E.review.path), E.review.module),
      moduleFrom(exported(onboard, E.onboard.module, E.onboard.path), E.onboard.module),
      moduleFrom(exported(observe, E.observe.module, E.observe.path), E.observe.module),
      moduleFrom(exported(raise, E.raise.module, E.raise.path), E.raise.module),
      moduleFrom(exported(egress, E.egress.module, E.egress.path), E.egress.module),
      moduleFrom(exported(reaper, E.reaper.module, E.reaper.path), E.reaper.module),
      // v0.8 (3.6): the replay module; a test may set the grader's options (decision 61: the grader
      // runs the locked pack's `detect` and `baseline`, so there is no command to configure).
      o.replay
        ? replayFolder.replayModuleWith(o.replay)
        : moduleFrom(exported(replay, E.replay.module, E.replay.path), E.replay.module),
    ];
    // v0.3: the crash sweep never touches what this process holds live (V3-13, V3-10).
    if (typeof runParts.isLive !== 'function') throw new ModuleWiringError('run parts do not implement isLive');
    const isLive = runParts.isLive as (i: { runId: string | null; stepId: string | null }) => boolean;
    const c = ctx();
    const specsOf = factoryOf(program, E.program.specs, E.program.path) as unknown as (
      store: unknown,
      textIdOf: (r: { specsTextId: string | null }) => string | null,
    ) => unknown;
    return {
      modules,
      steps: hasMethods<StepExecutor>(runParts.steps, ['runStep', 'holdLive'], 'steps'),
      control: hasMethods<RunControl>(runParts.control, ['kill', 'pause', 'resume', 'paused'], 'control'),
      stepInputs: hasMethods<StepInputSource>(runParts.stepInputs, ['forRunToken', 'forSession'], 'stepInputs'),
      publisher: hasMethods<Publisher>(
        factoryOf(publish, E.publish.factory, E.publish.path)(ctx()),
        ['checkout', 'publishStep'],
        'publisher',
      ),
      gates: hasMethods<Gates>(
        factoryOf(gates, E.gates.factory, E.gates.path)(ctx()),
        ['ciCheck', 'tier', 'autoMergeReport'],
        'gates',
      ),
      sessionLane: hasMethods<SessionLane>(sessionParts.sessionLane, ['snapshot'], 'sessionLane'),
      // AU-2: a follow-up item starts from its parent's open pull request head; others unchanged.
      // Follow-ups need the tracker door: without it the session part is used as is (X-1).
      handover:
        ctx().config.deploy?.tracker === undefined
          ? hasMethods<Handover>(sessionParts.handover, ['resolveStart'], 'handover')
          : withFollowUpStarts(hasMethods<Handover>(sessionParts.handover, ['resolveStart'], 'handover'), ctx),
      reviewer: hasMethods<Reviewer>(
        factoryOf(review, E.review.reviewer, E.review.path)(ctx()),
        ['reviewHead'],
        'reviewer',
      ),
      recovery: hasMethods<Recovery>(
        (factoryOf(recovery, E.recovery.factory, E.recovery.path) as unknown as (a: unknown, b: unknown) => unknown)(
          ctx,
          isLive,
        ),
        ['sweep'],
        'recovery',
      ),
      parked: hasMethods<Parked>(runParts.parked, ['park'], 'parked'),
      controlPublisher: hasMethods<ControlPublisher>(
        factoryOf(
          onboard,
          E.onboard.factory,
          E.onboard.path,
        )({
          config: c.config,
          store: c.store,
          forge: c.forge,
          factory: c.factory,
          spec: c.spec,
          log: c.log,
          // v0.8 (request V8-9 §1): the publisher's own rescan, levels 3 and 4 and the step-5 drafts.
          v08: {
            store: c.store,
            forge: c.forge,
            owner: c.config.owner,
            account: linkedAccount(c.config),
            now: () => c.clock.now(),
          },
          // plan-ofs WP7c (§7.6): onboarding on the settings writer, only while the applied tree is OFS.
          ofs: { format: () => appliedFormatOf(c.factory), forge: c.forge },
        }),
        ['publishOnboarding'],
        'controlPublisher',
      ),
      // A Program run's specs: the `report` text the run module stores (`runs.specs_text_id`).
      programs: hasMethods<Programs>(
        factoryOf(
          program,
          E.program.factory,
          E.program.path,
        )({
          store: c.store,
          forge: c.forge,
          factory: c.factory,
          clock: c.clock,
          mask: c.mask,
          log: c.log,
          specs: specsOf(c.store, (r) => r.specsTextId),
        }),
        ['spawn'],
        'programs',
      ),
      // v0.4: built over the finished context (the exporter reads `config.telemetry` once, here).
      exporter: hasMethods<Exporter>(factoryOf(observe, E.observe.exporter, E.observe.path)(c), ['tick'], 'exporter'),
      digests: hasMethods<Digests>(factoryOf(observe, E.observe.digests, E.observe.path)(c), ['build'], 'digests'),
      // A getter, like the recovery part: the sweep reads the context when it runs.
      retention: hasMethods<Retention>(
        factoryOf(observe, E.observe.retention, E.observe.path)(ctx),
        ['sweep'],
        'retention',
      ),
      // v0.5: a getter too; the part reads the context when a raise, check or sweep runs.
      raises: hasMethods<Raises>(
        factoryOf(raise, E.raise.factory, E.raise.path)(ctx),
        ['raise', 'checkEvidence', 'sweep'],
        'raises',
      ),
      // v0.6: the egress module reads the context when a method runs (proxy, store, mask, log,
      // config); the reaper takes the getter.
      // Decision 80: in local mode the plan is local mode's (open egress, nothing enforced, decision 66).
      egress: withLocalEgress(
        c,
        hasMethods<EgressModule>(
          factoryOf(
            egress,
            E.egress.factory,
            E.egress.path,
          )({
            get proxy() {
              return ctx().proxy;
            },
            get store() {
              return ctx().store;
            },
            get mask() {
              return ctx().mask;
            },
            get log() {
              return ctx().log;
            },
            get config() {
              return ctx().config;
            },
          }),
          ['plan', 'collect'],
          'egress',
        ),
      ),
      reaper: hasMethods<Reaper>(factoryOf(reaper, E.reaper.factory, E.reaper.path)(ctx), ['sweep'], 'reaper'),
    } satisfies ServiceParts;
  };
}

// ---- v1.x wave 1 (plan-v1.x §3, §5; inv-X-2): the optional modules, loaded only when switched on ----

/** A running accept page (ACC): its public origin, the hand-over link of a key, and its close. */
export interface AcceptPage {
  readonly origin: string;
  readonly address: { host: string; port: number };
  /** `<origin>/accept/<key>`: the origin and the key, nothing else (ACC-3). */
  link(key: string): string;
  close(): Promise<void>;
}

/** Test seams for the accept page: the identity provider's origins, a fetch, the listen port, the clock. */
export interface AcceptPageOptions {
  idp?: { webBaseUrl: string; apiBaseUrl: string };
  fetch?: typeof fetch;
  port?: number;
  now?: () => number;
}

/**
 * v1.x ACC: binds the accept page when `DeployConfig.accept` is set (null: off, nothing imported or
 * bound; inv-X-1, X-2). `@asf/accept-screen` is loaded here by a dynamic import only. A present but
 * wrong block (an origin that is not https or loopback http, a registry entry that is missing, of
 * another kind or the factory App's) throws, naming `accept` (X-4).
 */
export async function startAcceptPage(
  ctx: ServiceContext,
  o: AcceptPageOptions = {},
  chat: import('@asf/accept-screen').ChatPagesPort | null = null,
): Promise<AcceptPage | null> {
  const accept = ctx.config.deploy?.accept;
  if (!accept) return null;
  const { acceptBackendFor, acceptIdentityFor } = await import('./accept/index.js');
  const identity = await acceptIdentityFor(ctx.config.deploy);
  const mod = await import('@asf/accept-screen');
  const options = mod.resolveAcceptScreen(accept, {
    credential: (name) => (identity && name === accept.oauthClient ? identity : null),
    factoryClientId: ctx.config.githubApp.clientId,
    owner: { id: ctx.config.owner.id, login: ctx.config.owner.login },
    backend: acceptBackendFor(ctx),
    // v1.x CHT (wave 2): the link page and the install, only while the chat door is on.
    ...(chat ? { chat } : {}),
    ...(o.idp ? { idp: o.idp } : {}),
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.now ? { now: o.now } : {}),
    log: (event, fields = {}) => ctx.log.info(event, fields),
  });
  if (!options) return null;
  const running = await mod.startAcceptScreen(
    o.port === undefined ? options : { ...options, listen: { ...options.listen, port: o.port } },
  );
  return {
    origin: options.origin,
    address: running.address,
    link: (key) => mod.acceptLink(options.origin, key),
    close: () => running.close(),
  };
}

/**
 * v1.x ASK: the `ask` action. Each call reads the switch: the applied locked core pack must hold
 * `core:answer`, and the host must not say no (`deploy.ask: false`); else `not-enabled`. Null: the
 * store has no ask port (the `ask_log` table), so nothing is served.
 */
export async function askServingFor(
  ctx: ServiceContext,
  asks: AskStore | undefined,
): Promise<import('./ask/index.js').AskServing | null> {
  if (!asks) return null;
  const mod = await import('@asf/ask');
  const { askerOf, askRunnerFor } = await import('./ask/index.js');
  // The applied locked pack's (`source` set); the built-in fallback never switches `ask` on.
  const askSwitch = () =>
    mod.askSwitch({
      deployAsk: ctx.config.deploy?.ask,
      packAgents: ctx.pack.source !== null && ctx.pack.agents.answer ? ['answer'] : [],
    });
  const ask = mod.createAsk({
    askSwitch,
    config: () => {
      const c = ctx.factory.current();
      if (!c) throw new DeployWiringError('ask: no applied configuration');
      return {
        controlRepo: ctx.config.controlRepo,
        apps: Object.fromEntries(Object.entries(c.apps).map(([name, a]) => [name, { repo: a.repo }])),
        // v1.x MAP (fix round `fix-map-cur`, correctness review w23 finding 3): an app root's
        // `context/` is mounted (the repo's context-review scope), and deny is read under every
        // app root as well. MAP off: the static scope and the list as written (unchanged).
        deny: denyForAllRepos(c),
        contextScope: (repo: { owner: string; name: string }) => contextReviewScopeOf(c, repo),
      };
    },
    forge: ctx.forge,
    store: asks,
    runner: askRunnerFor(ctx, asks),
    now: () => ctx.clock.now(),
    // Numbers and codes only (`ask.answered`, `ask.refused`); never the question.
    log: (e) => {
      void ctx.store
        .appendLog({
          event: e.event,
          data: e.data,
          workItemId: null,
          runId: null,
          stepId: null,
          decision: e.event === 'ask.answered' ? 'ok' : 'refused',
          reason: null,
          actor: 'service',
        } as Parameters<ServiceContext['store']['appendLog']>[0])
        .catch(() => ctx.log.error('ask.log_failed', { event: e.event }));
    },
  });
  return {
    on: () => askSwitch().on,
    ask: async (input, caller, user) => ask.ask(input, await askerOf(ctx, caller, user)),
    expire: () => ask.expire(),
  };
}

// ---- v1.x PRS (wave 3; plan-v1.x §4 "PRS"; inv-X-2): the redactor in front of triage ----

/** What the redactor wiring logs to (codes and numbers only). */
export interface RedactorWiringOptions {
  readonly log: Pick<ServiceContext['log'], 'info' | 'warn'>;
}

/**
 * v1.x PRS: the Presidio redactor when `DeployConfig.redactor` is set (null: off, nothing imported,
 * triage reads the masked text as v0.8; inv-X-1, X-2). `@asf/redactor-presidio` is loaded here by
 * a dynamic import only. A present but wrong block refuses the start, naming `redactor` (X-4):
 * one with no `request.text` field (the field triage asks for), one whose `maxChars` is below the
 * triage text cap (a long item would wait for ever), an invalid config, or an Analyzer that does
 * not pass its start-up check (down, or an allow-listed entity it cannot find). Each call is
 * logged with codes and numbers only (PRS-3: never text).
 */
export async function redactorFor(
  deploy: DeployConfig | undefined,
  o: RedactorWiringOptions,
): Promise<import('@asf/api').Redactor | null> {
  const config = deploy?.redactor;
  if (config === undefined) return null;
  const { TRIAGE_REDACT_FIELD } = await import('./intake/triage.js');
  const { TRIAGE_TEXT_MAX } = await import('./items/text.js');
  if (!config.fields[TRIAGE_REDACT_FIELD]) {
    throw new DeployWiringError(`redactor presidio: fields.${TRIAGE_REDACT_FIELD} is required (triage reads it)`);
  }
  const mod = await import('@asf/redactor-presidio');
  if ((config.maxChars ?? mod.DEFAULT_MAX_CHARS) < TRIAGE_TEXT_MAX) {
    throw new DeployWiringError(
      `redactor presidio: maxChars must be at least ${TRIAGE_TEXT_MAX} (the triage text cap)`,
    );
  }
  let redactor: InstanceType<typeof mod.PresidioRedactor>;
  try {
    redactor = new mod.PresidioRedactor(config, {
      onEvent: (e) => {
        const fields = {
          redactor: e.redactor,
          field: e.field,
          ok: e.ok,
          ...(e.reason ? { reason: e.reason } : {}),
          spans: e.spans,
          ms: e.ms,
        };
        if (e.ok) o.log.info('redactor.call', fields);
        else o.log.warn('redactor.call', fields);
      },
    });
  } catch (e) {
    throw new DeployWiringError(e instanceof Error ? e.message : 'redactor presidio: invalid config');
  }
  const check = await redactor.check();
  if (!check.ok) {
    const what = check.entity ? ` (${check.entity}${check.language ? `, ${check.language}` : ''})` : '';
    throw new DeployWiringError(
      `redactor presidio: the ${check.service} start-up check failed: ${check.reason}${what}`,
    );
  }
  return redactor;
}
// ---- end v1.x PRS ----

// ---- v1.x wave 2 (plan-v1.x §4 "CHT"; inv-X-1, X-2, X-4): the team chat door ----

/** Test seams for the team chat door: Slack's Web API (a fake) and its authorize URL. */
export interface ChatServingOptions {
  web?: import('@asf/chat-team').SlackWeb;
  authorizeUrl?: string;
  now?: () => number;
}

/** What the service serves while `DeployConfig.chat` is set. */
export interface ChatServing {
  workspace: string;
  /** The `slack` door's link actions (optional actions). */
  optional: Pick<import('./http.js').OptionalActionHandlers, 'chatWhoami' | 'chatLinkCode' | 'chatUnlink'>;
  /** The person-scoped team routes (`TEAM_CHAT_ACTIONS`). */
  team: import('./http.js').TeamChatRouteOptions;
  /** The link page and the install on the accept page. */
  pages: import('@asf/accept-screen').ChatPagesPort;
}

/**
 * v1.x CHT: the team chat door's service half when `DeployConfig.chat` is set (null: off, nothing
 * imported, bound or listed; inv-X-1, X-2). `@asf/chat-team` is loaded here by a dynamic import
 * only. A present but wrong block (no `accept`, a registry name missing or of another kind, two
 * names for one entry), or a store with no link port, throws, naming `chat door` (X-4).
 */
export async function chatServingFor(
  ctx: ServiceContext,
  links: import('@asf/api').LinkStore | undefined,
  o: ChatServingOptions = {},
): Promise<ChatServing | null> {
  const raw = ctx.config.deploy?.chat;
  if (raw === undefined) return null;
  const mod = await import('@asf/chat-team');
  const registry = ctx.config.deploy?.credentials ?? [];
  const entry = (name: string) => registry.find((c) => c.name === name);
  const resolve = () =>
    mod.resolveChat(raw, {
      accept: ctx.config.deploy?.accept,
      credentialKind: (name) => {
        const e = entry(name);
        return e ? (e.kind ?? 'run') : null;
      },
      // Decision 65: the factory's code (`factory.yaml` `chat.history`), read again at each use.
      history: chatHistoryOn(ctx.factory.current()),
    });
  const chat = resolve();
  if (!chat) return null;
  if (!links) throw new DeployWiringError('chat door: the store has no link port (the chat_links table)');
  const people = await import('./people/chat-link.js');
  const oauth = entry(chat.install.oauthClient);
  if (oauth?.kind !== 'slack-oauth-client' || !('clientId' in oauth)) {
    throw new DeployWiringError('chat door: install.oauthClient is not a slack-oauth-client entry');
  }
  let clientSecret: string;
  try {
    clientSecret = await readCredentialFile(oauth.file);
  } catch {
    throw new DeployWiringError('chat door: install.oauthClient: the client secret file is not readable');
  }
  const web = o.web ?? mod.createSlackWeb();
  const log = (line: string) => ctx.log.info('chat.event', { line: line.slice(0, 80) });
  const logins = new people.LinkedLogins();
  // The "now linked" DM (defence in depth; CHT-2's control is the code and the confirm): the bot
  // token is read when a link is made, so an install after start is used; no token, no notice.
  const notify = async (ref: { workspace: string; user: string }, forgeLogin: string) => {
    const bot = entry(chat.install.botToken);
    if (!bot) return;
    try {
      const botToken = await readCredentialFile(bot.file);
      if (!botToken.startsWith('xoxb-')) return;
      await mod.linkedNotifier(mod.createSlackPoster({ web, botToken, log }))(ref, forgeLogin);
    } catch {
      log('link notice not sent');
    }
  };
  const book = new mod.ChatLinks({
    workspace: chat.workspace,
    store: links,
    personOf: people.personOfFor(ctx),
    isMember: people.isMemberFor(ctx),
    notify,
    log,
    ...(o.now ? { now: o.now } : {}),
  });
  // The install's scopes follow `chat.history` as applied when the owner installs (decision 65).
  const installChat = {
    ...chat,
    get scopes() {
      return resolve()?.scopes ?? chat.scopes;
    },
  };
  const install = new mod.SlackInstall({
    chat: installChat,
    client: { clientId: oauth.clientId, clientSecret },
    web,
    sink: { write: (name, value) => writeBotToken(entry(name), value) },
    ownerForgeId: ctx.config.owner.id,
    ...(o.authorizeUrl ? { authorizeUrl: o.authorizeUrl } : {}),
    ...(o.now ? { now: o.now } : {}),
    log,
  });
  const actions = people.linkActionsFor(book, chat.workspace);
  const routes = people.teamRoutesFor(ctx, book, logins);
  // GH-115 part 5: the owner's chat decisions, bound with the team routes (team token only).
  const decide = await import('./intake/chat-decision.js');
  const as = (p: { person: string; forgeId: number }, chatUser: string) => ({ ...p, chatUser });
  return {
    workspace: chat.workspace,
    optional: {
      chatWhoami: (input) => actions.chatWhoami(input),
      chatLinkCode: (input) => actions.chatLinkCode(input),
      chatUnlink: (input) => actions.chatUnlink(input),
    },
    team: {
      resolve: (chatUser) => routes.resolve(chatUser),
      userOf: (p) => routes.userOf(p),
      soleApp: () => {
        const c = ctx.factory.current();
        const apps = c ? Object.keys(c.apps) : [];
        return apps.length === 1 ? (apps[0] ?? null) : null;
      },
      status: (p, i) => routes.status(p, i),
      needsYou: (p) => routes.needsYou(p),
      decisions: {
        decisionDoor: (p, i) => decide.chatDecisionDoor(ctx, as(p, i.chatUser)),
        accept: (p, i) => decide.chatAccept(ctx, as(p, i.chatUser), i),
        adjust: (p, i) => decide.chatAdjust(ctx, as(p, i.chatUser), i),
        confirm: (p, i) => decide.chatConfirm(ctx, as(p, i.chatUser), i),
        cancel: (p, i) => decide.chatCancel(ctx, as(p, i.chatUser), i),
        answer: (p, i) => decide.chatAnswer(ctx, as(p, i.chatUser), i),
      },
    },
    pages: {
      linkGet: (s) => mod.handleLinkGet(s),
      linkPost: (s, form) => mod.handleLinkPost(book, s, form),
      installStart: (s) => install.start(s),
      async installFinish(s, query, cookie) {
        const r = await install.finish(s, query, cookie);
        return r.ok ? { ok: true } : { ok: false, reason: r.reason };
      },
      signedIn: (u) => logins.remember(u),
    },
  };
}

/** The install's one output: the bot token into the file its `slack-bot-token` entry names (0600, replaced whole). */
async function writeBotToken(bot: DeployCredential | undefined, value: string): Promise<void> {
  if (bot?.kind !== 'slack-bot-token') throw new Error('no slack-bot-token entry');
  const tmp = `${bot.file}.${process.pid}.tmp`;
  await writeFile(tmp, `${value}\n`, { mode: 0o600, flag: 'wx' });
  await renameFile(tmp, bot.file);
}
// ---- end v1.x wave 2 CHT ----

/**
 * plan-ofs WP7c: the applied tree's format. The context's `factory` is the service's `FactoryConfig`
 * (`apply.ts`), typed as `AppliedConfig`; one without `format()` (a test's) is legacy.
 */
function appliedFormatOf(f: AppliedConfig): FactoryFormat {
  const read = (f as { format?: () => FactoryFormat }).format;
  return typeof read === 'function' ? read.call(f) : 'legacy';
}
