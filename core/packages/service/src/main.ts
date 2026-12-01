// `startService` (plan §4: the only entry) and the process entry point (`pnpm --filter
// @asf/service start`). Start-up order: config → Postgres check → context and modules → routes
// complete → apply `.factory/` → module start (restart recovery) → MCP door → VM and pin probe →
// loopback API → loop. Postgres down, a module missing or a route without a handler refuses to
// start; a bad `.factory/`, a VM that does not answer or a wrong pin start the service anyway and
// show in `status` (runs then fail their own start checks: fail visible, never run unchecked).
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  type CorePack,
  DEFAULT_PORTS,
  LOOPBACK_HOST,
  MCP_PATH,
  type McpDoor,
  mask,
  type SpecApi,
  type Store,
} from '@asf/api';
import { startMcpDoor } from '@asf/mcp';
import { corePack } from '@asf/pack-core';
import { noopTelemetry, systemClock } from '@asf/seams';
import { spec as specApi } from '@asf/spec';
import { openStore } from '@asf/store';
import { configAction, createAppliedConfig, type FactoryConfig } from './apply.js';
import {
  defaultServiceConfigPath,
  loadServiceConfig,
  parseServiceConfig,
  readApiToken,
  readSlackApiToken,
} from './config.js';
import {
  type Module,
  notWiredFullLineParts,
  type RunningService,
  type ServiceAdapters,
  type ServiceConfig,
  type ServiceContext,
  type ServiceLogger,
} from './context.js';
import { createHealth, type HealthProbe } from './health.js';
import { createHttpApi, type HttpApi } from './http.js';
import { createLoop, type Loop, orderModules, type ServiceParts, type ServicePartsFactory } from './loop.js';
import { onboardModule } from './onboard/index.js';
import { createAdapters, defaultServiceParts } from './wiring.js';

export class ServiceStartError extends Error {
  override readonly name = 'ServiceStartError';
  constructor(
    readonly code: 'config' | 'postgres' | 'modules' | 'routes' | 'listen',
    message: string,
  ) {
    super(message);
  }
}

export interface StartOptions {
  /** The modules and implementations (default: WP-11..14 and the v0.2 session parts, through `wiring.ts`). */
  parts?: ServicePartsFactory;
  /** `auto: false` leaves the loop to `RunningService.tick()` (tests). */
  loop?: { auto?: boolean; intervalMs?: number };
  /** How often the loop re-reads the protected head (default 60 s). */
  applyEveryMs?: number;
  /** For tests: the session lane's poll interval in seconds (0: every loop tick), past the config's 30 s floor. */
  sessionPollSeconds?: number;
  /** How often the loop runs the VM, pin and CI probe (default 10 min). */
  probeEveryMs?: number;
  log?: ServiceLogger;
  /** For tests: an open store instead of `config.postgres.url` (not closed by `stop`). */
  store?: Store;
  spec?: SpecApi;
  pack?: CorePack;
}

export const DEFAULT_APPLY_EVERY_MS = 60_000;
export const DEFAULT_PROBE_EVERY_MS = 10 * 60_000;

/** JSON lines on stdout: event codes, IDs and numbers only (invariant 15); strings masked anyway. */
export function jsonLogger(write: (line: string) => void = (l) => process.stdout.write(l)): ServiceLogger {
  const emit = (level: string, event: string, fields?: Record<string, string | number | boolean | null>) => {
    const safe: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(fields ?? {})) safe[k] = typeof v === 'string' ? mask(v).slice(0, 200) : v;
    write(`${JSON.stringify({ at: new Date().toISOString(), level, event, ...safe })}\n`);
  };
  return {
    info: (e, f) => emit('info', e, f),
    warn: (e, f) => emit('warn', e, f),
    error: (e, f) => emit('error', e, f),
  };
}

function mcpUrlFor(port: number): string {
  return `http://${LOOPBACK_HOST}:${port || DEFAULT_PORTS.mcp}${MCP_PATH}`;
}

/** Core: the `config` action, and in the loop the protected-head apply and the health probe. */
function coreModule(
  factory: FactoryConfig,
  health: HealthProbe,
  mcpUrl: () => string,
  now: () => Date,
  every: { applyMs: number; probeMs: number },
): Module {
  // Start-up applies and probes right after this; the loop repeats each once its interval passes.
  let lastApply = now().getTime();
  let lastProbe = lastApply;
  return {
    name: 'core',
    register(ctx, http) {
      http.handle('config', (input) => configAction(ctx, mcpUrl(), input));
    },
    async tick(ctx) {
      const t = now().getTime();
      if (t - lastApply >= every.applyMs) {
        lastApply = t;
        try {
          await factory.refresh();
        } catch (e) {
          ctx.log.warn('config.refresh_failed', { error: e instanceof Error ? e.name : 'unknown' });
        }
      }
      if (t - lastProbe >= every.probeMs) {
        lastProbe = t;
        await health.probe();
      }
    },
  };
}

