// The tick loop (plan §12): drives every module through `Module.tick`, one module at a time and
// in a fixed order (core, recovery, intake, run, session, publish, review, onboard), so no module's tick ever overlaps
// another's or its own. A failing tick is logged by code and the loop goes on; the next
// iteration starts `intervalMs` after the previous one ended, so a long step delays the loop
// rather than stacking iterations.
//
// #116 (decision 93): with more than one live step (`run.maxLiveSteps` above 1), the run module
// (`OWN_TIMER_MODULES`) also ticks on its own timer, every `intervalMs`, its ticks never
// overlapping. Before, review's tick ran a verify or fix step inline (up to 40 minutes) and held the
// whole iteration, so the run module never got to claim a queued run while a slot sat free. The
// run module's worker already drives its runs beside the loop with more than one live step, and
// registers each run as live before moving it (lifecycle review L2), so its claims beside the
// recovery sweep are the same concurrency it was built for. Review, intake and the sweep keep their
// order. With one live step, nothing changes.
import { REAPER_INTERVAL_MS, type StepInputSource } from '@asf/api';
import type {
  ControlPublisher,
  Digests,
  EgressModule,
  Exporter,
  Gates,
  Handover,
  Module,
  ModuleName,
  Parked,
  Programs,
  Publisher,
  Raises,
  Reaper,
  Recovery,
  Retention,
  Reviewer,
  RunControl,
  ServiceContext,
  ServiceLogger,
  SessionLane,
  StepExecutor,
} from './context.js';
import { EXPORT_TICK_MS } from './observe/export.js';
import { isSchemaBehind, SCHEMA_BEHIND_RULE } from './schema-behind.js';

/** The modules besides core, and the cross-module implementations the context holds (WP-11..14, v0.2). */
export interface ServiceParts {
  modules: Module[];
  steps: StepExecutor;
  control: RunControl;
  stepInputs: StepInputSource;
  publisher: Publisher;
  gates: Gates;
  /** v0.2: the session lane's review slots (`session/`, V2-4). */
  sessionLane: SessionLane;
  /** v0.2: where `accept` and `retry` start a run (`session/`, V2-4). */
  handover: Handover;
  /** v0.2: the verify step and review brief of a pull request head (`review/`, V2-5). */
  reviewer: Reviewer;
  /** v0.3: the crash sweep (`recovery/`, V3-13), over the run module's live steps. */
  recovery: Recovery;
  /** v0.3: parks a run on its questions (`run/`, V3-10). */
  parked: Parked;
  /** v0.3: an onboarding run's control-repo pull request (`onboard/`, V3-14). */
  controlPublisher: ControlPublisher;
  /** v0.3: a merged Program run's children (`program/`, V3-14). */
  programs: Programs;
  /** v0.4: the export tick (`observe/`, V4-6); driven by `createObserveTimers`, not the loop. */
  exporter: Exporter;
  /** v0.4: the weekly digest (`observe/`, V4-7). */
  digests: Digests;
  /** v0.4: text expiry and run-log pruning (`observe/`, V4-8); hourly, by `createObserveTimers`. */
  retention: Retention;
  /** v0.5: agent requests (`raise/`, V5-6); the evidence and expiry ticks are `createRaiseTimers`. */
  raises: Raises;
  /** v0.6: the run's egress plan and its denial collector (`egress/`, V6-8). */
  egress: EgressModule;
  /** v0.6: orphaned sandboxes and proxies (`reaper/`, V6-9); every two minutes by `createReaperTimer`. */
  reaper: Reaper;
}

/**
 * Builds the parts. `ctx` returns the finished context: implementations keep the getter and call
 * it when they work, never while they are being built (the context does not exist yet).
 */
export type ServicePartsFactory = (ctx: () => ServiceContext) => ServiceParts | Promise<ServiceParts>;

