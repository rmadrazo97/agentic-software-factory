// The run module (WP-12; plan §12): the worker, start checks, the StepExecutor, the wall clock,
// RunControl, `status`, `retry`. v0.3 (plan-v0.3 §3.1 to §3.4, V3-10): the step sequence per
// route, the `answer` and `accept` waits (`Parked`, their expiry), start checks `lock` and
// `agents-md`, and `getStepInput` over HTTP (`factory brief`). Restart handling is V3-13's crash
// sweep (`Recovery.sweep`) alone: this module no longer marks runs `interrupted` at start-up.
// v0.4 (§3.4): text expiry moved to the `observe` module's `Retention.sweep`; this tick no
// longer deletes text (a second sweeper would delete without the `text.expired` row).
// WP-10's wiring calls `createRunParts(() => ctx)` once and puts `steps`, `control`,
// `stepInputs` and (v0.3) `parked` in the context; the parts read the context lazily.
import { type ActionInput, type ActionOutput, ApiError } from '@asf/api';
import type { Http, Module, ServiceContext } from '../context.js';
import { kill, retry } from './actions.js';
import { Control, type ControlOptions, KilledApps } from './control.js';
import { Executor, type ExecutorOptions } from './executor.js';
import { sweepLevelWaits } from './level.js';
import { LiveSteps } from './live.js';
import { EmergencyStops, type EmergencyStopsOptions } from './operations.js';

export { type LiveEntry, type LiveStep, LiveSteps } from './live.js';

import { history } from './history.js';
import { expireParked, ParkedRuns } from './parked.js';
import { type HealthProvider, status } from './status.js';
import { StepInputs } from './step-inputs.js';
import { recordTakeover, takeoverRunFor } from './takeover.js';
import { Worker, type WorkerOptions } from './worker.js';

export { dailyRunsUsed, lockedPack, runStartChecks, type StartCheckResult } from './checks.js';
export { APP_BLOCK_EVENTS, blocksFromLog, Control, type ControlOptions, KilledApps } from './control.js';
export { canonicalCriterion, changedDraft, sameCriteria } from './criteria.js';
export { Executor, type ExecutorOptions, harnessConfigHashes, KIT_DIR, KIT_DIR_FROM_CWD } from './executor.js';
export { type LevelGate, levelGate, parkOnLevel, personItemsOn, sweepLevelWaits } from './level.js';
export {
  laneOpenPrLimit,
  remainingBudgetMs,
  runnerModelId,
  runTimeoutMs,
  stepMaxTurns,
  utcDayStart,
} from './limits.js';
export {
  EmergencyStops,
  type EmergencyStopsOptions,
  type PausePr,
  type PausePrs,
  parsePausePrs,
  type ScopePrs,
  type ScopeView,
} from './operations.js';
export { failRun, publishRefusalReason } from './outcome.js';
export { expireParked, type ParkedQuestion, ParkedRuns, parseQuestions } from './parked.js';
export {
  CONTAINMENT_OF,
  type LiveHarness,
  ProxyLost,
  SANDBOX_CHECK_REASON,
  type SandboxStartCheck,
  SandboxStartRefused,
  type SeatStepTools,
  type StepPlaces,
} from './places.js';
export { afterProxyLoss, type ProxyLossOutcome } from './proxy-lost.js';
export { checkWriteScope } from './scope.js';
export { basicHealth, type FactoryHealth, type HealthProvider, prUrl, v06RunFields, v07RunFields } from './status.js';
export { StepInputs } from './step-inputs.js';
export { recordTakeover, takeoverRunFor } from './takeover.js';
export { ONBOARD_KIT_DIR, specDecided, specPathsValid, startCommit, Worker, type WorkerOptions } from './worker.js';

export interface RunModuleOptions {
  /** Health for `status`; default: the context's `health.report()` (WP-10). */
  health?: HealthProvider;
  executor?: ExecutorOptions;
  control?: ControlOptions;
  worker?: WorkerOptions;
  /** plan-ofs WP7a: the stop and resume pull requests of an OFS install. */
  stops?: EmergencyStopsOptions;
}

export interface RunModule {
  readonly module: Module;
  readonly steps: Executor;
  readonly control: Control;
  readonly stepInputs: StepInputs;
  readonly worker: Worker;
  /** v0.3: `ServiceContext.parked` (V3-15 wires it). */
  readonly parked: ParkedRuns;
  /**
   * v0.3 (V3-13 request): the live tracker. Its entries are every live step, publish held live,
   * and the worker's run for its whole step sequence (between steps too), so `live.all()` is what
   * "live in this process" means for the crash sweep.
   */
  readonly live: LiveSteps;
  /** The crash sweep's `LiveCheck` over `live` (V3-15: `createRecovery(ctx, run.isLive)`). */
  isLive(i: { runId: string | null; stepId: string | null }): boolean;
  /** The run IDs `live` holds now. */
  liveRunIds(): Set<string>;
  /** plan-ofs WP7a (§7.4): an OFS install's stop and resume pull requests and the reconcile rule. */
  readonly stops: EmergencyStops;
}

