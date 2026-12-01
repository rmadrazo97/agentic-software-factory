// The crash sweep (plan-v0.3 §3.3, invariant 23): the only restart handling. At start-up and on
// each tick, every `running` run with no step live in this process lost its step to a crash:
//   1. its stale step ends `killed` and every sandbox `Sandbox.list(runId)` returns is destroyed;
//   2. with attempts left and the forge branch where the run left it (or no branch and no head),
//      the run and item go `queued`, `attempts + 1` (`store.requeueRun`): the step is redone from
//      that head;
//   3. otherwise `failed (interrupted)`: a moved branch fails closed.
// Missing data never requeues (invariant 16): a sandbox that will not go, no applied
// configuration, or an unreadable forge leaves the run `running` for the next sweep. A stale
// run-less step (triage, a session review's `verify`) is failed as before (V2-7).
import {
  type AppliedConfigView,
  canonicalRepoOfRun,
  type RepoLookup,
} from './repo.js';
import {
  MAX_ATTEMPTS,
  type Repo,
  type Run,
  type RunStep,
  StoreConflictError,
} from '@asf/api';
import type { Recovery, ServiceContext } from '../context.js';
import { runTimeoutMs } from '../run/limits.js';
import { failRun } from '../run/outcome.js';
import { decideRequeue } from './decide.js';

/**
 * Whether this process holds the run or step now (a live step, a publish held live, a step about
 * to take the sandbox slot). The sweep never touches what this returns true for. `runId` is null
 * for a run-less step; `stepId` null asks about the run as a whole.
 */
export type LiveCheck = (i: { runId: string | null; stepId: string | null }) => boolean;

export type RecoveryContext = Pick<ServiceContext, 'store' | 'forge' | 'sandbox' | 'factory' | 'clock' | 'log'>;

type Outcome = 'requeued' | 'failed' | 'waiting' | 'live' | 'moved-on';
type WaitReason = 'sandbox' | 'config' | 'forge';

/** At most this many stale run-less steps are ended per sweep (one is normal: one sandbox slot). */
const MAX_ORPHANS_PER_SWEEP = 16;

export class CrashRecovery implements Recovery {
  /** Runs already logged as waiting, by reason, so a long forge outage logs once per run. */
  private readonly waitLogged = new Map<string, WaitReason>();

  constructor(
    private readonly ctx: () => RecoveryContext,
    private readonly live: LiveCheck,
  ) {}

  async sweep(): Promise<{ requeued: number; failed: number }> {
    const c = this.ctx();
    const runs = await c.store.listRuns({ states: ['running'], limit: 1000 });
    let requeued = 0;
    let failed = 0;
    for (const run of runs) {
      const out = await this.recoverRun(c, run);
      if (out === 'requeued') requeued += 1;
      else if (out === 'failed') failed += 1;
      if (out !== 'waiting') this.waitLogged.delete(run.id);
    }
    await this.endOrphanSteps(c);
    return { requeued, failed };
  }

  private async recoverRun(c: RecoveryContext, run: Run): Promise<Outcome> {
    if (this.live({ runId: run.id, stepId: null })) return 'live';
    const stale = (await c.store.listSteps({ runId: run.id })).filter((s) => s.state === 'running');
    if (stale.some((s) => this.live({ runId: run.id, stepId: s.id }))) return 'live';

    // Step 1: nothing of the lost step may run on while the run is queued again.
    if (!(await this.destroySandboxes(c, run.id, null))) return this.waiting(c, run, 'sandbox');

    const config = c.factory.current();
    const capMs = config ? Math.max(0, runTimeoutMs(config) - run.wallMs) : null;

    // A fourth crash fails without reading anything more.
    if (run.attempts >= MAX_ATTEMPTS) return this.fail(c, run, stale, capMs, 'attempts');

    const where = await canonicalRepoOfRun(c, run, config);
    if (where.kind === 'gone') return this.fail(c, run, stale, capMs, 'unverifiable');
    if (where.kind === 'unknown' || capMs === null) return this.waiting(c, run, 'config');

    const head = await this.branchHead(c, where.repo, run.branch);
    if (head === undefined) {
      // The lost step's time is charged now, capped, so a long outage costs no more than the step could.
      await this.endStale(c, stale, capMs);
      return this.waiting(c, run, 'forge');
    }

    const d = decideRequeue({ attempts: run.attempts, stored: run.headSha, forge: head });
    if (d.kind === 'fail') return this.fail(c, run, stale, capMs, d.why);
    try {
      const moved = await c.store.requeueRun({
        runId: run.id,
        fromSha: d.fromSha,
        stepCapMs: capMs,
        now: c.clock.now(),
        actor: 'service',
      });
      c.log.warn('recovery.requeued', { runId: run.id, attempt: moved.attempts });
      return 'requeued';
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
      // `attempts`: used up meanwhile; `sha`: the stored head changed under us. Both fail closed.
      if (err.code === 'attempts') return this.fail(c, run, stale, capMs, 'attempts');
      if (err.code === 'sha') return this.fail(c, run, stale, capMs, 'moved');
      // `state`: a kill or another sweep moved the run first.
      return 'moved-on';
    }
  }

