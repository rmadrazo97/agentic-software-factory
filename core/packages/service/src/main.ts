// `startService` (plan §4: the only entry) and the process entry point (`pnpm --filter
// @asf/service start`). Start-up order: config → Postgres check → context and modules → routes
// complete → apply `.factory/` (with its locked pack, v0.3 §3.5) → module start (the crash sweep
// first, then the run module's start-up: v0.3 §3.3) → one retention sweep (v0.4 §3.4) and one
// raise expiry (v0.5 3.3) → MCP door (run tokens, with the `raise` tool for build and fix steps;
// with `oauth`, owner sessions calling the catalogue through the invoker) → VM and pin probe →
// loopback API → loop, and beside it the export, sweep, evidence and expiry timers.
// Postgres down, a module missing or a route without a handler refuses to start; a bad
// `.factory/`, a VM that does not answer or a wrong pin start the service anyway and show in
// `status` (runs then fail their own start checks: fail visible, never run unchecked).
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  type ActionInput,
  type ActionName,
  type ActionOutput,
  type Actor,
  type AskStore,
  type CorePack,
  DEFAULT_PORTS,
  type DoorAuthOutcome,
  type DoorKind,
  type FactoryFormat,
  type HostConfig,
  type HttpActionName,
  type InvokeCaller,
  LOOPBACK_HOST,
  MCP_PATH,
  type McpPublicOptions,
  mask,
  type PagedKeys,
  personActor,
  type RemoteMcpPolicy,
  remoteMcpPolicyOf,
  S3_DEFAULT_MCP_AUTH_MODE,
  type SpecApi,
  type Store,
  type VisualStore,
} from '@asf/api';
import * as heartbeatScript from '@asf/heartbeat';
import { type McpDoorHandle, startMcpDoor } from '@asf/mcp';
import { corePack } from '@asf/pack-core';
import { ForgeError, noopTelemetry, systemClock } from '@asf/seams';
import { loadAddOnPack, loadPackOrThrow, loadWithPack, spec as specApi, validateFactory } from '@asf/spec';
import { openStore, readAppliedSettings, readFactoryFormat, StoreFormatError } from '@asf/store';
import { createAccessView } from './access-view/index.js';
import { type AgentsCtx, type AgentsPackText, readAgents } from './agents/index.js';
import {
  type ApplyPackSource,
  configAction,
  createAppliedConfig,
  type FactoryConfig,
  type PackPolicyLoads,
} from './apply.js';
import {
  type AppliedSettings,
  defaultServiceConfigPath,
  HostMergeError,
  hostConfigPathBeside,
  loadHostConfig,
  loadStart,
  parseServiceConfig,
  readApiToken,
  readSlackApiToken,
} from './config.js';
import {
  type AppliedConfig,
  type Module,
  notWiredBudget,
  notWiredLaunchParts,
  notWiredSandboxParts,
  type PackSource,
  type RunningService,
  type ServiceAdapters,
  type ServiceConfig,
  type ServiceContext,
  type ServiceLogger,
} from './context.js';
import { listContextFiles, readContextFile } from './context-files/index.js';
import { checkCredentialRegistry } from './credentials/index.js';
import { createDoorAuthLog } from './door-auth-log.js';
import { AppDriftCache, operationsDriftRead } from './drift.js';
import { createHealth, createHealthz, type HealthProbe } from './health.js';
import { createHttpApi, type DoorAuthorization, type HttpApi, type OptionalActionHandlers } from './http.js';
import { roleReaderOf } from './intake/decision-role.js';
import { handleUndo } from './intake/undo.js';
import { privateTracker, routedTracker } from './items/index.js';
import type { People } from './launch-context.js';
// AU-17: the rule suggestions (optional action `learnSuggestions`).
import { learnOn, lessonsOf } from './learn/record.js';
import { ruleSuggestions } from './learn/suggest.js';
import {
  isLocalMode,
  localModeAppProblems,
  localModeRefusal,
  localModeStartProblems,
  localModeViewOf,
  logLocalMode,
} from './local-mode.js';
import {
  BUDGET_RETRY_AFTER_FAILED_START_MS,
  type BudgetTimerOptions,
  createBudgetTimer,
  createDefenceTimers,
  createLoop,
  createObserveTimers,
  createRaiseTimers,
  createReaperTimer,
  type DefenceTimerOptions,
  type Loop,
  type ObserveTimerOptions,
  orderModules,
  type RaiseTimerOptions,
  type ReaperTimerOptions,
  type ServiceParts,
  type ServicePartsFactory,
} from './loop.js';
import { createMachinesRead, type SlotStats } from './machines/index.js';
import { createOps, type DefencePageDeps, maliciousPageText, type OpsDeps, readOfferedImage } from './ops/index.js';
import { createPackSource } from './packs/index.js';
import { newProductSkillFiles } from './packs/new-product.js';
import { checkListen, createPeople } from './people/index.js';
import { createRoleGate } from './people/role-gate.js';
import { createRefusalThrottle, recordRoleRefusal } from './people/role-refusal.js';
import { READ_TOKEN_WAIT_MS, withinWait } from './people/token-checks.js';
import { whoamiAction } from './people/whoami-roles.js';
import { type PipelineCtx, readPipeline } from './pipeline/index.js';
import { checkGitVersion } from './publish/git-version.js'; // autonomy review fixes (C-L3)
import type { ReplayWiring } from './replay/index.js';
import { reviewCard } from './review/card.js';
import { createReviewSubmit } from './review/submit.js';
import { operationsServed, operationsView } from './run/operations-view.js';
import { slotsView } from './run/status.js';
import { createRunCallLog } from './run-call-log.js';
import { createSettingsPropose } from './settings/propose.js';
import { readSkillsCatalogue, type SkillsCatalogueCtx, type SkillsPackReader } from './skills-catalogue/index.js';
import { type ClockTick, scheduleProblems, schedulesOn, tickSchedules } from './triggers/clock.js';
import { purgeHookLedger } from './triggers/hooks.js';
import { type HooksListener, startHooks } from './triggers/listen.js';
import { ruleDashboard } from './triggers/verify.js';
import { itemExplain } from './visuals/explain.js'; // AU-20
import { itemVisuals } from './visuals/index.js'; // AU-19
import { type DepWatchAppReport, depWatchOn, runDepWatch, tickDepWatch } from './watch/index.js';
import {
  type AcceptPage,
  type AcceptPageOptions,
  askServingFor,
  type ChatServingOptions,
  chatServingFor,
  createAdapters,
  defaultServiceParts,
  defencePortsFor,
  OTLP_HEADERS_FILE_VAR,
  otlpEnvWithHeadersFile,
  redactorFor,
  startAcceptPage,
  startBudget,
  TelemetryConfigError,
  telemetryFromEnv,
} from './wiring.js';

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
  /**
   * plan-ofs WP6b (§7.2): loads `host.yaml` for an OFS apply (throws when missing or invalid). `main`
   * passes the file beside the service config. Absent: every OFS commit is refused `host-not-migrated`.
   */
  host?: () => Promise<HostConfig>;
  /** plan-ofs WP6b (§7.1a): the format and code half this process started on (`main` passes them). */
  startedWith?: { format: FactoryFormat; settings: AppliedSettings | null };
  /**
   * v0.4: the export tick and the hourly retention sweep, on their own timers apart from the loop
   * (3.1 step 2). `auto` defaults to the loop's; with `auto: false` tests call
   * `ctx.exporter.tick()` and `ctx.retention.sweep()` by hand. The start-up sweep always runs.
   */
  observe?: ObserveTimerOptions & { auto?: boolean };
  /** For tests: the `door.auth` coalescing window (default `DOOR_AUTH_WINDOW_MS`, review M1). */
  doorAuthWindowMs?: number;
  /**
   * For tests: the issuer the public MCP listener's metadata names (a loopback fake issuer). Default
   * `config.oauth.issuer`, which the config pins to GitHub's (`MCP_PUBLIC_ISSUER`) with `mcp.public`.
   * The bearer check is the forge's either way.
   */
  mcpPublicIssuer?: string;
  /**
   * v0.5: the evidence check and the daily expiry of agent-raised items, on their own timers
   * apart from the loop (3.2, 3.3). `auto` defaults to the loop's; with `auto: false` tests call
   * `ctx.raises.checkEvidence()` and `ctx.raises.sweep()` by hand. The start-up expiry always runs.
   */
  raise?: RaiseTimerOptions & { auto?: boolean };
  /**
   * v0.6: the reaper's sweep every two minutes (3.5), apart from the loop. `auto` defaults to the
   * loop's; with `auto: false` tests call `ctx.reaper.sweep()` by hand. The start-up sweep (the
   * `reaper` module, then the run module's) always runs.
   */
  reaper?: ReaperTimerOptions & { auto?: boolean };
  /**
   * v0.7: the budget's sweep (notices, the 14-day expiry, held runs released, the month reloaded)
   * every `BUDGET_SWEEP_EVERY_MS`, apart from the loop. `auto` defaults to the loop's; with
   * `auto: false` tests call `ctx.budget.sweep(now)` by hand. The start-up refresh always runs.
   */
  budget?: BudgetTimerOptions & { auto?: boolean };
  /**
   * v0.8 (3.1; request V8-11 §3): the operations parts, the session-hook socket and the minute tick
   * (the nightly dump, `patch.stale`, pages). `auto` defaults to the loop's; with `auto: false`
   * tests call `RunningService.ops.tick()` by hand and no socket is bound. The rest are tests'
   * fakes (the tools, the socket path, fetch, the environment).
   */
  ops?: { auto?: boolean } & Partial<Pick<OpsDeps, 'tools' | 'accessSocketPath' | 'fetch' | 'env' | 'access'>>;
  /** v0.8 (3.6): the replay grader's options (decision 61: the grader runs the locked pack's detect and baseline). */
  replay?: ReplayWiring;
  /**
   * v0.8 agentic defence (VS-6): the watch's daily timer and the hook ledger's purge (`auto`
   * defaults to the loop's; tests call `RunningService.defence.watch()` by hand), and the hooks
   * route's port (tests bind 0; default the hooks block's own).
   */
  defence?: DefenceTimerOptions & { auto?: boolean; hooksPort?: number };
  /**
   * v1.x ACC (wave 1): the accept page's test seams (the fake IdP's origins, a fetch, the port to
   * bind). The page is bound only while `DeployConfig.accept` is set.
   */
  accept?: AcceptPageOptions;
  /** v1.x CHT (wave 2): the team chat door's test seams (Slack's Web API). On only with `DeployConfig.chat`. */
  chat?: ChatServingOptions;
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
  consoleToken: boolean,
  switchLastOn: boolean,
): Module {
  // Start-up applies and probes right after this; the loop repeats each once its interval passes.
  let lastApply = now().getTime();
  let lastProbe = lastApply;
  return {
    name: 'core',
    register(ctx, http) {
      // The remembered switch is the console's to know (its reads must name a person); the CLI's sign-in
      // and reads stay as they are while nothing is applied.
      http.handle('config', (input, caller) =>
        configAction(ctx, mcpUrl(), input, consoleToken, switchLastOn && caller.door === 'console'),
      );
      // Inbox: who the caller is on this door, and what would pass now (and, with `access.fromGitHub`
      // on, their GitHub roles).
      http.handle('whoami', (input, caller) => whoamiAction(ctx, input, caller));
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

/** An MCP door's token check, as the HTTP doors' reads: GitHub hanging is an outage after a short wait. */
async function answeredInTime<T>(check: Promise<T>): Promise<T> {
  const r = await withinWait(check, READ_TOKEN_WAIT_MS);
  if (r === 'timeout') throw new ForgeError('unavailable', 'GitHub did not answer in time');
  return r;
}

/**
 * v0.3 §3.6: the MCP door's owner sessions. With `oauth` in `service.yaml`: tokens checked with
 * `Forge.verifyUserSession` against the owner's ID, the catalogue through the invoker, the
 * protected-resource metadata naming the issuer. Without it the door takes run tokens only.
 */
export function mcpOAuthOptions(
  config: ServiceConfig,
  adapters: Pick<ServiceAdapters, 'forge'>,
  ctx: Pick<ServiceContext, 'invoker'> & Partial<Pick<ServiceContext, 'factory'>>,
  onAuth: (outcome: DoorAuthOutcome) => void,
): Partial<Parameters<typeof startMcpDoor>[0]> {
  if (!config.oauth) return { onAuth };
  const port = config.ports.mcp || DEFAULT_PORTS.mcp;
  return {
    verifyUser: async (token) => {
      try {
        return await answeredInTime(adapters.forge.verifyUserSession(token));
      } catch (e) {
        // The door reads `unavailable`/`rate-limited` from the code; everything else is a bad token.
        if (e instanceof ForgeError) throw e;
        throw new ForgeError('bad-token', 'the token could not be verified');
      }
    },
    // The configured owner alone reaches the catalogue. v0.8's `policy.levels` let any verified forge
    // user in; sign-in plan item 9 removed them, and a person's MCP door with the GitHub roles is a
    // later decision (decision github-signin §10, "later").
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

/**
 * Remote MCP door (spec 3.1, 4, 5): the public listener's options, from `mcp.public`; absent, none
 * (no second port is bound). Its bearers are checked by the forge against the remote door App by
 * name (`verifyUserSession(t, { client: 'remote-door' })`: that client, no scope), on the door's own
 * cache and budget; the ID is compared with the owner's on every call. Its `door.auth` outcomes go
 * to `onAuth`, the public listener's own log. P6: `policy`, the applied local policy's `remoteMcp`
 * switches (read on every list and call); absent: the default, three read tools with fields only.
 */
export function mcpPublicOptions(
  config: ServiceConfig,
  adapters: Pick<ServiceAdapters, 'forge'>,
  onAuth: (outcome: DoorAuthOutcome) => void,
  issuer?: string,
  policy?: () => RemoteMcpPolicy,
): { public?: McpPublicOptions } {
  const pub = config.mcp?.public;
  if (!pub) return {};
  // `parseServiceConfig` refuses the block without `oauth` (GitHub's issuer, direct); checked again
  // here so no caller can start the listener on a config that skipped it.
  if (!config.oauth) throw new ServiceStartError('config', 'mcp.public needs oauth (a GitHub issuer, mode: direct)');
  const mode = config.oauth.mode ?? config.spikeS3?.mcpAuthMode ?? S3_DEFAULT_MCP_AUTH_MODE;
  if (mode !== 'direct') throw new ServiceStartError('config', 'mcp.public needs oauth mode: direct');
  return {
    public: {
      url: pub.url,
      port: pub.port,
      origins: [...pub.origins],
      issuer: issuer ?? config.oauth.issuer,
      verifyUser: async (token) => {
        try {
          return await answeredInTime(adapters.forge.verifyUserSession(token, { client: 'remote-door' }));
        } catch (e) {
          // A ForgeError passes through: `bad-token` only when GitHub refused the token (a 401 or a
          // failed check), `unavailable`/`rate-limited` for an outage or a rate limit (SA-2).
          if (e instanceof ForgeError) throw e;
          throw new ForgeError('bad-token', 'the token could not be verified');
        }
      },
      onAuth,
      ...(policy ? { policy } : {}),
    },
  };
}

/**
 * v0.8 (3.5, inv-78): the door's level check. With no applied configuration only the configured
 * owner acts (as v0.7: nobody else holds anything yet); otherwise `People.authorize` reads the
 * acting person's level from the forge now (decision 60: the owner Ship, the control repository's
 * writers Build, its readers Propose).
 */
export async function authorizeDoorCall(
  deps: { people: Pick<People, 'authorize'>; factory: Pick<AppliedConfig, 'current'>; ownerId: number },
  who: { forgeId: number; ownerToken: boolean },
  action: HttpActionName,
): Promise<DoorAuthorization> {
  if (!deps.factory.current()) {
    return who.forgeId === deps.ownerId ? { ok: true, person: null } : { ok: false, rule: 'level-unreadable' };
  }
  const a = await deps.people.authorize(who.forgeId, action);
  return a.ok ? { ok: true, person: a.person } : { ok: false, rule: a.rule };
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

/** VS-6: what the defence pages read: the run and item, the alert's rule, the rule's dashboard. */
function defencePagesOf(ctx: ServiceContext, pagedKeys: PagedKeys): DefencePageDeps {
  return {
    store: ctx.store,
    pagedKeys,
    alertRule: async (runId) => {
      const a = ctx.defence?.triggers ? await ctx.defence.triggers.alertOfRun(runId) : null;
      const { app, rule } = a?.fields ?? {};
      return typeof app === 'string' && typeof rule === 'string' ? { app, rule } : null;
    },
    dashboard: async (app, rule) => {
      const repo = ctx.factory.current()?.apps[app]?.repo;
      return repo ? ruleDashboard(ctx.forge, repo, rule) : null;
    },
  };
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
  // v0.4 §3.1 step 8: export is on only with a real adapter. Without one the exporter maps nothing
  // and the cursor follows the log, whatever the config says (never "on" into `noopTelemetry`).
  const telemetry = adapters.telemetry ?? noopTelemetry;
  const exportOn = config.telemetry?.enabled === true && telemetry !== noopTelemetry;
  config = {
    ...config,
    telemetry: { enabled: exportOn, environment: config.telemetry?.environment ?? config.environment },
  };
  const log = options.log ?? jsonLogger();
  const clock = adapters.clock ?? systemClock;
  // Decision 80: `deploy.mode: local` starts only inside decision 47's scope (never client work,
  // never a key route, the owner's own repos and tracker); say which protections are off. Cloud
  // mode (the default) is unchanged: wiring refuses it without `deploy.sandbox` (review M3).
  const localProblems = localModeStartProblems(config);
  if (localProblems.length > 0) throw new ServiceStartError('config', localModeRefusal(localProblems));
  if (isLocalMode(config)) logLocalMode(log);
  // v0.8 (inv-79; decision 7; request V8-9 §2): the credential registry before anything is wired. A
  // production entry, a duplicate, a file that is not this user's 0600 file or a value with a known
  // live prefix refuses the start; problems name the rule and the entry, never a value or a path.
  // v0.8 (3.1, 3.5): `deploy.listen` (a private address for the team's doors). The checks exist
  // (`people/listener.ts`) but the doors still bind loopback only and check the loopback `Host`: a
  // listen address is refused here, never silently ignored, until that is wired (V8-14 notes).
  if (config.deploy?.listen) {
    const rules = checkListen(config.deploy.listen);
    throw new ServiceStartError(
      'config',
      `deploy.listen: ${rules.length > 0 ? rules.join(', ') : 'a private listen address is not wired yet; the doors bind loopback only'}`,
    );
  }
  // v1.x TRG (wave 1; X-4): every cron line of `DeployConfig.schedules` parses, at most hourly.
  const schedulesWrong = scheduleProblems(config.deploy?.schedules);
  if (schedulesWrong.length > 0) throw new ServiceStartError('config', schedulesWrong.join(', '));
  const credentialProblems = await checkCredentialRegistry(config.deploy);
  if (credentialProblems.length > 0) {
    throw new ServiceStartError(
      'config',
      `deploy.credentials: ${credentialProblems.map((p) => `${p.rule} (${p.entry})`).join(', ')}`,
    );
  }
  const apiToken = adapters.apiToken ?? (await readApiToken(config.apiTokenPath));
  // The Slack door's own token (review m2): the API tells doors apart by token, not by header.
  const slackApiToken =
    adapters.slackApiToken !== undefined ? adapters.slackApiToken : await readSlackApiToken(config.slackApiTokenPath);
  // GH-115 part 2: the console server's own token (same rules as Slack's: absent file, no door).
  const consoleApiToken =
    adapters.consoleApiToken !== undefined
      ? adapters.consoleApiToken
      : await readSlackApiToken(config.consoleApiTokenPath);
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
    // v0.8 (3.5, call 4): every stored actor is an opaque ID. The configured owner's, made once here
    // (`person.created` on first use), is the actor of every door call; never the forge ID.
    let ownerPersonId: string;
    try {
      ownerPersonId = (await store.personId(config.owner.id)).id;
    } catch {
      throw new ServiceStartError('postgres', 'the owner could not be linked to an opaque ID');
    }
    const actorOf = (door: DoorKind): Actor => personActor(ownerPersonId, door);

    const spec = options.spec ?? specApi;
    // v0.3 §3.5: the locked pack, fetched at its commit, hashed and loaded from files only.
    const packSource =
      options.packSource ??
      createPackSource({
        forge: adapters.forge,
        treeHash: (e) => spec.treeHash(e),
        loadPack: loadPackOrThrow,
        // v0.8 agentic defence (VS-6): the pinned security pack of `alert` runs (text only).
        loadAddOn: (i) => loadAddOnPack('security', { files: i.files, lock: i.lock }),
        // v1.x NPR (wave 3 wiring): the pinned new-product pack of `spec` steps (text only).
        loadNewProductPack: (i) => ({
          pack: loadAddOnPack('new-product', { files: i.files, lock: i.lock }),
          files: newProductSkillFiles(i.files),
        }),
        // AU-19: the pinned visual pack of `triage` and `spec` steps (text only).
        loadVisualPack: (i) => loadAddOnPack('visual', { files: i.files, lock: i.lock }),
        ...(config.packCacheDir ? { cacheDir: config.packCacheDir } : {}),
      });
    const packPolicies: PackPolicyLoads = {
      preview: (i) => {
        const r = validateFactory(i.files, { commit: i.commit, controlRepo: i.controlRepo });
        return r.problems.length === 0 && r.config
          ? { ok: true, config: r.config }
          : { ok: false, problems: r.problems };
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
      // v0.8 (inv-79): an app's credential names must be in the deployment's registry.
      ...(config.deploy ? { deploy: config.deploy } : {}),
      // plan-ofs WP6b: read only for an OFS tree (a legacy tree never calls either).
      ...(options.host ? { host: options.host } : {}),
      ...(options.startedWith ? { startedWith: options.startedWith } : {}),
    });
    // v0.8 (3.5, inv-78), decision 60: the configured owner is Ship, the control repository's writers
    // Build, its readers Propose (read from the forge each time); with no applied config nobody acts.
    // Sign-in plan item 9: the host-team `policy.levels` are gone (GitHub's roles replace them); an
    // old config that still sets them leaves the configured owner alone acting (`ownerOnly`).
    const people = createPeople({
      forge: adapters.forge,
      store,
      builtIn: () => (factory.current() ? config.owner.id : null),
      ownerOnly: () => Boolean(factory.current()?.policy.levels),
      writersRepo: config.controlRepo,
      warn: (event) => log.warn(event),
    });
    const trackerRepo = config.deploy?.tracker?.repo;
    const controlTracker =
      adapters.tracker && trackerRepo
        ? privateTracker(adapters.tracker, {
            forge: adapters.forge,
            trackerRepo,
            appRepos: () => {
              const applied = factory.current();
              return applied ? Object.values(applied.apps).map((a) => a.repo) : null;
            },
            warn: (event) => log.warn(event),
          })
        : adapters.tracker;
    // AU-2 (plan-autonomy §3): app trackers route by key prefix and app; with none configured and
    // `tracker.updates` absent, every call reaches the control tracker unchanged (X-1).
    const appTracker = adapters.appTracker;
    const routed =
      controlTracker && appTracker && trackerRepo
        ? routedTracker({
            base: controlTracker,
            baseRepo: trackerRepo,
            config: () => factory.current(),
            make: appTracker,
            updatesOn: config.deploy?.tracker?.updates !== undefined,
            warn: (event, data) => log.warn(event, data),
            now: () => clock.now().getTime(),
          })
        : null;
    const tracker = routed ?? controlTracker;
    let parts: ServiceParts | null = null;
    const wired = <T>(pick: (p: ServiceParts) => T): T => {
      if (!parts) throw new Error('service parts are not wired yet');
      return pick(parts);
    };
    // v0.6: the run proxy and the harness hosts the deployment wired (`notWiredSandboxParts` fills
    // what it did not: no proxy refuses every step, no host fails the step closed).
    const notWired = notWiredSandboxParts();
    const launchNotWired = notWiredLaunchParts();
    const proxy = adapters.proxy ?? notWired.proxy;
    // v0.8 agentic defence (VS-6): each defence port only when its module is configured (off: none).
    const defence = defencePortsFor(config, store, adapters.defence, {
      sandbox: () => adapters.sandbox,
      proxy: () => proxy,
    });
    const harnessHosts = adapters.harnessHosts ?? notWired.harnessHosts;
    const health = createHealth({
      config,
      store,
      sandbox: adapters.sandbox,
      harness: adapters.harness,
      proxy,
      harnessHosts,
      gates: () => wired((p) => p.gates),
      factory,
      log,
      now: () => clock.now(),
      localMode: localModeViewOf(config),
      // AU-7: the PoC VM's toolchain manifest for `vmToolchains` (absent on any other adapter).
      ...vmToolchainsOf(adapters.sandbox),
      // Decision 93: each slot VM, probed in its own slot (local mode with more than one).
      ...slotVmsOf(adapters.sandbox, config.run?.maxLiveSteps ?? 1),
    });

    // The configured port until the MCP door listens; then the door's bound address.
    let mcpUrl = mcpUrlFor(config.ports.mcp);
    // The invoker is the HTTP API's handlers, in-process (built below, before any door calls it).
    let http: HttpApi | null = null;
    // ---- v1.x PRS (wave 3): the redactor in front of triage, only while `DeployConfig.redactor` is
    // set (else nothing is loaded; inv-X-1, X-2). A wrong block, or an Analyzer that fails its
    // start-up check, refuses the start, naming `redactor` (X-4). ----
    let redactor: Awaited<ReturnType<typeof redactorFor>>;
    try {
      redactor = await redactorFor(config.deploy, { log });
    } catch (e) {
      throw new ServiceStartError('config', e instanceof Error ? e.message : 'redactor could not be wired');
    }
    if (redactor) log.info('startup.redactor', { on: true, redactor: redactor.name });
    // ---- end v1.x PRS ----
    const ctx: ServiceContext = Object.freeze({
      config,
      store,
      ...(redactor ? { redactor } : {}),
      // AU-19: the item visuals table (read and written only while the visual pack is pinned).
      ...((store as Store & { visuals?: VisualStore }).visuals
        ? { visuals: (store as Store & { visuals: VisualStore }).visuals }
        : {}),
      forge: adapters.forge,
      sandbox: adapters.sandbox,
      harness: adapters.harness,
      routes: adapters.routes,
      // v0.7: the budget V7-5 builds; until wired, fail closed on key routes, unchanged on seat.
      budget: adapters.budget ?? notWiredBudget(),
      telemetry,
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
      // v0.4: the export tick, the weekly digest and text expiry with the run-log prune (V4-6 to V4-8).
      get exporter() {
        return wired((p) => p.exporter);
      },
      get digests() {
        return wired((p) => p.digests);
      },
      get retention() {
        return wired((p) => p.retention);
      },
      // v0.5: agent requests (V5-6): the `raise` tool's sink, the evidence check, the daily expiry.
      get raises() {
        return wired((p) => p.raises);
      },
      // v0.6: the run proxy and the seat box (adapters), the run's egress (V6-8) and the reaper (V6-9).
      proxy,
      harnessHosts,
      get egress() {
        return wired((p) => p.egress);
      },
      get reaper() {
        return wired((p) => p.reaper);
      },
      // v0.8: the tracker and the dump store when the deployment passes them, else the fail-closed
      // placeholders; people (decision 60's levels); the heartbeat is the pure module itself.
      // v0.8 security review 2: no write or poll while the tracker repo is public and an app is private.
      tracker: tracker ?? launchNotWired.tracker,
      // Issue #35: the app trackers' poll labels for `factory status` (absent without app trackers).
      ...(routed ? { appTrackerLabels: () => routed.appLabels() } : {}),
      dumpStore: adapters.dumpStore ?? launchNotWired.dumpStore,
      people,
      heartbeat: heartbeatScript,
      ...(defence ? { defence } : {}),
      // The catalogue's handlers in-process (§5 `ActionInvoker`); `accept` only from `cli`.
      invoker: {
        call<N extends ActionName>(n: N, input: ActionInput<N>, caller: InvokeCaller): Promise<ActionOutput<N>> {
          if (!http) return Promise.reject(new Error('the invoker is not wired yet'));
          return http.invoker.call(n, input, caller);
        },
      },
    });

    try {
      parts = await (
        options.parts ??
        defaultServiceParts(undefined, {
          seatTools: adapters.seatTools,
          ...(options.replay ? { replay: options.replay } : {}),
        })
      )(() => ctx);
    } catch (e) {
      throw new ServiceStartError('modules', e instanceof Error ? e.message : 'modules could not be wired');
    }

    // Nothing is applied between start and the first good read of the control repository, which may be
    // a whole outage: then the switch is what the last applied configuration stored.
    const switchLastOn = options.startedWith?.settings?.accessFromGitHub === true;
    const core = coreModule(
      factory,
      health,
      () => mcpUrl,
      () => clock.now(),
      {
        applyMs: options.applyEveryMs ?? DEFAULT_APPLY_EVERY_MS,
        probeMs: options.probeEveryMs ?? DEFAULT_PROBE_EVERY_MS,
      },
      consoleApiToken !== null,
      switchLastOn,
    );
    const modules = orderModules([core, ...parts.modules]);

    // v1.x ASK (wave 1): `ask`, on while the applied locked core pack holds `core:answer`.
    let askServing: Awaited<ReturnType<typeof askServingFor>>;
    try {
      askServing = await askServingFor(ctx, (store as Store & { asks?: AskStore }).asks);
    } catch (e) {
      throw new ServiceStartError('config', e instanceof Error ? e.message : 'ask could not be wired');
    }

    // v1.x CHT (wave 2): the team chat door's service half, only while `DeployConfig.chat` is set
    // (else nothing is loaded, no route is bound and no page is mounted; inv-X-1, X-2). A wrong
    // block refuses the start, naming `chat door` (X-4).
    let chatServing: Awaited<ReturnType<typeof chatServingFor>>;
    try {
      chatServing = await chatServingFor(
        ctx,
        (store as Store & { chatLinks?: import('@asf/api').LinkStore }).chatLinks,
        options.chat ?? {},
      );
    } catch (e) {
      throw new ServiceStartError('config', e instanceof Error ? e.message : 'chat door: could not be wired');
    }
    if (chatServing) log.info('startup.chat', { on: true });
    // v1.x fix-cht-shd (security review w23 finding 3): the team door's own, narrow token; required
    // while the chat door is on (X-4), never read while it is off.
    let slackTeamApiToken: string | null = null;
    if (chatServing) {
      try {
        slackTeamApiToken =
          adapters.slackTeamApiToken !== undefined
            ? adapters.slackTeamApiToken
            : await readSlackApiToken(config.slackTeamApiTokenPath);
      } catch {
        slackTeamApiToken = null;
      }
      if (!slackTeamApiToken) {
        throw new ServiceStartError(
          'config',
          "chat door: the team door's API token file (slackTeamApiTokenPath, 0600) is missing or not valid",
        );
      }
    }

    // v0.8 (3.1): `GET /healthz`, the fixed health fields, under the same token and Host rules.
    const healthz = createHealthz({ health, store, now: () => clock.now() });
    // AU-17: the rule suggestions, bound with the store's lessons port and served only while the
    // applied policy says `learn: true` (off: the route answers as an unbound one; X-1).
    const learnServing = lessonsOf(store) !== null;
    // AU-7: `vmToolchains` is served only on the PoC VM adapter (elsewhere no route, as before).
    const vmToolchainsServed = health.vmToolchains() !== null;
    // Decision 93: `slots` is served only with more than one sandbox slot (one: no route, as before).
    const slotsServed = health.slots() !== null;
    // plan-ofs WP7c (§7.5): `settingsPropose` exists only on a start on an OFS tree; the first OFS
    // apply of a running legacy start serves it after the restart `restart-needed` asks for (§7.1a).
    const settingsHost = options.host;
    const settingsServing = options.startedWith?.format === 'ofs' && settingsHost !== undefined;
    // plan-ofs WP7b: `operations` is bound always and served only while the applied tree is OFS
    // (`operationsOn`, read at each call: an apply may switch the format in this process). The app
    // drift notices are kept from start's read (refreshed by a call at most every 15 minutes).
    const driftLogged = new Set<string>();
    const appDrift = new AppDriftCache(
      () => operationsDriftRead(factory, adapters.forge, config.controlRepo, log, driftLogged),
      () => clock.now(),
    );
    const operationsOn = () => operationsServed(factory);
    const operations: NonNullable<OptionalActionHandlers['operations']> = async () =>
      operationsView({
        ctx,
        restartNeeded: () => factory.restartNeeded(),
        killedApps: () => killedAppListOf(ctx.control),
        appDrift: () => appDrift.current(),
      });
    // The pipeline read's context, built once: the pack source's OFS read is bound once, so the
    // read's cache (by that function) holds across requests.
    const pipeline: PipelineCtx = {
      forge: ctx.forge,
      factory: ctx.factory,
      store: ctx.store,
      config: ctx.config,
      clock: ctx.clock,
      mask: ctx.mask,
      log: ctx.log,
      ...(packSource.ofsPackFiles ? { packFiles: packSource.ofsPackFiles.bind(packSource) } : {}),
    };
    // The Skills & tools read's context: the pack source's loaders and its raw `skills/` read (a
    // `LockedPackSource`), so pack skills are shown as the launcher loads them.
    const skillsCatalogue: SkillsCatalogueCtx = {
      forge: ctx.forge,
      factory: ctx.factory,
      config: ctx.config,
      mask: ctx.mask,
      log: ctx.log,
      packs: packSource as SkillsPackReader,
    };
    // The machines read, built once so its caches (the Lima list 15 s, each slot's stats 60 s) hold
    // across requests. Any adapter but the PoC VM answers `not-local`.
    const machines = createMachinesRead({
      config: ctx.config,
      sandbox: adapters.sandbox,
      clock: ctx.clock,
      mask: ctx.mask,
      log: ctx.log,
      ...slotStatsOf(adapters.sandbox),
    });
    // The Security & access reads (SA-5), built once so their caches (collaborator lists 60 s, the
    // last good list 24 h, the device-flow probe 15 min) hold across requests. The App facts come
    // from the host config as loaded (`reviewApp` and `identityApp.slug`, H-1, are not on
    // `ServiceConfig`'s type yet).
    const hostApps = config as {
      identityApp?: { clientId: string; kind: 'github-app' | 'oauth-app'; slug?: string };
      reviewApp?: { clientId: string; slug?: string };
    };
    const accessView = createAccessView({
      owner: config.owner,
      controlRepo: config.controlRepo,
      apps: () => factory.current()?.apps ?? null,
      rolesOn: () => factory.current()?.policy.access?.fromGitHub === true,
      roles: roleReaderOf(ctx),
      forge: adapters.forge,
      store,
      identityApp: hostApps.identityApp,
      reviewApp: hostApps.reviewApp,
      log,
    });
    // The Agents read's context: the pipeline's and the skills read's, the pack source's kit and card
    // read, the routes and sandbox (how a launch runs), and the ask switch as served.
    const agentsPackText = packSource as AgentsPackText;
    const agentsRead: AgentsCtx = {
      ...pipeline,
      packs: packSource as SkillsPackReader,
      packSource: ctx.packSource,
      routes: ctx.routes,
      sandbox: ctx.sandbox,
      ...(agentsPackText.packTextFiles ? { packText: agentsPackText.packTextFiles.bind(packSource) } : {}),
      askOn: askServing ? () => askServing.on() : null,
    };
    // Spec SA/RV SA-7: at most one `decision.refused` row per person per minute from the role gate.
    const refusalThrottle = createRefusalThrottle();
    // Reviews from the console (RV-7): built once, so the per-person rate memory holds across requests.
    const reviewApp = hostApps.reviewApp;
    const reviewSubmit = reviewApp ? createReviewSubmit(ctx, { reviewApp: () => reviewApp }) : null;
    const api: HttpApi = createHttpApi({
      optional: {
        // V1 plan, item 7: always served.
        undo: (input, caller) => handleUndo(ctx, input, caller),
        ...(askServing ? { ask: (input, caller, user) => askServing.ask(input, caller, user) } : {}),
        // v1.x CHT (wave 2): the `slack` door's link actions.
        ...(chatServing ? chatServing.optional : {}),
        // AU-17
        ...(learnServing
          ? { learnSuggestions: async (input) => ({ suggestions: await ruleSuggestions(ctx, input.app) }) }
          : {}),
        ...(vmToolchainsServed ? { vmToolchains: vmToolchainsHandler(health) } : {}),
        ...(slotsServed ? { slots: async () => slotsView(ctx, () => slotLoginsOf(ctx.steps)) } : {}),
        // plan-ofs WP7c (§7.6): bound only on a start on an OFS tree (a legacy install binds no
        // route, as before), and served only while the applied tree is OFS (`settingsOn`).
        ...(settingsServing && settingsHost
          ? {
              settingsPropose: createSettingsPropose({
                controlRepo: config.controlRepo,
                forge: adapters.forge,
                format: () => factory.format(),
                log,
                host: settingsHost,
              }),
            }
          : {}),
        operations,
        // The context browser: always bound, no switch (as `undo`); `cli` and `console` only.
        contextFiles: (input) => listContextFiles(ctx, input),
        contextFile: (input) => readContextFile(ctx, input),
        // The pipeline screen: always bound, no switch; `cli` and `console` only. A legacy tree's
        // blueprint is the pinned core pack's, through the pack source's OFS read.
        pipeline: (input) => readPipeline(pipeline, input),
        // The Skills & tools screen: always bound, no switch; `cli` and `console` only.
        skills: (input) => readSkillsCatalogue(skillsCatalogue, input),
        // The machines screen: always bound, no switch; `cli` and `console` only.
        machines: (input) => machines(input),
        // The Agents screen: always bound, no switch; `cli` and `console` only.
        agents: (input) => readAgents(agentsRead, input),
        // The Security & access screen: always bound, no switch; `cli` and `console` only.
        accessPeople: (input, caller, user) => accessView.people(input, caller, user),
        accessChecks: (input, caller, user) => accessView.checks(input, caller, user),
        accessDecisions: (input, caller, user) => accessView.decisions(input, caller, user),
        // Reviews from the console (RV-6): the review card, always bound, `console` only. A read: it
        // offers the buttons only while the review App is in the host config (`reviewApp`).
        reviewCard: (input, _caller, user) => reviewCard(ctx, { reviewApp: () => hostApps.reviewApp }, input, user),
        // Reviews from the console (RV-7): approve and request changes as the signed-in person's own
        // GitHub review, bound only while the review App is in the host config. `console` only; the
        // handler checks the door, the nonce, the person, the live role, the head and the review token.
        ...(reviewSubmit ? { approve: reviewSubmit.approve, requestChanges: reviewSubmit.requestChanges } : {}),
      },
      operationsOn,
      ...(learnServing ? { learnOn: () => learnOn(ctx) } : {}),
      // plan-ofs WP7c (§7.5): off on a legacy tree (the route answers as an unbound one; X-1).
      ...(settingsServing ? { settingsOn: () => factory.format() === 'ofs' } : {}),
      // Remote MCP door P6: what a `remote` caller may reach, from the applied config at each call.
      remotePolicy: () => remoteMcpPolicyOf(factory.current()),
      // v1.x CHT (wave 2): the team routes (`slack` door only), only while the chat door is on.
      ...(chatServing ? { team: chatServing.team } : {}),
      apiToken,
      slackApiToken,
      ...(slackTeamApiToken ? { slackTeamApiToken } : {}),
      consoleApiToken,
      owner: config.owner,
      log,
      healthz: () => healthz.read(),
      // AU-19: `GET /v1/items/<key>/visuals[/<name>]`; not found unless the visual pack is pinned.
      visuals: (key, door) => itemVisuals(ctx, key, door),
      // AU-20: `GET /v1/items/<key>/explain[.json]`; not found unless pinned and stored.
      explain: (key, door) => itemExplain(ctx, key, door),
      actorOf,
      // v0.8 (3.5, inv-78; v0.8 reviews: security 1, correctness 2): a person's user token binds the
      // call to that person; every action is authorized at the acting person's level, read now.
      verifyUser: async (token) => {
        try {
          return await adapters.forge.verifyUserSession(token);
        } catch (e) {
          if (e instanceof ForgeError) throw e;
          throw new ForgeError('bad-token', 'the token could not be verified');
        }
      },
      authorizeCall: (who, action) => authorizeDoorCall({ people, factory, ownerId: config.owner.id }, who, action),
      rolesOn: () => factory.current()?.policy.access?.fromGitHub === true,
      // With nothing applied yet, the last applied switch (above).
      consoleNeedsPerson: () => {
        const applied = factory.current();
        if (applied) return applied.policy.access?.fromGitHub === true;
        return switchLastOn;
      },
      // Sign-in plan item 8: run control and reads by a verified person read the role table (switch on only).
      roleGate: createRoleGate({
        reader: roleReaderOf(ctx),
        apps: () => factory.current()?.apps ?? null,
        controlRepo: config.controlRepo,
        ownerId: config.owner.id,
        itemApp: async (key) => (await store.getWorkItemByKey(key))?.app ?? null,
        personId: async (forgeId) => (await store.personId(forgeId)).id,
      }),
      // Spec SA/RV SA-7 (owner decision D3): a gate refusal of run control or a decision-like action is
      // a `decision.refused` row, naming only a person who already has an opaque ID; at most one
      // row per person per minute.
      onRoleRefused: (r) => recordRoleRefusal(ctx, r, refusalThrottle),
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
          actor: actorOf(door),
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
    // Autonomy review fixes (C-L3): the conflict fix needs git 2.38 or later on this host.
    const gitCheck = await checkGitVersion();
    if (!gitCheck.ok) {
      log.warn('startup.git_too_old', { rule: gitCheck.rule, found: gitCheck.version, message: gitCheck.message });
    }
    try {
      const r = await factory.refresh();
      log.info('startup.config', { applied: r.applied, problems: r.problems.length });
    } catch (e) {
      log.warn('startup.config_unreadable', { error: e instanceof Error ? e.name : 'unknown' });
    }
    // Decision 80: in local mode an applied config must hold only the owner's own repos and the
    // seat route. With none applied yet nothing runs; later, each run's start refuses a repo outside
    // the owner's account (`repo-not-owned`) and a route this deployment does not wire.
    const applied = factory.current();
    // plan-ofs WP7d (§7.7): on an OFS install, the `app-installation` and app-repo `rulesets` notices.
    void appDrift.refresh();
    if (applied) {
      const appProblems = localModeAppProblems(config, applied);
      if (appProblems.length > 0) throw new ServiceStartError('config', localModeRefusal(appProblems));
    } else if (isLocalMode(config)) log.warn('startup.local_mode_apps_unchecked', { rule: 'not-applied' });

    // v0.7 (3.4, V7-5): the month is loaded before any module starts a step; preflight is logged.
    const budgetStart = await startBudget(ctx);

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

    // v0.4 §3.4: one retention sweep at start-up (a service that was down past an expiry deletes
    // the text now, not an hour later; the first sweep also prunes the run log). Never throws.
    try {
      const swept = await ctx.retention.sweep();
      log.info('startup.retention', { texts: swept.texts, briefs: swept.briefs, logRows: swept.logRows });
    } catch (e) {
      log.warn('startup.retention_failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
    log.info('startup.export', { on: exportOn });
    // v0.5 3.3: one expiry sweep at start-up too (a service that was down over a day closes what
    // expired meanwhile now, not a day later). Never throws.
    const expired = await ctx.raises.sweep();
    log.info('startup.raise_expiry', { expired: expired.expired });

    // `door.auth` (invariant 27): refusals are run-log rows (never the token or a non-owner's
    // identity), coalesced per outcome to one row per window (v0.4 review M1); an owner session
    // goes to the operator log only. Registered before the door, so its cleanup runs after the
    // door has closed and writes every count still held.
    // v1.x ACC: bound after the API listens (its backend is the in-process invoker).
    let acceptPage: AcceptPage | null = null;
    const doorAuthLog = createDoorAuthLog(store, log, { windowMs: options.doorAuthWindowMs });
    cleanups.push(() => doorAuthLog.stop());
    const doorAuth = (outcome: DoorAuthOutcome): void => doorAuthLog.record(outcome);
    // Remote MCP door (spec 5.5): the public listener's own log, only with `mcp.public`: the same
    // rows, and operator lines with `listener: 'public'`, one per outcome per window.
    const publicAuthLog = config.mcp?.public
      ? createDoorAuthLog(store, log, { windowMs: options.doorAuthWindowMs, listener: 'public' })
      : null;
    if (publicAuthLog) cleanups.push(() => publicAuthLog.stop());
    // Issue #12: run-token tool calls, windowed per step, tool and code (`run-call-log.ts`); a call
    // no live step holds is a `door.auth` `bad-token` count. Stopped before the door-auth log.
    const runCallLog = createRunCallLog(log, () => doorAuth('bad-token'), { windowMs: options.doorAuthWindowMs });
    cleanups.push(async () => runCallLog.stop());

    // The MCP door before the probe: the VM's `exec` forwards its port.
    let mcp: McpDoorHandle;
    try {
      mcp = await startMcpDoor({
        host: LOOPBACK_HOST,
        port: config.ports.mcp,
        apiToken,
        source: ctx.stepInputs,
        now: () => clock.now(),
        // Issue #12: every run-token tool call in the operator log (tool, outcome, code, step; never
        // the arguments or the answer), so a step whose tools all failed shows why.
        onRunCall: (call) => runCallLog.record(call),
        // v0.5 §3.1: the `raise` tool on `/mcp`, for run tokens of a running build or fix step.
        raises: ctx.raises,
        // v0.6 §3.4: candidate A's four tools (`sh`, `read`, `write`, `edit`) for run tokens, each one
        // `Sandbox` verb in the step's microVM; not listed without a seat box.
        ...(adapters.seatTools ? { tools: adapters.seatTools.tools } : {}),
        // v1.x ASK: the `ask` tool, listed only while `ask` is on.
        ...(askServing
          ? { ask: (input, caller) => api.invokeOptional('ask', input, caller), askOn: () => askServing.on() }
          : {}),
        // plan-ofs WP7c (§7.6): `settings_propose`, listed to an owner on `/mcp` only while OFS.
        ...(settingsServing
          ? {
              settingsPropose: (input, caller) => api.invokeOptional('settingsPropose', input, caller),
              settingsOn: () => factory.format() === 'ofs',
            }
          : {}),
        // plan-ofs WP7b: the `operations` tool, listed only while the applied tree is OFS.
        operations: (input, caller) => api.invokeOptional('operations', input, caller),
        operationsOn,
        // Decision 93: the `slots` tool, listed only with more than one sandbox slot.
        ...(slotsServed ? { slots: (input, caller) => api.invokeOptional('slots', input, caller) } : {}),
        // v1.x ACC: the hand-over links the accept page while it is bound (read at each call).
        ...(config.deploy?.accept ? { acceptLink: (key: string) => acceptPage?.link(key) ?? null } : {}),
        ...mcpOAuthOptions(config, adapters, ctx, (outcome) => doorAuth(outcome)),
        ...(publicAuthLog
          ? mcpPublicOptions(
              config,
              adapters,
              (outcome) => publicAuthLog.record(outcome),
              options.mcpPublicIssuer,
              // P6: the owner's `remoteMcp` switches, from the applied config at each list and call.
              () => remoteMcpPolicyOf(factory.current()),
            )
          : {}),
      });
    } catch (e) {
      throw new ServiceStartError('listen', e instanceof Error ? e.message : 'the MCP door could not listen');
    }
    const door = mcp;
    cleanups.push(() => door.close());
    mcpUrl = mcp.url;
    const mcpPublicUrl = mcp.publicUrl ?? null;
    // Remote MCP door: the operator sees the public listener's port and origin (never a client ID).
    if (mcpPublicUrl !== null && config.mcp?.public) {
      log.info('startup.mcp_public', {
        port: Number(new URL(mcpPublicUrl).port),
        url: `${config.mcp.public.url}${MCP_PATH}`,
        origins: config.mcp.public.origins.length,
      });
    }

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

    // v1.x ACC (wave 1): the accept page, only while `DeployConfig.accept` is set (else nothing is
    // loaded or bound; inv-X-1, X-2). A wrong block refuses the start, naming `accept` (X-4).
    try {
      acceptPage = await startAcceptPage(ctx, options.accept ?? {}, chatServing?.pages ?? null);
    } catch (e) {
      throw new ServiceStartError(
        'config',
        `accept: ${e instanceof Error ? e.message : 'the accept page could not start'}`,
      );
    }
    if (acceptPage) {
      const page = acceptPage;
      cleanups.push(() => page.close());
      log.info('startup.accept', { port: page.address.port });
    }

    const activeLoop: Loop = createLoop(ctx, modules, log, { intervalMs: options.loop?.intervalMs });
    cleanups.push(() => activeLoop.stop());
    // Start-up just applied and probed; the loop does both again once their intervals pass.
    if (options.loop?.auto !== false) activeLoop.start();
    // v0.4: the export tick and the hourly sweep, apart from the loop (a hanging endpoint delays no step).
    const observeTimers = createObserveTimers(
      { exporter: ctx.exporter, retention: ctx.retention },
      log,
      options.observe,
    );
    cleanups.push(() => observeTimers.stop());
    if ((options.observe?.auto ?? options.loop?.auto) !== false) observeTimers.start();
    // v0.5: the evidence check and the daily expiry, apart from the loop as well.
    const raiseTimers = createRaiseTimers(ctx.raises, log, options.raise);
    cleanups.push(() => raiseTimers.stop());
    if ((options.raise?.auto ?? options.loop?.auto) !== false) raiseTimers.start();
    // v0.6: the reaper every two minutes (runtime 7), apart from the loop as well.
    const reaperTimer = createReaperTimer(ctx.reaper, log, options.reaper);
    cleanups.push(() => reaperTimer.stop());
    if ((options.reaper?.auto ?? options.loop?.auto) !== false) reaperTimer.start();
    // v0.7: the budget sweep, apart from the loop as well (a long step never lets the month go stale).
    // Review fix W3: a month that did not load at start is loaded again soon, not in five minutes.
    const budgetTimer = createBudgetTimer(ctx, log, {
      ...(budgetStart.monthLoaded ? {} : { firstMs: BUDGET_RETRY_AFTER_FAILED_START_MS }),
      ...options.budget,
    });
    cleanups.push(() => budgetTimer.stop());
    if ((options.budget?.auto ?? options.loop?.auto) !== false) budgetTimer.start();
    // v0.8 (3.1; request V8-11 §3): the session-hook socket and the minute tick (dump, patch.stale,
    // pages); stopped before the store closes.
    const { auto: opsAuto, ...opsTest } = options.ops ?? {};
    const ops = createOps({
      deploy: config.deploy,
      postgresUrl: config.postgres.url,
      store,
      dumpStore: ctx.dumpStore,
      now: () => clock.now(),
      log,
      // Decision 63: the update bot's open pull request on the control repo is the offer.
      offer: () => readOfferedImage(adapters.forge, config.controlRepo),
      // v0.8 agentic defence (VS-6): the `alert.raise` and `security.fix` pages, once per item key.
      ...(defence?.pagedKeys ? { defencePages: defencePagesOf(ctx, defence.pagedKeys) } : {}),
      ...opsTest,
    });
    cleanups.push(() => ops.stop());
    if ((opsAuto ?? options.loop?.auto) !== false) await ops.start();
    // v0.8 agentic defence (VS-6): the hooks route, the watch's daily timer and the ledger purge,
    // each only when its module is on (no listener, no timer otherwise).
    const { auto: defenceAuto, hooksPort, ...defenceOpts } = options.defence ?? {};
    let hooks: HooksListener | null;
    try {
      hooks = await startHooks(ctx, hooksPort !== undefined ? { port: hooksPort } : {});
    } catch (e) {
      throw new ServiceStartError('listen', e instanceof Error ? `hooks: ${e.message}` : 'hooks could not listen');
    }
    if (hooks) {
      const h = hooks;
      cleanups.push(() => h.close());
      log.info('startup.hooks', { sources: config.deploy?.hooks?.sources.length ?? 0 });
    }
    // Defence-fix §2: a `MAL-` record marks an item malicious when it opens or later (an open item);
    // either way one "rotate CI secrets" page per item key (`PagedKeys`), and a count to ours.
    const pageMalicious = async (reports: readonly DepWatchAppReport[]) => {
      const paged = ctx.defence?.pagedKeys;
      if (!paged) return reports;
      for (const r of reports) {
        for (const key of r.malicious ?? []) {
          if (!(await paged.claim(key).catch(() => false))) continue;
          await ops.pager.page('security.fix', { text: maliciousPageText(r.app, key) });
        }
      }
      return reports;
    };
    const watchTick = depWatchOn(ctx) ? () => tickDepWatch(ctx).then(pageMalicious) : null;
    const triggerStore = ctx.defence?.triggers;
    const purge = triggerStore && hooks ? () => purgeHookLedger(triggerStore, clock.now()) : null;
    // v1.x TRG (wave 1): the clock, only while `DeployConfig.schedules` names a lane and the store
    // holds the clock's port (no tick and no row otherwise; inv-X-1).
    const clockTick =
      triggerStore?.fireSchedule && schedulesOn(config.deploy?.schedules)
        ? () =>
            tickSchedules({
              factory: ctx.factory,
              log: ctx.log,
              clock: ctx.clock,
              routes: ctx.routes,
              sandbox: ctx.sandbox,
              control: ctx.control,
              config: ctx.config,
              forge: ctx.forge,
              triggers: triggerStore,
            })
        : null;
    if (clockTick) log.info('startup.schedules', { lanes: Object.keys(config.deploy?.schedules ?? {}).length });
    // v1.x ASK: the ask log's daily expiry (rows past 30 days, text and all), only while `ask` is served.
    const askExpire = askServing ? () => askServing.expire() : null;
    const defenceTimers = createDefenceTimers(
      { watch: watchTick, purge, schedules: clockTick, askExpire },
      log,
      defenceOpts,
    );
    cleanups.push(() => defenceTimers.stop());
    if ((defenceAuto ?? options.loop?.auto) !== false) defenceTimers.start();
    // Last: only now is the pinned pack loaded, which decides it.
    if (askServing) log.info('startup.ask', { on: askServing.on() });
    log.info('startup.listening', { api: apiUrl, mcp: mcpUrl });

    let stopped: Promise<void> | null = null;
    return {
      apiUrl,
      mcpUrl,
      mcpPublicUrl,
      ctx,
      ops,
      defence: {
        hooksUrl: hooks?.url ?? null,
        watch: () => runDepWatch(ctx).then(pageMalicious),
        tick: () => tickDepWatch(ctx).then(pageMalicious),
      },
      // v1.x wave 1: the accept page's origin (null: off) and one clock tick now (tests).
      accept: { url: acceptPage?.origin ?? null },
      schedules: {
        tick: (): Promise<ClockTick> =>
          clockTick ? clockTick() : Promise.resolve({ fired: 0, baseline: 0, skipped: 0 }),
      },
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

/** What `main` reads before wiring (tests replace the store read). */
export interface MainOptions {
  /** plan-ofs WP6a: `factory_state.format` (default: `@asf/store`'s `readFactoryFormat`). */
  readFormat?: (databaseUrl: string) => Promise<FactoryFormat>;
  /** plan-ofs WP6b: `factory_state.applied_settings` (default: `@asf/store`'s `readAppliedSettings`). */
  readApplied?: (databaseUrl: string) => Promise<unknown>;
}

/** `node dist/main.js [--config <path>]`: real config, real adapters. */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  o: MainOptions = {},
): Promise<RunningService> {
  const i = argv.indexOf('--config');
  const path = i >= 0 && argv[i + 1] ? (argv[i + 1] as string) : defaultServiceConfigPath();
  // plan-ofs WP6a (§7.2): the applied tree's format picks the host file. Unset (every install
  // today) is legacy, so this is `service.yaml`, read exactly as before.
  const readFormat = o.readFormat ?? readFactoryFormat;
  // plan-ofs WP6b (§7.1a): an OFS format merges host.yaml with the applied code half.
  const readApplied = o.readApplied ?? readAppliedSettings;
  const start = await loadStart(
    path,
    async (url) => {
      try {
        return await readFormat(url);
      } catch (e) {
        // A stored format this release does not know: a config refusal, never read as legacy.
        if (e instanceof StoreFormatError) throw new ServiceStartError('config', e.message);
        // No `factory_state` (42P01) or no grant on it (42501): what `checkPostgres` below says today.
        const pgCode = (e as { code?: unknown } | null)?.code;
        if (pgCode === '42P01' || pgCode === '42501') {
          throw new ServiceStartError('postgres', 'Postgres is not reachable or not migrated');
        }
        // Otherwise the same refusal (code and text) as the store open below gives.
        throw new ServiceStartError('postgres', 'Postgres is not reachable or the login is not the service role');
      }
    },
    undefined,
    async (url) => {
      try {
        return await readApplied(url);
      } catch {
        throw new ServiceStartError('postgres', 'Postgres is not reachable or the login is not the service role');
      }
    },
  ).catch((e: unknown) => {
    // The merge's own refusal names keys, never values (`HostMergeError`).
    if (e instanceof HostMergeError) throw new ServiceStartError('config', e.message);
    throw e;
  });
  const loaded = start.config;
  // v0.4 §3.1 step 9: the four standard `OTEL_*` variables, read here once. The headers hold the
  // ingest key. `scripts/poc.sh` passes only the path of their 0600 file (`ASF_OTLP_HEADERS_FILE`,
  // review m4), so the key is never in this process's start environment (`/proc/<pid>/environ`).
  // A launcher that sets the standard variable instead: it leaves `process.env` once read, so no
  // child process (git, ssh, the harness) inherits it (invariant 33).
  let otlp: ReturnType<typeof telemetryFromEnv>;
  try {
    otlp = telemetryFromEnv(await otlpEnvWithHeadersFile(process.env), loaded);
  } catch (e) {
    throw new ServiceStartError('config', e instanceof TelemetryConfigError ? e.message : 'OTEL_* variables invalid');
  } finally {
    delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
    delete process.env[OTLP_HEADERS_FILE_VAR];
  }
  const config: ServiceConfig = { ...loaded, telemetry: otlp.settings };
  const log = jsonLogger();
  const adapters = await createAdapters(config, { telemetry: otlp.telemetry, log });
  const hostPath = hostConfigPathBeside(path);
  const service = await startService(config, adapters, {
    log,
    // plan-ofs WP6b (§7.2): an OFS commit applies only with a valid host.yaml beside the config.
    host: () => loadHostConfig(hostPath),
    startedWith: { format: start.format, settings: start.applied ?? null },
  });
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

/** AU-7: the `vmToolchains` handler, from the health probe's last read of the VM's manifest. */
function vmToolchainsHandler(health: HealthProbe): NonNullable<OptionalActionHandlers['vmToolchains']> {
  return async () => health.vmToolchains() ?? { appliedCommit: null, apps: [], check: null };
}

/** Decision 93: each slot's seat login as the executor last saw it (empty from any other executor). */
/**
 * plan-ofs WP7b: the app blocks of the run log, read now, from the run module's control (seen by its
 * shape, as `slotLoginsOf` does). A control without the read fails the call (never an empty list).
 */
async function killedAppListOf(control: unknown): Promise<readonly string[]> {
  const read = (control as { killedAppList?: () => Promise<string[]> }).killedAppList;
  if (typeof read !== 'function') throw new Error('the run control cannot list app blocks');
  return read.call(control);
}

function slotLoginsOf(steps: unknown): ReadonlyMap<number, 'ok' | 'broken'> {
  const read = (steps as { slotLogins?: () => ReadonlyMap<number, 'ok' | 'broken'> }).slotLogins;
  return typeof read === 'function' ? read.call(steps) : new Map();
}

/** Decision 93: the slot VMs for the health probe, when the sandbox is local mode's slot sandbox. */
function slotVmsOf(
  sandbox: { adapter: string },
  count: number,
): { slotVms?: { count: number; toolchains(slot: number): Promise<string> } } {
  // Local mode's slot sandbox (wiring's `slotSandbox`): seen by its shape, as `vmToolchainsOf` does.
  const s = sandbox as { slots?: unknown; toolchains?: (slot: number) => Promise<string> };
  if (count < 2 || sandbox.adapter !== 'poc-vm' || typeof s.slots !== 'number' || typeof s.toolchains !== 'function') {
    return {};
  }
  const read = s.toolchains;
  return { slotVms: { count: Math.min(count, s.slots), toolchains: (k) => read.call(sandbox, k) } };
}

/**
 * The machines screen: the PoC VM sandbox's read-only `stats` verb per slot, seen by its shape (as
 * `vmToolchainsOf`): local mode's slot sandbox takes the slot; one VM's sandbox is slot 1 only.
 */
function slotStatsOf(sandbox: { adapter: string }): {
  slotStats?: { count: number; stats(slot: number): Promise<SlotStats> };
} {
  const s = sandbox as { slots?: unknown; stats?: (slot?: number) => Promise<SlotStats> };
  const read = s.stats;
  if (sandbox.adapter !== 'poc-vm' || typeof read !== 'function') return {};
  if (typeof s.slots === 'number') return { slotStats: { count: s.slots, stats: (k) => read.call(sandbox, k) } };
  return { slotStats: { count: 1, stats: () => read.call(sandbox) } };
}

/** AU-7: the PoC VM sandbox's read-only `toolchains` verb, or nothing for any other adapter. */
function vmToolchainsOf(sandbox: { adapter: string }): { vmToolchains?: () => Promise<string> } {
  const read = (sandbox as { toolchains?: () => Promise<string> }).toolchains;
  return sandbox.adapter === 'poc-vm' && typeof read === 'function' ? { vmToolchains: () => read.call(sandbox) } : {};
}