/** What WP-10's `defaultServiceParts` calls (`MODULE_EXPORTS.run.parts`). */
export function createRunParts(ctx: () => ServiceContext, opts: RunModuleOptions = {}): RunModule {
  return createRunModule({ ...opts, ctx });
}

/** WP-10's health reporter on the context. */
const contextHealth: HealthProvider = (c) => c.health.report();

export function createRunModule(opts: RunModuleOptions & { ctx?: () => ServiceContext } = {}): RunModule {
  let bound: ServiceContext | null = null;
  const ctx = (): ServiceContext => {
    if (bound) return bound;
    if (opts.ctx) return opts.ctx();
    throw new Error('run module used before register');
  };
  const live = new LiveSteps();
  const stepInputs = new StepInputs(() => ctx().store);
  const steps = new Executor(ctx, live, stepInputs, opts.executor);
  const killedApps = new KilledApps();
  const control = new Control(ctx, live, opts.control, killedApps);
  const stops = new EmergencyStops(ctx, control, opts.stops);
  const worker = new Worker(ctx, steps, opts.worker, live, (app) => control.appKilled(app));
  const health = opts.health ?? contextHealth;
  const parked = new ParkedRuns(ctx);
  const liveRunIds = (): Set<string> => {
    const ids = new Set(live.all().flatMap((e) => (e.runId ? [e.runId] : [])));
    // Decision 93: every run the worker drives (one with one slot).
    for (const id of worker.liveRunIds()) ids.add(id);
    return ids;
  };
  const isLive = (i: { runId: string | null; stepId: string | null }): boolean =>
    (i.runId !== null && liveRunIds().has(i.runId)) ||
    (i.stepId !== null && live.all().some((e) => e.stepId === i.stepId));

  const module: Module = {
    name: 'run',
    register(c: ServiceContext, http: Http): void {
      bound = c;
      http.handle('status', (input, caller) => status(c, input, health, caller));
      // Inbox: finished requests, paged.
      http.handle('history', (input, caller) => history(c, input, caller));
      // plan-ofs WP7a (§7.4): on an OFS install a stop or resume then carries itself into code, off
      // this path (`stops`; a legacy install: nothing more happens). `kill {key}` sets no flag.
      http.handle('kill', async (input, caller) => {
        const r = await kill(c, control, input, caller);
        if ('all' in input || 'app' in input) stops.kick();
        return r;
      });
      http.handle('pause', async (_input, caller) => {
        await control.pause('owner', false, caller.actor);
        stops.kick();
        return { paused: true };
      });
      http.handle('resume', async (input, caller) => {
        if ('app' in input) {
          // v0.8 (inv-83): one app's kill only; the pause stays as it was.
          await control.resumeApp(input.app, caller.actor);
          await stops.requestResume({ kind: 'app', app: input.app });
          return { paused: await control.paused() };
        }
        await control.resume(caller.actor);
        // plan-ofs WP7a: `resume` never clears a code pause by itself; the answer says it holds.
        if (!c.factory.operations?.()) return { paused: false };
        await stops.requestResume({ kind: 'factory' });
        return { paused: await control.paused() };
      });
      http.handle('retry', (input, caller) => retry(c, input, caller));
      http.handle('getStepInput', async (input, caller) =>
        briefForKey(stepInputs, input, async (key) => takeoverRunFor(c, key, caller)),
      );
      http.handle('takeover', (input, caller) => recordTakeover(c, input, caller));
    },
    async tick(c: ServiceContext): Promise<void> {
      await expireWaits(c);
      await worker.tick();
      stops.tick();
    },
    // Decision 93: with more than one live step the worker's runs outlive its tick; the loop's
    // stop waits for them (with one, nothing is in flight once the last tick returned).
    async stop(): Promise<void> {
      await worker.whenIdle();
    },
    async start(c: ServiceContext): Promise<void> {
      bound = c;
      await startUp(c);
      // v0.8 (inv-83): the app kills from the log, before anything is claimed (a failed read is
      // tried again at the next check, and every check fails closed meanwhile).
      try {
        await control.loadBlocks();
        const blocked = control.killedApps.list();
        if (blocked.length > 0) c.log.warn('run.apps_killed', { apps: blocked.length });
      } catch (err) {
        c.log.error('run.app_blocks_unread', { error: err instanceof Error ? err.name : 'unknown' });
      }
    },
  };
  return { module, steps, control, stepInputs, worker, parked, live, isLive, liveRunIds, stops };
}

