// The run worker (plan §12 "queued" → "running" → "waiting (ci)"). Each tick: unless paused or a
// step is live, claim the oldest queued run (`FOR UPDATE SKIP LOCKED`), run the start checks,
// move it to `running` (refused if a pause landed meanwhile), run its build step, publish
// through WP-13 (unless a kill landed meanwhile), and move it on. A refused run stays queued
// (claim released) unless it can never pass; `run.start_refused` is logged once per run and
// refusal, not on every tick. A step row left `running` by a failed end is reaped first.
import {
  type BuildInput,
  CI_WAIT_EXPIRY_DAYS,
  type Run,
  type StartCheck,
  type StepReport,
  StepReportSchema,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import { type ServiceContext, StartRefused, StepPaused } from '../context.js';
import { runStartChecks } from './checks.js';
import type { Executor } from './executor.js';
import { remainingBudgetMs } from './limits.js';
import { failRun, publishRefusalReason } from './outcome.js';

export interface WorkerOptions {
  /** Claim lease while a claimed run is checked (default 5 minutes). */
  leaseMs?: number;
  /** Queued runs looked at per tick, so one app's full lane does not starve another (default 20). */
  maxClaimsPerTick?: number;
  /**
   * When true, `tick` starts the run and returns at once; the next tick is a no-op while it is in
   * flight (`whenIdle` awaits it). Default false: `tick` returns when the build step is done.
   */
  detach?: boolean;
}

/**
 * Checks that refuse every queued run alike: no point claiming the next one this tick. Never a
 * check that depends on the run itself (its model, its app), or one run would block the queue.
 * `lane-full` is here because v0.1 has one request lane, which every queued run is on.
 */
const GLOBAL_CHECKS: readonly StartCheck[] = [
  'paused',
  'extra-usage-unconfirmed',
  'daily-cap',
  'limits-over-ceiling',
  'lane-full',
];

const DAY_MS = 24 * 60 * 60 * 1000;

export class Worker {
  private inFlight: Promise<void> | null = null;
  private readonly lastRefusal = new Map<string, string>();
  private readonly leaseMs: number;
  private readonly maxClaims: number;
  private readonly detach: boolean;

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly steps: Pick<Executor, 'reapOrphanStep'>,
    opts: WorkerOptions = {},
  ) {
    this.leaseMs = opts.leaseMs ?? 5 * 60_000;
    this.maxClaims = opts.maxClaimsPerTick ?? 20;
    this.detach = opts.detach ?? false;
  }

  async tick(): Promise<void> {
    if (this.inFlight) return;
    const p = this.claimAndRun()
      .catch((err: unknown) => {
        this.ctx().log.error('run.worker_error', { error: err instanceof Error ? err.name : 'unknown' });
      })
      .finally(() => {
        this.inFlight = null;
      });
    this.inFlight = p;
    if (!this.detach) await p;
  }

  /** Resolves when no run is in flight. */
  async whenIdle(): Promise<void> {
    await this.inFlight;
  }

  private async claimAndRun(): Promise<void> {
    const ctx = this.ctx();
    if ((await ctx.store.getFactoryState()).paused) return;
    if (!ctx.factory.current()) return;
    // A live step holds the slot; a `running` row nobody owns is ended here, not waited on (M5).
    if (!(await this.steps.reapOrphanStep())) return;

    const refused: Run[] = [];
    let chosen: {
      run: Run;
      item: WorkItem;
      config: NonNullable<ReturnType<ServiceContext['factory']['current']>>;
    } | null = null;
    try {
      for (let n = 0; n < this.maxClaims && !chosen; n += 1) {
        const run = await ctx.store.claimNextRun({
          workerId: ctx.config.workerId,
          now: ctx.clock.now(),
          leaseMs: this.leaseMs,
        });
        if (!run) break;
        const item = await ctx.store.getWorkItem(run.workItemId);
        if (!item) {
          refused.push(run);
          continue;
        }
        const checks = await runStartChecks(ctx, run, item);
        if (checks.ok) {
          this.lastRefusal.delete(run.id);
          chosen = { run, item, config: checks.config };
          break;
        }
        await this.logRefusal(run, checks.check, checks.rules);
        if (checks.fatal) await failRun(ctx, run.id, 'preflight');
        else refused.push(run);
        if (GLOBAL_CHECKS.includes(checks.check)) break;
      }
    } finally {
      for (const r of refused) await ctx.store.releaseClaim(r.id, ctx.config.workerId).catch(() => undefined);
    }
    if (chosen) await this.start(chosen.run, chosen.item, chosen.config);
  }

  private async logRefusal(run: Run, check: StartCheck, rules: string[]): Promise<void> {
    const sig = `${check}:${rules.join(',')}`;
    if (this.lastRefusal.get(run.id) === sig) return;
    this.lastRefusal.set(run.id, sig);
    await this.ctx().store.appendLog({
      event: 'run.start_refused',
      data: { check, rules },
      workItemId: run.workItemId,
      runId: run.id,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: 'service',
    });
  }

  private async start(
    claimed: Run,
    item: WorkItem,
    config: NonNullable<ReturnType<ServiceContext['factory']['current']>>,
  ): Promise<void> {
    const ctx = this.ctx();
    let run: Run;
    try {
      // Invariant 16 (M1): the move reads the pause flag under a share lock, so a pause (or a
      // `kill --all`) during the start checks leaves the run queued.
      run = await ctx.store.moveRun(claimed.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        unlessPaused: true,
        item: { from: 'queued', to: 'running' },
      });
    } catch (err) {
      // Paused, or killed, between the claim and here.
      if (err instanceof StoreConflictError) {
        await ctx.store.releaseClaim(claimed.id, ctx.config.workerId).catch(() => undefined);
        return;
      }
      throw err;
    }

    const budgetMs = remainingBudgetMs(run, config);
    if (budgetMs <= 0) {
      await failRun(ctx, run.id, 'limit');
      return;
    }
    const brief = await ctx.store.getBrief(run.briefId);
    const repo = config.apps[run.app]?.repo;
    if (brief?.status !== 'accepted' || !repo) {
      // Invariant 13: the run reads only its stored, accepted snapshot; nothing else will do.
      await failRun(ctx, run.id, 'preflight');
      return;
    }
    const input: BuildInput = {
      kind: 'build',
      key: item.key,
      app: run.app,
      brief: { title: brief.body.title, intent: brief.body.intent, acceptance: [...brief.body.acceptance] },
    };

    let res: Awaited<ReturnType<ServiceContext['steps']['runStep']>>;
    try {
      res = await ctx.steps.runStep({
        kind: 'build',
        workItemId: item.id,
        runId: run.id,
        stdinText: ctx.pack.stdin.build,
        input,
        checkout: { repo, commit: run.appCommit },
        budgetMs,
      });
    } catch (err) {
      if (err instanceof StepPaused) {
        // Paused after the run turned `running` but before its step began: nothing ran. A
        // `kill --all` has cancelled it already; a plain pause ends it as a restart would.
        await failRun(ctx, run.id, 'interrupted');
        return;
      }
      if (err instanceof StartRefused) {
        await this.logRefusal(run, err.check, err.rules);
        await failRun(ctx, run.id, err.check === 'sandbox-refused' ? 'sandbox' : 'preflight');
        return;
      }
      ctx.log.error('run.step_error', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
      await failRun(ctx, run.id, 'sandbox');
      return;
    }

    // A kill cancelled the run and ended the step: nothing is published.
    if (res.killed) return;

    if (res.timedOut) {
      // §7, §12: at the limit, publish what exists, then fail with `limit`.
      let reason: 'limit' | ReturnType<typeof publishRefusalReason> = 'limit';
      if (res.worktree) {
        const pub = await this.publish(run, res.stepId, res.worktree);
        if (pub === 'ended') return;
        if (pub?.kind === 'refused') reason = publishRefusalReason(pub.check);
      }
      await failRun(ctx, run.id, reason);
      return;
    }

    const report = res.result.ok ? StepReportSchema.safeParse(res.result.structured) : null;
    if (!report?.success) {
      await failRun(ctx, run.id, 'harness');
      return;
    }
    if (!res.worktree) {
      await failRun(ctx, run.id, 'sandbox');
      return;
    }
    // The validated claim goes into the PR body (§6 "Agent's claim (not verified)"); WP-13 masks it.
    const pub = await this.publish(run, res.stepId, res.worktree, report.data);
    if (pub === 'ended') return;
    if (!pub) {
      await failRun(ctx, run.id, 'sandbox');
      return;
    }
    if (pub.kind === 'refused') {
      await failRun(ctx, run.id, publishRefusalReason(pub.check));
      return;
    }
    if (pub.kind === 'unchanged') {
      // The agent changed nothing: there is nothing to review.
      await failRun(ctx, run.id, 'harness');
      return;
    }
    try {
      await ctx.store.moveRun(run.id, {
        from: 'running',
        to: 'waiting',
        waitKind: 'ci',
        expiresAt: new Date(ctx.clock.now().getTime() + CI_WAIT_EXPIRY_DAYS * DAY_MS),
        actor: 'service',
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
    }
  }

  /** Re-read right before a publish: a run a kill cancelled meanwhile publishes nothing. */
  private async stillRunning(runId: string): Promise<boolean> {
    return (await this.ctx().store.getRun(runId))?.state === 'running';
  }

  /**
   * Publishes through WP-13, held live (isolation review 5): a kill that lands now aborts the
   * publish and waits for it, so nothing is pushed or opened once the kill returns. `ended`
   * when the run left `running` (a kill after the step ended, m1, or during the publish); null
   * when publishing threw otherwise (the run fails; nothing half-done is assumed).
   */
  private async publish(
    run: Run,
    stepId: string,
    worktree: NonNullable<Awaited<ReturnType<ServiceContext['steps']['runStep']>>['worktree']>,
    report: StepReport | null = null,
  ): Promise<Awaited<ReturnType<ServiceContext['publisher']['publishStep']>> | 'ended' | null> {
    const ctx = this.ctx();
    // Decided while still held: a kill waiting on this publish has not cancelled the run yet.
    return ctx.steps.holdLive({ runId: run.id, workItemId: run.workItemId, stepId }, async (signal) => {
      const ended = async () => signal.aborted || !(await this.stillRunning(run.id));
      if (await ended()) return 'ended' as const;
      try {
        return await ctx.publisher.publishStep(run.id, stepId, worktree, { report, signal });
      } catch (err) {
        // The publisher refuses (`run-ended`) once a kill landed: the kill's doing, not an error.
        if (await ended()) return 'ended' as const;
        ctx.log.error('run.publish_error', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
        return null;
      }
    });
  }
}
