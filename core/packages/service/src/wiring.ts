// The one wiring file (plan §3): maps the service config to the real adapters, and assembles the
// service modules. It is the only file that imports an adapter package (dependency-cruiser rule
// `only-wiring-imports-adapters`); everything else sees the seams.
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { StepInputSource } from '@asf/api';
import { createGitHubForge } from '@asf/forge-github';
import { ClaudeHarness } from '@asf/harness-claude';
import { PocVmSandbox, type RunnerChannel, sshChannel } from '@asf/sandbox-poc';
import { type ModelRoute, noopTelemetry, systemClock } from '@asf/seams';
import { readPrivateFile } from './config.js';
import type {
  Gates,
  Handover,
  Module,
  Publisher,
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
import * as publishFolder from './publish/index.js';
import * as reviewFolder from './review/index.js';
import * as runFolder from './run/index.js';
import * as sessionFolder from './session/index.js';

/**
 * Route `seat` (plan §3: "one constant in wiring"): the owner's own plan inside decision 47's
 * scope. It adds nothing to the step environment, sets no proxy and counts no spend.
 */
export const SEAT_ROUTE: ModelRoute = Object.freeze({
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {} }),
});

export interface WiringOptions {
  /** Host folder for the forge's bare mirrors (default `~/.local/share/asf/mirrors`). */
  mirrorRoot?: string;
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
  const harness = new ClaudeHarness({ binaryPath: config.harnessBinaryPath });
  return { forge, sandbox, harness, route: SEAT_ROUTE, telemetry: noopTelemetry, clock: systemClock };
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
    const [intake, run, publish, review, gates, session] = await Promise.all([
      load(E.intake.path),
      load(E.run.path),
      load(E.publish.path),
      load(E.review.path),
      load(E.gates.path),
      load(E.session.path),
    ]);

    const runParts = factoryOf(run, E.run.factory, E.run.path)(ctx) as Record<string, unknown>;
    const sessionParts = factoryOf(session, E.session.factory, E.session.path)(ctx) as Record<string, unknown>;
    const modules: Module[] = [
      moduleFrom(exported(intake, E.intake.module, E.intake.path), E.intake.module),
      moduleFrom(runParts.module, `${E.run.factory}().module`),
      moduleFrom(sessionParts.module, `${E.session.factory}().module`),
      moduleFrom(exported(review, E.review.module, E.review.path), E.review.module),
    ];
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
      gates: hasMethods<Gates>(factoryOf(gates, E.gates.factory, E.gates.path)(ctx()), ['ciCheck', 'tier'], 'gates'),
      sessionLane: hasMethods<SessionLane>(sessionParts.sessionLane, ['snapshot'], 'sessionLane'),
      handover: hasMethods<Handover>(sessionParts.handover, ['resolveStart'], 'handover'),
      reviewer: hasMethods<Reviewer>(
        factoryOf(review, E.review.reviewer, E.review.path)(ctx()),
        ['reviewHead'],
        'reviewer',
      ),
    } satisfies ServiceParts;
  };
}
