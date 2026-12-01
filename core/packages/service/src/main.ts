// `startService` (plan §4: the only entry) and the process entry point (`pnpm --filter
// @asf/service start`). Start-up order: config → Postgres check → context and modules → routes
// complete → apply `.factory/` (with its locked pack, v0.3 §3.5) → module start (the crash sweep
// first, then the run module's start-up: v0.3 §3.3) → MCP door (run tokens; with `oauth`, owner
// sessions calling the catalogue through the invoker) → VM and pin probe → loopback API → loop. Postgres down, a module missing or a route without a handler refuses to
// start; a bad `.factory/`, a VM that does not answer or a wrong pin start the service anyway and
// show in `status` (runs then fail their own start checks: fail visible, never run unchecked).
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  type ActionInput,
  type ActionName,
  type ActionOutput,
  type CorePack,
  DEFAULT_PORTS,
  type DoorAuthOutcome,
  type InvokeCaller,
  LOOPBACK_HOST,
  MCP_PATH,
  type McpDoor,
  mask,
  ownerActor,
  S3_DEFAULT_MCP_AUTH_MODE,
  type SpecApi,
  type Store,
} from '@asf/api';
import { startMcpDoor } from '@asf/mcp';
import { corePack } from '@asf/pack-core';
import { ForgeError, noopTelemetry, systemClock } from '@asf/seams';
import { loadPackOrThrow, loadWithPack, spec as specApi, validateFactory } from '@asf/spec';
import { openStore } from '@asf/store';
import {
  type ApplyPackSource,
  configAction,
  createAppliedConfig,
  type FactoryConfig,
  type PackPolicyLoads,
} from './apply.js';
import {
  defaultServiceConfigPath,
  loadServiceConfig,
  parseServiceConfig,
  readApiToken,
  readSlackApiToken,
} from './config.js';
import {
  type Module,
  type PackSource,
  type RunningService,
  type ServiceAdapters,
  type ServiceConfig,
  type ServiceContext,
  type ServiceLogger,
} from './context.js';
import { createHealth, type HealthProbe } from './health.js';
import { createHttpApi, type HttpApi } from './http.js';
import { createLoop, type Loop, orderModules, type ServiceParts, type ServicePartsFactory } from './loop.js';
import { createPackSource } from './packs/index.js';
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
  /**
   * For tests: a fixed pack instead of the applied locked one. Without it `ctx.pack` is the pack
   * of the applied version, or (no lock applied yet) the built-in one for triage and the session
   * kit only: every run step needs the locked pack (start check `lock`, the executor).
   */
  pack?: CorePack;
  /** For tests: the pack source (default: `createPackSource` over the forge, with `loadPack`). */
  packSource?: ApplyPackSource & PackSource;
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

/**
 * v0.3 §3.6: the MCP door's owner sessions. With `oauth` in `service.yaml`: tokens checked with
 * `Forge.verifyUserSession` against the owner's ID, the catalogue through the invoker, the
 * protected-resource metadata naming the issuer. Without it the door takes run tokens only.
 */
