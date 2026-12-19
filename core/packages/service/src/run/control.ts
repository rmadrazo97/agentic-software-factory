// RunControl (plan §10 `kill`, `pause`, `resume`; §12; invariants 7 and 16). A kill ends the
// live step through the sandbox seam's `destroy`, which ends every process the run user owns,
// before the run is cancelled; the executor then publishes nothing for that step. v0.6: the run's
// proxy is stopped first and the harness host's step killed before the sandbox goes.
import {
  type Actor,
  canMoveItem,
  type Run,
  type RunLogEntry,
  type RunReason,
  StoreConflictError,
  TERMINAL_RUN_STATES,
} from '@asf/api';
import type { RunControl, ServiceContext } from '../context.js';
import type { LiveEntry, LiveSteps } from './live.js';
import { killPlaces } from './places.js';

/**
 * v0.8 (3.1, inv-83): the apps an app kill blocks. The block is the run log's own record: a
 * `kill_switch {scope: 'app', app}` row blocks the app, a later `factory.resumed {app}` lifts that
 * app's block and a later `factory.resumed {}` (`resume`) lifts every block. It is read from the log
 * once per process (`load`), so it survives a restart, and kept in memory as this process kills or
 * resumes (v0.8 reviews: security 3, correctness 5).
 */
export class KilledApps {
  private readonly apps = new Set<string>();
  /** Bumped on every in-process change, so a load that raced one reads again. */
  private generation = 0;
  block(app: string): void {
    this.apps.add(app);
    this.generation += 1;
  }
  unblock(app: string): void {
    this.apps.delete(app);
    this.generation += 1;
  }
  has(app: string): boolean {
    return this.apps.has(app);
  }
  clear(): void {
    this.apps.clear();
    this.generation += 1;
  }
  list(): string[] {
    return [...this.apps].sort();
  }
  get changes(): number {
    return this.generation;
  }
  /** Replaces the set with what the log says (`blocksFromLog`). */
  replace(apps: Iterable<string>): void {
    this.apps.clear();
    for (const a of apps) this.apps.add(a);
  }
}

/** The log events that carry an app block, oldest first (`blocksFromLog`). */
export const APP_BLOCK_EVENTS = ['kill_switch', 'factory.resumed'] as const;

/** The blocked apps after `rows` (oldest first), as `KilledApps` documents. Pure. */
export function blocksFromLog(rows: readonly Pick<RunLogEntry, 'event' | 'data'>[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const data = (r.data ?? {}) as { scope?: unknown; app?: unknown };
    if (r.event === 'kill_switch' && data.scope === 'app' && typeof data.app === 'string') out.add(data.app);
    else if (r.event === 'factory.resumed') {
      if (typeof data.app === 'string') out.delete(data.app);
      else out.clear();
    }
  }
  return out;
}

/** Page size of the block read (the store's largest `digestRows` page). */
const BLOCK_PAGE = 50_000;

export interface ControlOptions {
  /** How long a kill waits for the executor to wind the step down after `destroy`. Default 60 s. */
  killWaitMs?: number;
}

type KillReason = Extract<RunReason, 'killed' | 'expired' | 'closed'>;

