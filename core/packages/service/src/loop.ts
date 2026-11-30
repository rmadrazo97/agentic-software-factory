// The tick loop (plan §12): drives every module through `Module.tick`, one module at a time and
// in a fixed order (core, intake, run, publish, review), so no module's tick ever overlaps
// another's or its own. A failing tick is logged by code and the loop goes on; the next
// iteration starts `intervalMs` after the previous one ended, so a long step delays the loop
// rather than stacking iterations.
import type { StepInputSource } from '@asf/api';
import type {
  Gates,
  Module,
  ModuleName,
  Publisher,
  RunControl,
  ServiceContext,
  ServiceLogger,
  StepExecutor,
} from './context.js';

/** The modules besides core, and the cross-module implementations the context holds (WP-11..14). */
export interface ServiceParts {
  modules: Module[];
  steps: StepExecutor;
  control: RunControl;
  stepInputs: StepInputSource;
  publisher: Publisher;
  gates: Gates;
}

/**
 * Builds the parts. `ctx` returns the finished context: implementations keep the getter and call
 * it when they work, never while they are being built (the context does not exist yet).
 */
export type ServicePartsFactory = (ctx: () => ServiceContext) => ServiceParts | Promise<ServiceParts>;

export const MODULE_ORDER: readonly ModuleName[] = ['core', 'intake', 'run', 'publish', 'review'];

export interface LoopOptions {
  /** Pause between iterations (default 2 s). */
  intervalMs?: number;
}

export interface Loop {
  /** Starts the timer. Idempotent. */
  start(): void;
  /** Runs one iteration now, or joins the one in progress. */
  tick(): Promise<void>;
  /** Stops the timer and waits for the iteration in progress. */
  stop(): Promise<void>;
  readonly running: boolean;
}

export const DEFAULT_LOOP_INTERVAL_MS = 2000;

/** Sorts modules into `MODULE_ORDER`; refuses duplicates. */
export function orderModules(modules: readonly Module[]): Module[] {
  const seen = new Set<ModuleName>();
  for (const m of modules) {
    if (seen.has(m.name)) throw new Error(`module ${m.name} given twice`);
    seen.add(m.name);
  }
  return [...modules].sort((a, b) => MODULE_ORDER.indexOf(a.name) - MODULE_ORDER.indexOf(b.name));
}

export function createLoop(
  ctx: ServiceContext,
  modules: readonly Module[],
  log: ServiceLogger,
  opts: LoopOptions = {},
): Loop {
  const ordered = orderModules(modules).filter((m) => typeof m.tick === 'function');
  const intervalMs = opts.intervalMs ?? DEFAULT_LOOP_INTERVAL_MS;
  let current: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let started = false;
  let stopping = false;

  async function iterate(): Promise<void> {
    for (const m of ordered) {
      if (stopping) break;
      const t0 = Date.now();
      try {
        await m.tick?.(ctx);
      } catch (e) {
        log.error('tick.failed', { module: m.name, error: e instanceof Error ? e.name : 'unknown' });
      }
      const ms = Date.now() - t0;
      if (ms > 60_000) log.info('tick.slow', { module: m.name, ms });
    }
  }

  function tick(): Promise<void> {
    if (!current) {
      current = iterate().finally(() => {
        current = null;
      });
    }
    return current;
  }

  function schedule(): void {
    if (!started) return;
    timer = setTimeout(() => {
      timer = null;
      void tick().finally(schedule);
    }, intervalMs);
    timer.unref?.();
  }

  return {
    get running() {
      return started;
    },
    start() {
      if (started) return;
      started = true;
      schedule();
    },
    tick,
    async stop() {
      started = false;
      stopping = true;
      if (timer) clearTimeout(timer);
      timer = null;
      if (current) await current;
    },
  };
}