export function mcpOAuthOptions(
  config: ServiceConfig,
  adapters: Pick<ServiceAdapters, 'forge'>,
  ctx: Pick<ServiceContext, 'invoker'>,
  onAuth: (outcome: DoorAuthOutcome) => void,
): Partial<Parameters<typeof startMcpDoor>[0]> {
  if (!config.oauth) return { onAuth };
  const port = config.ports.mcp || DEFAULT_PORTS.mcp;
  return {
    verifyUser: async (token) => {
      try {
        return await adapters.forge.verifyUserSession(token);
      } catch (e) {
        // The door reads `unavailable`/`rate-limited` from the code; everything else is a bad token.
        if (e instanceof ForgeError) throw e;
        throw new ForgeError('bad-token', 'the token could not be verified');
      }
    },
    ownerId: config.owner.id,
    invoke: ctx.invoker,
    oauth: {
      issuer: config.oauth.issuer,
      resource: `http://${LOOPBACK_HOST}:${port}${MCP_PATH}`,
      clientId: config.oauth.clientId,
      mode: config.oauth.mode ?? config.spikeS3?.mcpAuthMode ?? S3_DEFAULT_MCP_AUTH_MODE,
    },
    onAuth,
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
    // v0.3 §3.5: the locked pack, fetched at its commit, hashed and loaded from files only.
    const packSource =
      options.packSource ??
      createPackSource({
        forge: adapters.forge,
        treeHash: (e) => spec.treeHash(e),
        loadPack: loadPackOrThrow,
        ...(config.packCacheDir ? { cacheDir: config.packCacheDir } : {}),
      });
    const packPolicies: PackPolicyLoads = {
      preview: (i) => {
        const r = validateFactory(i.files, { commit: i.commit, controlRepo: i.controlRepo });
        return r.problems.length === 0 && r.config ? { ok: true, config: r.config } : { ok: false, problems: r.problems };
      },
      withPack: (i) => loadWithPack(i),
    };
    const factory = createAppliedConfig({
      controlRepo: config.controlRepo,
      forge: adapters.forge,
      spec,
      store,
      log,
      packSource,
      packPolicies,
    });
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
    // The invoker is the HTTP API's handlers, in-process (built below, before any door calls it).
    let http: HttpApi | null = null;
    const ctx: ServiceContext = Object.freeze({
      config,
      store,
      forge: adapters.forge,
      sandbox: adapters.sandbox,
      harness: adapters.harness,
      route: adapters.route,
      telemetry: adapters.telemetry ?? noopTelemetry,
      spec,
      // v0.3 §3.5: the applied version's locked pack; before any applies, the built-in pack serves
      // triage and the session kit only (runs fail start check `lock` without a locked pack).
      get pack() {
        return options.pack ?? factory.pack() ?? corePack;
      },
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
      // v0.3: packs, the crash sweep, parked runs, the control publisher, Program children.
      packSource,
      get recovery() {
        return wired((p) => p.recovery);
      },
      get parked() {
        return wired((p) => p.parked);
      },
      get controlPublisher() {
        return wired((p) => p.controlPublisher);
      },
      get programs() {
        return wired((p) => p.programs);
      },
      // The catalogue's handlers in-process (§5 `ActionInvoker`); `accept` only from `cli`.
      invoker: {
        call<N extends ActionName>(n: N, input: ActionInput<N>, caller: InvokeCaller): Promise<ActionOutput<N>> {
          if (!http) return Promise.reject(new Error('the invoker is not wired yet'));
          return http.invoker.call(n, input, caller);
        },
      },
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
    const modules = orderModules([core, ...parts.modules]);

    const api: HttpApi = createHttpApi({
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
    http = api;
    cleanups.push(() => api.close());
    try {
      for (const m of modules) m.register(ctx, api.forModule(m.name));
    } catch (e) {
      throw new ServiceStartError('routes', e instanceof Error ? e.message : 'route registration failed');
    }
    const missing = api.missing();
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

    // `door.auth` (invariant 27): every refusal is a run-log row; an owner session at most once a
    // minute (one sign-in makes many requests). Never the token or a non-owner's identity.
    let lastOkLogged = Number.NEGATIVE_INFINITY;
    const doorAuth = (outcome: DoorAuthOutcome): void => {
      const t = clock.now().getTime();
      if (outcome === 'ok') {
        if (t - lastOkLogged < 60_000) return;
        lastOkLogged = t;
      }
      void store
        .appendLog({
          event: 'door.auth',
          data: { door: 'mcp', outcome },
          workItemId: null,
          runId: null,
          stepId: null,
          decision: outcome === 'ok' ? 'ok' : 'refused',
          reason: null,
          actor: outcome === 'ok' ? ownerActor(config.owner.id, 'mcp') : 'service',
        })
        .catch(() => log.error('door.auth_log_failed'));
    };

    // The MCP door before the probe: the VM's `exec` forwards its port.
    let mcp: McpDoor;
    try {
      mcp = await startMcpDoor({
        host: LOOPBACK_HOST,
        port: config.ports.mcp,
        apiToken,
        source: ctx.stepInputs,
        now: () => clock.now(),
        ...mcpOAuthOptions(config, adapters, ctx, (outcome) => doorAuth(outcome)),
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
      apiUrl = await api.listen(config.ports.api);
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