/**
 * `session` comes right after `run` (v0.2 §3.3): a queued run is claimed by the `run` tick before
 * the session tick starts its (at most one) review step, so queued runs take the sandbox first.
 * v0.3 §3.3: `recovery` (the crash sweep) runs before `run`, so a run it requeues is claimable in
 * the same iteration; it comes right after `core` (the apply its repo lookup reads). `onboard`
 * registers the `onboard` action only (no tick: the review poller ends onboarding runs).
 * #116: both orderings hold with one live step. With more than one, the run module also ticks on
 * its own timer and its claims run beside the iteration, so a run the sweep requeues is claimed on
 * the next timer tick (at most `intervalMs` later), and steps take free slots in no fixed order.
 */
export const MODULE_ORDER: readonly ModuleName[] = [
  'core',
  'recovery',
  // v0.6: sweeps orphaned sandboxes and proxies at start, after the crash sweep and before the run
  // module (whose start-up sweeps once more, then destroys what its own runs left). No tick.
  'reaper',
  'intake',
  'run',
  'session',
  'publish',
  'review',
  'onboard',
  // v0.4: registers `digest`; no tick (its timers run apart from the loop, V4-9).
  'observe',
  // v0.5: registers `close` (V5-6); no tick (its evidence and expiry timers run apart from the loop).
  'raise',
  // v0.6: no action and no tick (the run worker calls it).
  'egress',
  // v0.8: registers `replay` (V8-10); replays wait behind live work, so it comes last.
  'replay',
];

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