/**
 * `getStepInput` over HTTP (plan-v0.3 §3.6, `factory brief`; the MCP door's owner session calls
 * it through the invoker): an owner session names an item and gets its accepted brief as a
 * `session` input. A run token never comes here (the MCP door serves it from `forRunToken`).
 */
export async function briefForKey(
  stepInputs: Pick<StepInputs, 'forSession'>,
  input: ActionInput<'getStepInput'>,
  takeoverRun?: (key: string) => Promise<string | null>,
): Promise<ActionOutput<'getStepInput'>> {
  if (input.key === undefined) throw new ApiError('invalid-input', 'name the item: key', 'key-required');
  let brief = await stepInputs.forSession(input.key);
  // An ended item serves nothing, except to a `/session` read with a passed takeover check
  // (v0.2 review M1; `takeoverRunFor`), and then only under v0.2's conditions (`forSession`).
  if (!brief && takeoverRun) {
    const runId = await takeoverRun(input.key);
    if (runId !== null) brief = await stepInputs.forSession(input.key, { takeoverRunId: runId });
  }
  if (!brief) throw new ApiError('not-found', 'no accepted brief for that item', 'no-accepted-brief');
  return brief;
}

/**
 * Start-up (plan-v0.3 §3.3): v0.6, the reaper sweeps first; then every sandbox left from before is destroyed (no step of this process
 * is live yet; its processes end with it) and this worker's claims on `queued` runs are released,
 * so they are claimable at once. `running` runs and steps are left to the crash sweep
 * (`Recovery.sweep`), which requeues or fails them: no `interrupted` marking here. A VM that does
 * not answer does not stop start-up (M4).
 */
export async function startUp(ctx: ServiceContext): Promise<void> {
  // v0.6 (runtime 7): the reaper first, so each orphan it removes is logged `sandbox.reaped`; what
  // it spares (a step row from before still `running`, the crash sweep's) goes below.
  try {
    const r = await ctx.reaper.sweep();
    if (r.sandboxes > 0 || r.proxies > 0 || r.harnesses > 0) ctx.log.warn('run.start_reaped', r);
  } catch (err) {
    ctx.log.error('run.start_reap_failed', { error: err instanceof Error ? err.name : 'unknown' });
  }
  let left: Awaited<ReturnType<ServiceContext['sandbox']['list']>> = [];
  try {
    left = await ctx.sandbox.list();
  } catch (err) {
    ctx.log.error('run.recover_list_failed', { error: err instanceof Error ? err.name : 'unknown' });
  }
  for (const h of left) {
    try {
      await ctx.sandbox.destroy(h);
    } catch {
      ctx.log.error('run.recover_destroy_failed', { runId: h.runId, stepId: h.stepId });
    }
  }
  // Review M2: at start nothing of this process is live, so every step a harness host still holds
  // (the seat box's folder with a stale run token) is a leftover; one would refuse every start.
  for (const host of Object.values(ctx.harnessHosts ?? {})) {
    if (!host?.list) continue;
    try {
      for (const s of await host.list()) {
        try {
          await host.kill(s.runId, s.stepId);
        } catch {
          ctx.log.error('run.recover_harness_kill_failed', { runId: s.runId, stepId: s.stepId });
        }
      }
    } catch (err) {
      ctx.log.error('run.recover_harness_unlisted', { error: err instanceof Error ? err.name : 'unknown' });
    }
  }
  const released = await ctx.store.releaseClaims(ctx.config.workerId);
  if (released > 0) ctx.log.info('run.claims_released', { runs: released });
}

/**
 * The `answer` and `accept` waits past their deadline end `expired` (a failure is logged only).
 * v0.8 (3.5): a `level` wait is read again: back to `queued` when the level holds, `expired` at its deadline.
 */
async function expireWaits(ctx: ServiceContext): Promise<void> {
  try {
    const n = await expireParked(ctx);
    if (n > 0) ctx.log.info('run.waits_expired', { runs: n });
  } catch (err) {
    ctx.log.warn('run.wait_expiry_failed', { error: err instanceof Error ? err.name : 'unknown' });
  }
  try {
    const l = await sweepLevelWaits(ctx);
    if (l.requeued > 0 || l.expired > 0) ctx.log.info('run.level_waits', l);
  } catch (err) {
    ctx.log.warn('run.level_sweep_failed', { error: err instanceof Error ? err.name : 'unknown' });
  }
}

export {
  endsStepOn,
  mcpDoorOf,
  meterModeFor,
  reportedMicros,
  routeChanged,
  runBudgetUsd,
  runCallCap,
  runStartClass,
  selectedRoute,
  stepStartClass,
  watchedMeter,
} from './key-route.js';
export {
  checkedModelKey,
  issueLease,
  LEASE_RULES,
  type LeaseOptions,
  LeaseRefused,
  type LeaseRequest,
  type LeaseSleep,
  type ModelKeyReader,
  readModelKey,
  type StepLease,
  timerSleep,
} from './lease.js';
