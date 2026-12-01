// The one wiring file (plan §3): maps the service config to the real adapters, and assembles the
// service modules. It is the only file that imports an adapter package (dependency-cruiser rule
// `only-wiring-imports-adapters`); everything else sees the seams.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SEAT_PASS_THROUGH_HOSTS, type StepInputSource } from '@asf/api';
import { createGitHubForge } from '@asf/forge-github';
import { ClaudeHarness } from '@asf/harness-claude';
import { PocVmSandbox, type RunnerChannel, sshChannel } from '@asf/sandbox-poc';
import { type Clock, type Environment, type ModelRoute, noopTelemetry, systemClock, type Telemetry } from '@asf/seams';
import { OtlpTelemetry, otlpConfigFromEnv } from '@asf/telemetry-otlp';
import { readPrivateFile } from './config.js';
import type {
  ControlPublisher,
  Digests,
  Exporter,
  Gates,
  Handover,
  Module,
  Parked,
  Programs,
  Publisher,
  Raises,
  Recovery,
  Retention,
  Reviewer,
  RunControl,
  ServiceAdapters,
  ServiceConfig,
  SessionLane,
  StepExecutor,
} from './context.js';
import * as gatesFolder from './gates/index.js';
import * as intakeFolder from './intake/index.js';
import type { ServiceParts, ServicePartsFactory } from './loop.js';
import * as observeFolder from './observe/index.js';
import * as onboardFolder from './onboard/index.js';
import * as programFolder from './program/index.js';
import * as publishFolder from './publish/index.js';
import * as raiseFolder from './raise/index.js';
import * as recoveryFolder from './recovery/index.js';
import * as reviewFolder from './review/index.js';
import * as runFolder from './run/index.js';
import * as sessionFolder from './session/index.js';

/**
 * Route `seat` (plan §3: "one constant in wiring"): the owner's own plan inside decision 47's
 * scope. It adds nothing to the step environment and counts no spend. v0.6 §5 (V6-0): it names
 * its pass-through hosts (the seat listener's, `SEAT_PASS_THROUGH_HOSTS`) and runs the harness in
 * the seat box; until V6-9 the run path ignores both (the v0.5 path).
 */
export const SEAT_ROUTE: ModelRoute = Object.freeze({
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {}, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS], harnessHost: 'seat-box' as const }),
});

export interface WiringOptions {
  /** Host folder for the forge's bare mirrors (default `~/.local/share/asf/mirrors`). */
  mirrorRoot?: string;
  /** The trace exporter (`telemetryFromEnv`); default `noopTelemetry` (export off). */
  telemetry?: Telemetry;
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

/** The real adapters for `startService`. Reads the App key from its 0600 file; makes no network call. */
export async function createAdapters(config: ServiceConfig, opts: WiringOptions = {}): Promise<ServiceAdapters> {
  const privateKey = (await readPrivateFile(config.githubApp.privateKeyPath)).toString('utf8');
  const forge = createGitHubForge({
    appId: config.githubApp.appId,
    clientId: config.githubApp.clientId,
    // Review M1: user sessions are proved with the identity-only client, never the factory App.
    ...(config.identityApp ? { identityClient: { ...config.identityApp } } : {}),
    privateKey,
    mirrorRoot: opts.mirrorRoot ?? join(homedir(), '.local', 'share', 'asf', 'mirrors'),
  });
  const sandbox = new PocVmSandbox({ channel: vmChannel(config) });
  // Spike S3-1 (request V3-3 #3): undefined keeps the safe default (settings may load mid-run).
  const harness = new ClaudeHarness({
    binaryPath: config.harnessBinaryPath,
    ...(config.spikeS3?.settingsMayLoadMidRun !== undefined
      ? { settingsMayLoadMidRun: config.spikeS3.settingsMayLoadMidRun }
      : {}),
  });
  return { forge, sandbox, harness, route: SEAT_ROUTE, telemetry: opts.telemetry ?? noopTelemetry, clock: systemClock };
}

/**
 * The ssh channel to the VM's runner (isolation review 8). It reads only the factory's own ssh
 * config (`vm.sshConfigPath`, written by setup), or no config file at all (`-F none`): the
 * owner's `~/.ssh/config` and its `Host *` options (mux masters, forwards, proxies) never apply.
 */
export function vmChannel(config: Pick<ServiceConfig, 'vm' | 'ports'>): RunnerChannel {
  return sshChannel({
    target: config.vm.sshTarget,
    identityFile: config.vm.sshKeyPath,
    configFile: config.vm.sshConfigPath ?? 'none',
    mcpPort: config.ports.mcp,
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
export function defaultServiceParts(importer: ModuleImporter = importServiceModule): ServicePartsFactory {
  return async (ctx) => {
    const load = async (path: string) => {
      try {
        return await importer(path);
      } catch {
        throw new ModuleWiringError(`${path} could not be loaded`);
      }
    };
    const E = MODULE_EXPORTS;
    const [intake, run, publish, review, gates, session, recovery, onboard, program, observe, raise] =
      await Promise.all([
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
      ]);

    const runParts = factoryOf(run, E.run.factory, E.run.path)(ctx) as Record<string, unknown>;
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
      handover: hasMethods<Handover>(sessionParts.handover, ['resolveStart'], 'handover'),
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
        )({ config: c.config, store: c.store, forge: c.forge, factory: c.factory, spec: c.spec, log: c.log }),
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
    } satisfies ServiceParts;
  };
}