/** #116: with more than one live step, these modules also tick on their own timer (the run worker's claims). */
export const OWN_TIMER_MODULES: readonly ModuleName[] = ['run'];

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

  async function tickModule(m: Module): Promise<void> {
    const t0 = Date.now();
    try {
      await m.tick?.(ctx);
    } catch (e) {
      // #33: a database behind the code is named (rule), not left as a bare error name.
      log.error('tick.failed', {
        module: m.name,
        error: e instanceof Error ? e.name : 'unknown',
        ...(isSchemaBehind(e) ? { rule: SCHEMA_BEHIND_RULE } : {}),
      });
    }
    const ms = Date.now() - t0;
    if (ms > 60_000) log.info('tick.slow', { module: m.name, ms });
  }

  /** #116: more than one live step: the `OWN_TIMER_MODULES` tick on their own timer too. */
  const ownTimed = ordered.filter((m) => OWN_TIMER_MODULES.includes(m.name));
  function ownTimerOn(): boolean {
    return ownTimed.length > 0 && (ctx.config?.run?.maxLiveSteps ?? 1) > 1;
  }
  /** #116: an own-timer module's tick in progress, by module (shared with the iteration's). */
  const inProgress = new Map<ModuleName, Promise<void>>();
  /** Ticks `m` unless its previous tick (from either timer) still runs; never overlaps its own. */
  function tickOnce(m: Module): Promise<void> {
    const running = inProgress.get(m.name);
    if (running) return running;
    const p = tickModule(m).finally(() => {
      inProgress.delete(m.name);
    });
    inProgress.set(m.name, p);
    return p;
  }

  async function iterate(): Promise<void> {
    for (const m of ordered) {
      if (stopping) break;
      if (OWN_TIMER_MODULES.includes(m.name)) await tickOnce(m);
      else await tickModule(m);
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

  let ownTimer: NodeJS.Timeout | null = null;
  /** #116: the own timer: every `intervalMs` after its last tick ended, whatever the iteration does. */
  function scheduleOwn(): void {
    if (!started || stopping) return;
    ownTimer = setTimeout(() => {
      ownTimer = null;
      if (!ownTimerOn()) return scheduleOwn();
      void Promise.all(ownTimed.map((m) => tickOnce(m))).finally(scheduleOwn);
    }, intervalMs);
    ownTimer.unref?.();
  }

  return {
    get running() {
      return started;
    },
    start() {
      if (started) return;
      started = true;
      schedule();
      scheduleOwn();
    },
    tick,
    async stop() {
      started = false;
      stopping = true;
      if (timer) clearTimeout(timer);
      timer = null;
      if (ownTimer) clearTimeout(ownTimer);
      ownTimer = null;
      if (current) await current;
      // #116: an own-timer tick in progress.
      while (inProgress.size > 0) await Promise.all([...inProgress.values()]);
      // Decision 93: what a module still has in flight past its tick (detached runs).
      for (const m of ordered) {
        try {
          await m.stop?.();
        } catch (e) {
          log.error('tick.stop_failed', { module: m.name, error: e instanceof Error ? e.name : 'unknown' });
        }
      }
    },
  };
}

// ---- v0.4: the observe timers (plan-v0.4 3.1 step 2, 3.4, 3.5) ----

/** The retention sweep's period (3.4: hourly; the sweep itself prunes the run log once a day). */
export const SWEEP_EVERY_MS = 60 * 60_000;

export interface ObserveTimerOptions {
  /** Default `EXPORT_TICK_MS` (30 s). The exporter backs off on its own after a failure. */
  exportEveryMs?: number;
  /** Default `SWEEP_EVERY_MS`. */
  sweepEveryMs?: number;
}

export interface ObserveTimers {
  /** Starts both timers; the first export tick and the next sweep come one period later. Idempotent. */
  start(): void;
  /** Stops both timers and waits for a tick or sweep in progress (each is bounded). */
  stop(): Promise<void>;
}

/**
 * The export tick and the retention sweep, each on its own timer and never awaited by the loop
 * that drives runs (telemetry invariant 3, invariant 32): a hanging endpoint or a slow delete
 * delays no step, and a step delays no export. Each timer re-arms after its call ends, so calls
 * never stack. Neither part throws by contract; a throw anyway is logged by name and the timer
 * goes on.
 */
export function createObserveTimers(
  parts: { exporter: Pick<Exporter, 'tick'>; retention: Pick<Retention, 'sweep'> },
  log: ServiceLogger,
  opts: ObserveTimerOptions = {},
): ObserveTimers {
  return createPartTimers(
    [
      { name: 'export', everyMs: opts.exportEveryMs ?? EXPORT_TICK_MS, run: () => parts.exporter.tick() },
      { name: 'retention', everyMs: opts.sweepEveryMs ?? SWEEP_EVERY_MS, run: () => parts.retention.sweep() },
    ],
    log,
    'observe.timer_failed',
  );
}

// ---- v0.5: the raise timers (plan-v0.5 3.2, 3.3) ----

/** How often the evidence check looks for a due raise (one check per call, one at a time). */
export const EVIDENCE_EVERY_MS = 30_000;
/** 3.3: the expiry of undecided public agent items is a daily tick. */
export const RAISE_SWEEP_EVERY_MS = 24 * 60 * 60_000;

export interface RaiseTimerOptions {
  /** Default `EVIDENCE_EVERY_MS`. */
  evidenceEveryMs?: number;
  /** Default `RAISE_SWEEP_EVERY_MS` (daily). */
  sweepEveryMs?: number;
}

/**
 * The evidence re-run and the daily expiry of agent-raised items, on their own timers apart from
 * the loop, as the observe timers. The evidence check takes the sandbox slot without waiting for
 * it (a run's step goes first), stops on pause and kill by itself, and runs one check per call;
 * a command check can take `COMMAND_CHECK_TIMEOUT_MS`, which must not hold up review polling.
 * Neither call throws by contract; a throw anyway is logged by name and the timer goes on.
 */
export function createRaiseTimers(
  raises: Pick<Raises, 'checkEvidence' | 'sweep'>,
  log: ServiceLogger,
  opts: RaiseTimerOptions = {},
): ObserveTimers {
  return createPartTimers(
    [
      { name: 'evidence', everyMs: opts.evidenceEveryMs ?? EVIDENCE_EVERY_MS, run: () => raises.checkEvidence() },
      { name: 'expiry', everyMs: opts.sweepEveryMs ?? RAISE_SWEEP_EVERY_MS, run: () => raises.sweep() },
    ],
    log,
    'raise.timer_failed',
  );
}

// ---- v0.6: the reaper timer (plan-v0.6 §3.5, runtime 7, inv-55) ----

export interface ReaperTimerOptions {
  /** Default `REAPER_INTERVAL_MS` (two minutes). */
  everyMs?: number;
}

/**
 * The reaper's sweep every two minutes, apart from the loop as the other timers: it takes the
 * sandbox slot without waiting (a live step goes first) and never throws by contract; a throw
 * anyway is logged by name. What it reaped is logged by count (`reaper.swept`).
 */
export function createReaperTimer(
  reaper: Pick<Reaper, 'sweep'>,
  log: ServiceLogger,
  opts: ReaperTimerOptions = {},
): ObserveTimers {
  return createPartTimers(
    [
      {
        name: 'reaper',
        everyMs: opts.everyMs ?? REAPER_INTERVAL_MS,
        run: async () => {
          const r = await reaper.sweep();
          if (r.sandboxes > 0 || r.proxies > 0 || r.harnesses > 0) log.warn('reaper.swept', { when: 'timer', ...r });
        },
      },
    ],
    log,
    'reaper.timer_failed',
  );
}

// ---- v0.7: the budget sweep (plan-v0.7 3.3; V7-5) ----

/**
 * How often the budget sweeps: the notices, the 14-day expiry of the budget queue, held runs
 * released in resume order, and the month reloaded. Below the budget's 10-minute snapshot age
 * (`BudgetOptions.snapshotMaxAgeMs`), past which every key-route start fails closed.
 */
export const BUDGET_SWEEP_EVERY_MS = 5 * 60_000;
/** Review fix W3: the first sweep after a start-up whose month load failed. */
export const BUDGET_RETRY_AFTER_FAILED_START_MS = 30_000;

export interface BudgetTimerOptions {
  /** Default `BUDGET_SWEEP_EVERY_MS`; never 10 minutes or more (the month would go stale first). */
  everyMs?: number;
  /**
   * Review fix W3: the longest one sweep is waited on (default: the time left before the month
   * goes stale, 10 minutes − `everyMs`). A sweep past it is logged `budget.sweep_timeout` and the
   * timer goes on (and `stop` returns); the hung call is left to finish or fail by itself.
   */
  timeoutMs?: number;
  /** Review fix W3: the first sweep's delay (default `everyMs`); shorter after a failed start-up load. */
  firstMs?: number;
}

/**
 * The budget's sweep every five minutes, apart from the loop as the other timers: a long step that
 * holds the loop never lets the month go stale (a stale month refuses every key-route start, and a
 * running run's next step with it). `sweep` never throws by contract; a throw anyway is logged by name.
 */
export function createBudgetTimer(
  ctx: Pick<ServiceContext, 'budget' | 'clock'>,
  log: ServiceLogger,
  opts: BudgetTimerOptions = {},
): ObserveTimers {
  const everyMs = opts.everyMs ?? BUDGET_SWEEP_EVERY_MS;
  if (!(everyMs > 0 && everyMs < 10 * 60_000))
    throw new RangeError('the budget sweep must run more often than every 10 minutes');
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000 - everyMs;
  const run = async (): Promise<void> => {
    let t: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      t = setTimeout(() => resolve('late'), timeoutMs);
      t.unref?.();
    });
    const sweep = ctx.budget.sweep(ctx.clock.now()).then(() => 'done' as const);
    sweep.catch(() => undefined);
    try {
      if ((await Promise.race([sweep, late])) === 'late') log.error('budget.sweep_timeout', { afterMs: timeoutMs });
    } finally {
      clearTimeout(t);
    }
  };
  return createPartTimers(
    [{ name: 'budget', everyMs, ...(opts.firstMs !== undefined ? { firstMs: opts.firstMs } : {}), run }],
    log,
    'budget.timer_failed',
  );
}