export class Control implements RunControl {
  private readonly killWaitMs: number;

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly live: LiveSteps,
    opts: ControlOptions = {},
    /** v0.8: the app blocks the worker reads (shared with it by `createRunModule`). */
    readonly killedApps: KilledApps = new KilledApps(),
  ) {
    this.killWaitMs = opts.killWaitMs ?? 60_000;
  }

  /**
   * v0.8 (3.1, inv-83): the app level of the kill switch. Blocks the app's claims first (so no run
   * of it starts meanwhile), then ends every live step of the app (its proxy stopped, harness killed,
   * sandbox destroyed: `endLive`), triage and session reviews of its items included, and cancels
   * every active run of the app (`killed`). Another app's step runs on. Logs `kill_switch {scope:
   * 'app', app}` once. Returns the cancelled runs and whether a live step was ended.
   */
  async killApp(app: string, actor: Actor): Promise<{ cancelled: Run[]; killedLive: boolean }> {
    const store = this.ctx().store;
    await this.loadBlocks().catch(() => undefined);
    this.killedApps.block(app);
    const runApp = new Map<string, string | null>();
    const appOf = async (e: LiveEntry): Promise<string | null> => {
      const key = e.runId ?? `item:${e.workItemId}`;
      if (!runApp.has(key)) {
        try {
          const owner = e.runId ? await store.getRun(e.runId) : await store.getWorkItem(e.workItemId);
          runApp.set(key, owner?.app ?? null);
        } catch {
          runApp.set(key, null);
        }
      }
      return runApp.get(key) ?? null;
    };
    const mine: LiveEntry[] = [];
    for (const e of this.live.all()) if ((await appOf(e)) === app) mine.push(e);
    const killedLive = await this.endLive(mine);
    const runIds = new Set(mine.flatMap((e) => (e.runId ? [e.runId] : [])));
    for (const r of await store.listRuns({ states: ['queued', 'running', 'waiting'], app })) runIds.add(r.id);
    const cancelled: Run[] = [];
    for (const runId of runIds) {
      const run = await this.cancel(runId, 'killed', actor);
      if (run) cancelled.push(run);
    }
    await store.appendLog({
      event: 'kill_switch',
      data: { scope: 'app', killLive: killedLive, app },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'cancelled',
      reason: 'killed',
      actor,
    });
    return { cancelled, killedLive };
  }

  async kill(runId: string, reason: KillReason, actor: Actor): Promise<void> {
    await this.killRun(runId, reason, actor);
  }

  /** `kill` with what happened: whether a live step was ended and whether the run was cancelled now. */
  async killRun(runId: string, reason: KillReason, actor: Actor): Promise<{ killedLive: boolean; run: Run | null }> {
    const killedLive = await this.endLive(this.live.ofRun(runId));
    const run = await this.cancel(runId, reason, actor);
    if (reason === 'killed' && (run || killedLive)) {
      const r = run ?? (await this.ctx().store.getRun(runId));
      await this.ctx().store.appendLog({
        event: 'kill_switch',
        data: { scope: 'run', killLive: killedLive },
        workItemId: r?.workItemId ?? null,
        runId,
        stepId: null,
        decision: 'cancelled',
        reason: 'killed',
        actor,
      });
    }
    return { killedLive, run };
  }

  async pause(reason: string, killLive: boolean, actor: Actor): Promise<void> {
    await this.pauseAll(reason, killLive, actor);
  }

  /** `pause` with what happened (for the `kill --all` answer). */
  async pauseAll(
    reason: string,
    killLive: boolean,
    actor: Actor,
  ): Promise<{ cancelled: Run[]; killedLiveStep: boolean }> {
    const store = this.ctx().store;
    // Pause first, so no claim starts while the live step is being ended.
    await store.setPaused({ paused: true, reason, killLive, actor });
    if (!killLive) return { cancelled: [], killedLiveStep: false };
    const entries = this.live.all();
    const killedLiveStep = await this.endLive(entries);
    // Live means `running` (§12): a run moved to `running` before the pause whose step has not
    // registered yet (or has ended and not yet published) is cancelled too (M1). The worker's
    // start move is ordered against `setPaused`, so no run turns `running` after this read.
    const runIds = new Set(entries.flatMap((e) => (e.runId ? [e.runId] : [])));
    for (const r of await store.listRuns({ states: ['running'] })) runIds.add(r.id);
    const cancelled: Run[] = [];
    for (const runId of runIds) {
      const run = await this.cancel(runId, 'killed', actor);
      if (run) cancelled.push(run);
    }
    await store.appendLog({
      event: 'kill_switch',
      data: { scope: 'factory', killLive: true },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'cancelled',
      reason: 'killed',
      actor,
    });
    return { cancelled, killedLiveStep };
  }

  async resume(actor: Actor): Promise<void> {
    await this.ctx().store.setPaused({ paused: false, reason: null, killLive: false, actor });
    // v0.8: `resume` lifts the app blocks too (its `factory.resumed {}` row lifts them in the log).
    this.killedApps.clear();
  }

  /**
   * v0.8 (correctness review 5): lifts one app's block and nothing else (the factory stays paused if
   * it was). Logs `factory.resumed {app}`, the log's record of the lift. False: the app was not blocked.
   */
  async resumeApp(app: string, actor: Actor): Promise<boolean> {
    if (!(await this.appKilled(app))) return false;
    await this.ctx().store.appendLog({
      event: 'factory.resumed',
      data: { app },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor,
    });
    this.killedApps.unblock(app);
    return true;
  }

  /**
   * v0.8 (inv-83): whether an app kill blocks `app` now, read from the log once per process. A log
   * that cannot be read throws, so a caller starts nothing (fail closed).
   */
  async appKilled(app: string): Promise<boolean> {
    await this.loadBlocks();
    if (this.killedApps.has(app)) return true;
    // plan-ofs WP7a (§7.4): the effective pause of the app's scope is its block OR the applied code's
    // `pausedApps` (read from the store, so it holds from the first claim after a restart). A legacy
    // install's state has no `operations`: false, as before.
    return (await this.ctx().store.getFactoryState()).operations?.codePausedApps.includes(app) ?? false;
  }

  /** The apps blocked now (sorted). */
  async killedAppList(): Promise<string[]> {
    await this.loadBlocks();
    return this.killedApps.list();
  }

  private loading: Promise<void> | null = null;
  private loaded = false;

  /** Reads the blocks from the log once; a failed read is tried again at the next call. */
  loadBlocks(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    this.loading ??= this.readBlocks().then(
      () => {
        this.loaded = true;
        this.loading = null;
      },
      (e: unknown) => {
        this.loading = null;
        throw e;
      },
    );
    return this.loading;
  }

  private async readBlocks(): Promise<void> {
    const ctx = this.ctx();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = this.killedApps.changes;
      const rows: RunLogEntry[] = [];
      let from = new Date(0);
      let lastId = 0;
      // A little past now: a row written this millisecond is read too.
      const to = new Date(ctx.clock.now().getTime() + 60_000);
      for (;;) {
        const page = await ctx.store.digestRows({ from, to, events: APP_BLOCK_EVENTS, limit: BLOCK_PAGE });
        const fresh = page.filter((r) => r.id > lastId);
        rows.push(...fresh);
        const last = page.at(-1);
        if (page.length < BLOCK_PAGE || fresh.length === 0 || !last) break;
        lastId = Math.max(lastId, ...fresh.map((r) => r.id));
        from = last.at;
      }
      rows.sort((a, b) => a.id - b.id);
      // An in-process kill or resume during the read: read again so its row is in.
      if (this.killedApps.changes !== before) continue;
      this.killedApps.replace(blocksFromLog(rows));
      return;
    }
    throw new Error('app blocks kept changing while they were read');
  }

  async paused(): Promise<boolean> {
    return (await this.ctx().store.getFactoryState()).paused;
  }

  /**
   * Marks each entry killed, stops its proxy, kills its harness and destroys its sandbox (every
   * process ends), then waits for the
   * executor to end the step row. Returns whether any entry was live.
   */
  private async endLive(entries: LiveEntry[]): Promise<boolean> {
    if (entries.length === 0) return false;
    const ctx = this.ctx();
    for (const e of entries) {
      e.kill();
      // v0.6 (runtime, plan-v0.6 §3.5): the proxy first, then the harness host (the seat box,
      // which `destroy` no longer reaches), then the sandbox.
      await killPlaces(ctx, e);
    }
    // An entry still waiting for the slot (no step row yet) stops at its first check: no wait.
    const started = entries.filter((e) => e.stepId !== null);
    let timer: NodeJS.Timeout | undefined;
    const waited = await Promise.race([
      Promise.all(started.map((e) => e.done)).then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), this.killWaitMs);
      }),
    ]);
    clearTimeout(timer);
    if (!waited) ctx.log.error('run.kill_wait_timeout', {});
    return true;
  }

  /** Cancels the run and its item. Null when the run had already ended (idempotent). */
  private async cancel(runId: string, reason: KillReason, actor: Actor): Promise<Run | null> {
    const store = this.ctx().store;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const run = await store.getRun(runId);
      if (!run) throw new StoreConflictError('not-found', 'run not found');
      if (TERMINAL_RUN_STATES.includes(run.state)) return null;
      const item = await store.getWorkItem(run.workItemId);
      try {
        return await store.moveRun(runId, {
          from: run.state,
          to: 'cancelled',
          reason,
          actor,
          // An item with a live run is never `failed` (a new run always moves its item to `queued` first), so
          // `failed -> cancelled` (allowed for the owner's `cancel` since #239) is unreachable here.
          ...(item && canMoveItem(item.state, 'cancelled') ? { item: { from: item.state, to: 'cancelled' } } : {}),
        });
      } catch (err) {
        // The run or item moved under us (the worker finished a step): read again.
        if (!(err instanceof StoreConflictError && err.code === 'state')) throw err;
      }
    }
    throw new StoreConflictError('state', 'run kept moving; kill not applied');
  }
}