async function checkPostgres(store: Store): Promise<void> {
  try {
    await store.ping();
    // The schema is migrated: the singleton row exists and the service role can read it.
    await store.getFactoryState();
  } catch {
    throw new ServiceStartError('postgres', 'Postgres is not reachable or not migrated');
  }
}

/** The only entry (plan §4). `main.ts` passes real adapters, tests pass the seams fakes. */
export async function startService(
  configIn: ServiceConfig,
  adapters: ServiceAdapters,
  options: StartOptions = {},
): Promise<RunningService> {
  let config: ServiceConfig;
  try {
    config = parseServiceConfig(configIn);
  } catch (e) {
    throw new ServiceStartError('config', e instanceof Error ? e.message : 'service config invalid');
  }
  // Tests drive the loop tick by tick; the config file cannot go below 30 s (review M3).
  if (options.sessionPollSeconds !== undefined) config = { ...config, sessionPollSeconds: options.sessionPollSeconds };
  const log = options.log ?? jsonLogger();
  const clock = adapters.clock ?? systemClock;
  const apiToken = adapters.apiToken ?? (await readApiToken(config.apiTokenPath));
  // The Slack door's own token (review m2): the API tells doors apart by token, not by header.
  const slackApiToken =
    adapters.slackApiToken !== undefined ? adapters.slackApiToken : await readSlackApiToken(config.slackApiTokenPath);
  const cleanups: (() => Promise<void>)[] = [];
  const cleanup = async () => {
    for (const c of cleanups.reverse()) await c().catch(() => undefined);
  };

  try {
    let store: Store;
    if (options.store) store = options.store;
    else {
      try {
        store = await openStore({ databaseUrl: config.postgres.url });
      } catch {
        throw new ServiceStartError('postgres', 'Postgres is not reachable or the login is not the service role');
      }
      const opened = store;
      cleanups.push(() => opened.close());
    }
    await checkPostgres(store);

    const spec = options.spec ?? specApi;
    const factory = createAppliedConfig({ controlRepo: config.controlRepo, forge: adapters.forge, spec, store, log });
    let parts: ServiceParts | null = null;
    const wired = <T>(pick: (p: ServiceParts) => T): T => {
      if (!parts) throw new Error('service parts are not wired yet');
      return pick(parts);
    };
    const health = createHealth({
      config,
      store,
      sandbox: adapters.sandbox,
      harness: adapters.harness,
      gates: () => wired((p) => p.gates),
      factory,
      log,
      now: () => clock.now(),
    });

    // The configured port until the MCP door listens; then the door's bound address.
    let mcpUrl = mcpUrlFor(config.ports.mcp);
    const ctx: ServiceContext = Object.freeze({
      config,
      store,
      forge: adapters.forge,
      sandbox: adapters.sandbox,
      harness: adapters.harness,
      route: adapters.route,
      telemetry: adapters.telemetry ?? noopTelemetry,
      spec,
      pack: options.pack ?? corePack,
      clock,
      mask,
      factory,
      hostEnv: Object.freeze({ ...(adapters.hostEnv ?? process.env) }),
      log,
      health,
      get steps() {
        return wired((p) => p.steps);
      },
      get publisher() {
        return wired((p) => p.publisher);
      },
      get control() {
        return wired((p) => p.control);
      },
      get gates() {
        return wired((p) => p.gates);
      },
      get stepInputs() {
        return wired((p) => p.stepInputs);
      },
      // v0.2: the session lane's parts (V2-4) and the shared Reviewer (V2-5), wired like the others.
      get sessionLane() {
        return wired((p) => p.sessionLane);
      },
      get handover() {
        return wired((p) => p.handover);
      },
      get reviewer() {
        return wired((p) => p.reviewer);
      },
      mcpUrl: () => mcpUrl,
      // V3-0 placeholder (wave A): V3-15 wires the six v0.3 parts (packs, recovery, parked runs,
      // the control publisher, Program children, the action invoker). Until then each rejects.
      ...notWiredFullLineParts(),
    });

    try {
      parts = await (options.parts ?? defaultServiceParts())(() => ctx);
    } catch (e) {
      throw new ServiceStartError('modules', e instanceof Error ? e.message : 'modules could not be wired');
    }

    const core = coreModule(
      factory,
      health,
      () => mcpUrl,
      () => clock.now(),
      {
        applyMs: options.applyEveryMs ?? DEFAULT_APPLY_EVERY_MS,
        probeMs: options.probeEveryMs ?? DEFAULT_PROBE_EVERY_MS,
      },
    );
    // V3-0 placeholder (wave A): the `onboard` action's module until V3-15 wires V3-14's.
    const withOnboard = parts.modules.some((m) => m.name === 'onboard') ? [] : [onboardModule];
    const modules = orderModules([core, ...withOnboard, ...parts.modules]);

    const http: HttpApi = createHttpApi({
      apiToken,
      slackApiToken,
      owner: config.owner,
      log,
      onDoorRefused: async (name, door) => {
        // Accept needs a forge session; the Slack door must never reach it (invariant 13, 17).
        if (name !== 'accept') return;
        await store.appendLog({
          event: 'brief.refused',
          data: { check: 'door' },
          workItemId: null,
          runId: null,
          stepId: null,
          decision: 'refused',
          reason: null,
          actor: `owner:${config.owner.id}@${door}`,
        });
      },
    });
    cleanups.push(() => http.close());
    try {
      for (const m of modules) m.register(ctx, http.forModule(m.name));
    } catch (e) {
      throw new ServiceStartError('routes', e instanceof Error ? e.message : 'route registration failed');
    }
    const missing = http.missing();
    if (missing.length > 0) throw new ServiceStartError('routes', `no handler for ${missing.join(', ')}`);

    if (config.extraUsageOffConfirmedAt === null) log.warn('startup.extra_usage_unconfirmed');
    try {
      const r = await factory.refresh();
      log.info('startup.config', { applied: r.applied, problems: r.problems.length });
    } catch (e) {
      log.warn('startup.config_unreadable', { error: e instanceof Error ? e.name : 'unknown' });
    }

    // Restart recovery and other start hooks, in module order. A VM that does not answer does
    // not get here (recovery goes on without it); a store that fails mid-recovery refuses the
    // start, typed, rather than run with live rows from before.
    for (const m of modules) {
      try {
        await m.start?.(ctx);
      } catch (e) {
        throw new ServiceStartError(
          'modules',
          `module ${m.name} could not start (${e instanceof Error ? e.name : 'unknown'})`,
        );
      }
    }

    // The MCP door before the probe: the VM's `exec` forwards its port.
    let mcp: McpDoor;
    try {
      mcp = await startMcpDoor({
        host: LOOPBACK_HOST,
        port: config.ports.mcp,
        apiToken,
        source: ctx.stepInputs,
        now: () => clock.now(),
      });
    } catch (e) {
      throw new ServiceStartError('listen', e instanceof Error ? e.message : 'the MCP door could not listen');
    }
    const door = mcp;
    cleanups.push(() => door.close());
    mcpUrl = mcp.url;

    await health.probe();
    const h = await health.report();
    log.info('startup.health', {
      postgres: h.postgres.status,
      vm: h.vm.status,
      harnessPin: h.harnessPin.status,
      config: h.config.status,
    });

    let apiUrl: string;
    try {
      apiUrl = await http.listen(config.ports.api);
    } catch (e) {
      throw new ServiceStartError('listen', e instanceof Error ? e.message : 'could not listen');
    }

    const activeLoop: Loop = createLoop(ctx, modules, log, { intervalMs: options.loop?.intervalMs });
    cleanups.push(() => activeLoop.stop());
    // Start-up just applied and probed; the loop does both again once their intervals pass.
    if (options.loop?.auto !== false) activeLoop.start();
    log.info('startup.listening', { api: apiUrl, mcp: mcpUrl });

    let stopped: Promise<void> | null = null;
    return {
      apiUrl,
      mcpUrl,
      ctx,
      tick: () => activeLoop.tick(),
      stop() {
        stopped ??= cleanup().then(() => log.info('service.stopped'));
        return stopped;
      },
    };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

/** `node dist/main.js [--config <path>]`: real config, real adapters. */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<RunningService> {
  const i = argv.indexOf('--config');
  const path = i >= 0 && argv[i + 1] ? (argv[i + 1] as string) : defaultServiceConfigPath();
  const config = await loadServiceConfig(path);
  const adapters = await createAdapters(config);
  const service = await startService(config, adapters);
  const shutdown = () => {
    void service.stop().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return service;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((e: unknown) => {
    const code = e instanceof Error && 'code' in e ? String((e as { code: unknown }).code) : 'unknown';
    // Fixed text and a code: config errors name fields and paths, never values or secrets.
    process.stderr.write(`asf service: start refused (${code}): ${e instanceof Error ? e.message : ''}\n`);
    process.exit(1);
  });
}