interface PartTimer {
  name: string;
  everyMs: number;
  /** The first call's delay (default `everyMs`). */
  firstMs?: number;
  run: () => Promise<unknown>;
}

/** Timers that re-arm after each call ends (never stacking); a throw is logged as `failEvent` by name. */
function createPartTimers(timers: readonly PartTimer[], log: ServiceLogger, failEvent: string): ObserveTimers {
  const handles = new Map<string, NodeJS.Timeout>();
  const inFlight = new Set<Promise<void>>();
  let started = false;

  function arm(t: PartTimer, first = false): void {
    if (!started) return;
    const h = setTimeout(
      () => {
        handles.delete(t.name);
        const p: Promise<void> = t
          .run()
          .then(
            () => undefined,
            (e: unknown) => log.error(failEvent, { part: t.name, error: e instanceof Error ? e.name : 'unknown' }),
          )
          .finally(() => {
            inFlight.delete(p);
            arm(t);
          });
        inFlight.add(p);
      },
      first && t.firstMs !== undefined ? t.firstMs : t.everyMs,
    );
    h.unref?.();
    handles.set(t.name, h);
  }

  return {
    start() {
      if (started) return;
      started = true;
      for (const t of timers) arm(t, true);
    },
    async stop() {
      started = false;
      for (const h of handles.values()) clearTimeout(h);
      handles.clear();
      await Promise.all([...inFlight]);
    },
  };
}

