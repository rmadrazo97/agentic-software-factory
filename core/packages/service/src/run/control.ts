// RunControl (plan §10 `kill`, `pause`, `resume`; §12; invariants 7 and 16). A kill ends the
// live step through the sandbox seam's `destroy`, which ends every process the run user owns,
// before the run is cancelled; the executor then publishes nothing for that step. v0.6: the run's
// proxy is stopped first and the harness host's step killed before the sandbox goes.
import { type Actor, canMoveItem, type Run, type RunReason, StoreConflictError, TERMINAL_RUN_STATES } from '@asf/api';
import type { RunControl, ServiceContext } from '../context.js';
import type { LiveEntry, LiveSteps } from './live.js';
import { killPlaces } from './places.js';

/**
 * v0.8 (3.1, inv-83): the apps whose claims an app kill blocks, in this process. The worker cancels
 * a claimed run of a blocked app instead of starting it; `resume` lifts every block. The kill also
 * cancels every active run of the app, so after a restart (the block is not stored) nothing of the
 * app is left to claim: a new run needs a person's request, accept or retry again.
 */
export class KilledApps {
  private readonly apps = new Set<string>();
  block(app: string): void {
    this.apps.add(app);
  }
  has(app: string): boolean {
    return this.apps.has(app);
  }
  clear(): void {
    this.apps.clear();
  }
  list(): string[] {
    return [...this.apps].sort();
  }
}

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
    // v0.8: `resume` lifts the app blocks too (the one way to start an app's runs again in-process).
    this.killedApps.clear();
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