  /** The branch head on the forge (null: no such branch); undefined when the forge did not answer. */
  private async branchHead(c: RecoveryContext, repo: Repo, branch: string): Promise<string | null | undefined> {
    try {
      const branches = await c.forge.listBranches(repo);
      return branches.find((b) => b.name === branch)?.sha ?? null;
    } catch (err) {
      c.log.error('recovery.forge_unreadable', { error: err instanceof Error ? err.name : 'unknown' });
      return undefined;
    }
  }

  private async fail(
    c: RecoveryContext,
    run: Run,
    stale: readonly RunStep[],
    capMs: number | null,
    why: 'attempts' | 'moved' | 'unverifiable',
  ): Promise<Outcome> {
    await this.endStale(c, stale, capMs);
    const failed = await failRun(c, run.id, 'interrupted');
    if (!failed) return 'moved-on';
    c.log.warn('recovery.failed', { runId: run.id, why, attempts: run.attempts });
    return 'failed';
  }

  /** Ends each stale step `killed`, its wall time from `started_at` to now, capped at `capMs` (null: uncapped). */
  private async endStale(c: RecoveryContext, stale: readonly RunStep[], capMs: number | null): Promise<void> {
    const now = c.clock.now().getTime();
    for (const s of stale) {
      const elapsed = Math.max(0, now - s.startedAt.getTime());
      try {
        await c.store.finishStep(
          s.id,
          {
            state: 'killed',
            exitCode: null,
            timedOut: false,
            turns: null,
            reportedCostUsd: null,
            permissionDenials: 0,
            errorCode: null,
            wallMs: capMs === null ? elapsed : Math.min(elapsed, Math.floor(capMs)),
          },
          'service',
        );
      } catch (err) {
        // Ended meanwhile (a kill): nothing to do.
        if (!(err instanceof StoreConflictError)) throw err;
      }
    }
  }

  private waiting(c: RecoveryContext, run: Run, reason: WaitReason): Outcome {
    if (this.waitLogged.get(run.id) !== reason) {
      this.waitLogged.set(run.id, reason);
      c.log.warn('recovery.waiting', { runId: run.id, reason });
    }
    return 'waiting';
  }

  /**
   * Destroys the run's sandboxes (`runId`), or one step's (`stepId`, for run-less steps). False
   * when the sandbox did not list or destroy: the sweep tries again next time.
   */
  private async destroySandboxes(c: RecoveryContext, runId: string | null, stepId: string | null): Promise<boolean> {
    try {
      const handles = runId ? await c.sandbox.list(runId) : await c.sandbox.list();
      for (const h of handles) {
        if (stepId !== null && h.stepId !== stepId) continue;
        await c.sandbox.destroy(h);
      }
      return true;
    } catch (err) {
      c.log.error('recovery.sandbox_unanswered', { error: err instanceof Error ? err.name : 'unknown' });
      return false;
    }
  }

  /**
   * A `running` step of no `running` run (triage, a session review's `verify`, or a step whose
   * run has ended) that no one in this process holds: failed as an orphan (v0.2, V2-7), after its
   * sandbox is gone. A step of a `running` run belongs to that run's recovery above.
   */
  private async endOrphanSteps(c: RecoveryContext): Promise<void> {
    let last: string | null = null;
    for (let n = 0; n < MAX_ORPHANS_PER_SWEEP; n += 1) {
      const step = await c.store.getRunningStep();
      if (!step || step.id === last) return;
      last = step.id;
      if (this.live({ runId: step.runId, stepId: step.id })) return;
      if (step.runId) {
        const run = await c.store.getRun(step.runId);
        if (run?.state === 'running') return;
      }
      if (!(await this.destroySandboxes(c, null, step.id))) return;
      const ended = await c.store.failOrphanStep(step.id, 'service');
      if (ended) c.log.warn('recovery.orphan_step_failed', { stepId: step.id, kind: step.kind });
    }
  }
}

export function createRecovery(ctx: () => RecoveryContext, live: LiveCheck): CrashRecovery {
  return new CrashRecovery(ctx, live);
}

export type { AppliedConfigView, RepoLookup };