// ---- v0.8 agentic defence: the watch's daily timer and the hook ledger's purge (VS-6) ----

/** How often the watch looks whether an app's daily run is due (it runs each app once per UTC day). */
export const DEP_WATCH_TICK_MS = 60_000;
/** How often expired hook-ledger rows are deleted (they are 7 days old; hourly is plenty). */
export const HOOK_LEDGER_PURGE_MS = 60 * 60_000;

export interface DefenceTimerOptions {
  /** Default `DEP_WATCH_TICK_MS`. */
  watchEveryMs?: number;
  /** Default `HOOK_LEDGER_PURGE_MS`. */
  purgeEveryMs?: number;
  /** v1.x TRG: the clock's tick, default `SCHEDULE_TICK_MS`. */
  scheduleEveryMs?: number;
}

/** v1.x TRG: how often the clock looks at the schedules (a due time is a whole minute). */
export const SCHEDULE_TICK_MS = 60_000;

/**
 * The dependency watch's daily timer (no clock module: a tick that runs each watched app once per
 * UTC day from `depWatch.hourUtc`, `tickDepWatch`) and the hook ledger's purge, apart from the loop
 * as the other timers. Each is armed only when its module is on (`ServiceContext.defence`); off,
 * there is no timer at all (inv-X-1). Neither throws by contract; a throw is logged by name.
 */
export function createDefenceTimers(
  parts: {
    watch: (() => Promise<unknown>) | null;
    purge: (() => Promise<unknown>) | null;
    /** v1.x TRG: the clock (`tickSchedules`), only while `DeployConfig.schedules` names a lane. */
    schedules?: (() => Promise<unknown>) | null;
    /** v1.x ASK: the ask log's daily expiry, only while `ask` is served. */
    askExpire?: (() => Promise<unknown>) | null;
  },
  log: ServiceLogger,
  opts: DefenceTimerOptions = {},
): ObserveTimers {
  const timers: PartTimer[] = [];
  if (parts.schedules)
    timers.push({ name: 'schedules', everyMs: opts.scheduleEveryMs ?? SCHEDULE_TICK_MS, run: parts.schedules });
  if (parts.askExpire)
    timers.push({ name: 'ask-expire', everyMs: 24 * 3_600_000, firstMs: 60_000, run: parts.askExpire });
  if (parts.watch) timers.push({ name: 'depwatch', everyMs: opts.watchEveryMs ?? DEP_WATCH_TICK_MS, run: parts.watch });
  if (parts.purge)
    timers.push({ name: 'hook-ledger', everyMs: opts.purgeEveryMs ?? HOOK_LEDGER_PURGE_MS, run: parts.purge });
  return createPartTimers(timers, log, 'defence.timer_failed');
}
