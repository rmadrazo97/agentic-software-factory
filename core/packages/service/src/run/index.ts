// The run module (WP-12; plan §12): the worker, start checks, the StepExecutor, the wall clock,
// RunControl, `status`, `retry`, and restart recovery. WP-10's wiring calls
// `createRunParts(() => ctx)` once and puts `steps`, `control` and `stepInputs` in the context;
// the parts read the context lazily, when they work.
import { ApiError } from '@asf/api';
import type { Http, Module, ServiceContext } from '../context.js';
import { kill, retry } from './actions.js';
import { Control, type ControlOptions } from './control.js';
import { Executor, type ExecutorOptions } from './executor.js';
import { LiveSteps } from './live.js';
import { type HealthProvider, status } from './status.js';
import { StepInputs } from './step-inputs.js';
import { Worker, type WorkerOptions } from './worker.js';

export { dailyRunsUsed, runStartChecks, type StartCheckResult } from './checks.js';
export { Control, type ControlOptions } from './control.js';
export { Executor, type ExecutorOptions, harnessConfigHashes } from './executor.js';
export {
  laneOpenPrLimit,
  remainingBudgetMs,
  runnerModelId,
  runTimeoutMs,
  stepMaxTurns,
  utcDayStart,
} from './limits.js';
export { failRun, publishRefusalReason } from './outcome.js';
export { basicHealth, type FactoryHealth, type HealthProvider, prUrl } from './status.js';
export { StepInputs } from './step-inputs.js';
export { Worker, type WorkerOptions } from './worker.js';

export interface RunModuleOptions {
  /** Health for `status`; default: the context's `health.report()` (WP-10). */
  health?: HealthProvider;
  executor?: ExecutorOptions;
  control?: ControlOptions;
  worker?: WorkerOptions;
}

export interface RunModule {
  readonly module: Module;
  readonly steps: Executor;
  readonly control: Control;
  readonly stepInputs: StepInputs;
  readonly worker: Worker;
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
  const control = new Control(ctx, live, opts.control);
  const worker = new Worker(ctx, steps, opts.worker);
  const health = opts.health ?? contextHealth;
  const sweepTexts = textSweeper();

  const module: Module = {
    name: 'run',
    register(c: ServiceContext, http: Http): void {
      bound = c;
      http.handle('status', (input) => status(c, input, health));
      http.handle('kill', (input, caller) => kill(c, control, input, caller));
      http.handle('pause', async (_input, caller) => {
        await control.pause('owner', false, caller.actor);
        return { paused: true };
      });
      http.handle('resume', async (_input, caller) => {
        await control.resume(caller.actor);
        return { paused: false };
      });
      http.handle('retry', (input, caller) => retry(c, input, caller));
      // V3-0 placeholder (wave A): V3-10 serves an item's accepted brief here (`factory brief`,
      // plan-v0.3 §3.6). Refuses, reading nothing.
      http.handle('getStepInput', async () => {
        throw new ApiError('unavailable', 'the brief is not available here yet', 'not-built');
      });
    },
    async tick(c: ServiceContext): Promise<void> {
      await sweepTexts(c);
      await worker.tick();
    },
    async start(c: ServiceContext): Promise<void> {
      bound = c;
      await recover(c);
    },
  };
  return { module, steps, control, stepInputs, worker };
}

/**
 * Restart recovery (§12 "Restart"): first end every sandbox left from before (its processes
 * end with it), then every `running` step fails and every `running` run becomes
 * `failed (interrupted)`; its branch stays. A run waiting on CI or review is not live and is
 * left as it is; this worker's own claims on `queued` runs are released, so they are claimable
 * at once. A VM that does not answer does not stop recovery or the service (M4): the runs fail
 * without it, and the next `create` refuses while a sandbox from before is left.
 */
export async function recover(ctx: ServiceContext): Promise<void> {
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
  const moved = await ctx.store.failInterrupted('service');
  if (moved.length > 0) ctx.log.warn('run.interrupted', { runs: moved.length });
  const released = await ctx.store.releaseClaims(ctx.config.workerId);
  if (released > 0) ctx.log.info('run.claims_released', { runs: released });
}

/** How often the run module deletes expired run text (m7). */
export const TEXT_SWEEP_EVERY_MS = 60 * 60 * 1000;

/** Deletes expired run text at most once per `TEXT_SWEEP_EVERY_MS` (§8 retention). */
export function textSweeper(): (ctx: ServiceContext) => Promise<void> {
  let last: number | null = null;
  return async (ctx) => {
    const now = ctx.clock.now();
    if (last !== null && now.getTime() - last < TEXT_SWEEP_EVERY_MS) return;
    last = now.getTime();
    try {
      const n = await ctx.store.deleteExpiredTexts(now);
      if (n > 0) ctx.log.info('run.texts_expired', { texts: n });
    } catch (err) {
      ctx.log.warn('run.text_sweep_failed', { error: err instanceof Error ? err.name : 'unknown' });
    }
  };
}
