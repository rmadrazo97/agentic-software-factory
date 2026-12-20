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
// Fix round (lifecycle review M1): a lost step is charged its time up to its last heartbeat
// (`seen_at`), capped at what was left of the run's limit, never the downtime after the crash.
// L1: a forge head that is the run's own commit on top of its recorded head is adopted.
import {
  ASK_LIMITS,
  CURATOR_AGENT,
  MAX_ATTEMPTS,
  type Repo,
  type Run,
  type RunStep,
  StoreConflictError,
} from '@asf/api';
import type { Recovery, ServiceContext } from '../context.js';
import { runTimeoutMs } from '../run/limits.js';
import { failRun } from '../run/outcome.js';
import { slotView } from '../slot-view.js';
import { decideRequeue } from './decide.js';
import { ownCommitOnTop } from './own-commit.js';
import { repoOfRun } from './repo.js';

/**
 * Whether this process holds the run or step now (a live step, a publish held live, a step about
 * to take the sandbox slot). The sweep never touches what this returns true for. `runId` is null
 * for a run-less step; `stepId` null asks about the run as a whole.
 */
export type LiveCheck = (i: { runId: string | null; stepId: string | null }) => boolean;

export type RecoveryContext = Pick<ServiceContext, 'store' | 'forge' | 'sandbox' | 'factory' | 'clock' | 'log'> &
  Partial<Pick<ServiceContext, 'config'>>;

type Outcome = 'requeued' | 'failed' | 'waiting' | 'live' | 'moved-on';
type WaitReason = 'sandbox' | 'config' | 'forge';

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
    const steps = await c.store.listSteps({ runId: run.id });
    // A question reads its files before its one step begins, with nothing live yet: not a crash while
    // its asker may still wait.
    const age = c.clock.now().getTime() - run.createdAt.getTime();
    if (run.trigger === 'ask' && steps.length === 0 && age < ASK_LIMITS.clientTimeoutSeconds * 1000) return 'live';
    const stale = steps.filter((s) => s.state === 'running');
    if (stale.some((s) => this.live({ runId: run.id, stepId: s.id }))) return 'live';

    // Step 1: nothing of the lost step may run on while the run is queued again. Decision 93: the
    // slots its steps ran in (one VM each) must answer.
    const slots = [...new Set(steps.map((s) => s.slot ?? 1))];
    if (!(await this.destroySandboxes(c, run.id, null, slots))) return this.waiting(c, run, 'sandbox');

    const config = c.factory.current();
    const capMs = config ? Math.max(0, runTimeoutMs(config) - run.wallMs) : null;

    // A question left behind ends here: its asker is gone, so it is never queued again as a request is.
    if (run.trigger === 'ask') return this.fail(c, run, stale, capMs, 'unanswered');

    // A fourth crash fails without reading anything more.
    if (run.attempts >= MAX_ATTEMPTS) return this.fail(c, run, stale, capMs, 'attempts');

    const where = await repoOfRun(c, run, config);
    if (where.kind === 'gone') return this.fail(c, run, stale, capMs, 'unverifiable');
    if (where.kind === 'unknown' || capMs === null) return this.waiting(c, run, 'config');

    const head = await this.branchHead(c, where.repo, run.branch);
    if (head === undefined) {
      // The lost step's time is charged now, capped, so a long outage costs no more than the step could.
      await this.endStale(c, stale, capMs);
      return this.waiting(c, run, 'forge');
    }

    // Context auto-merge (review hardening): a curator run's recorded head is its "published" head,
    // so recovery never adopts a commit onto it; a moved curator branch fails closed.
    const curator = run.agent === CURATOR_AGENT && run.trigger === 'schedule';
    const ownOnTop =
      !curator && head !== null && head !== run.headSha && (await ownCommitOnTop(c, where.repo, run, head));
    const d = decideRequeue({ attempts: run.attempts, stored: run.headSha, forge: head, ownOnTop });
    if (d.kind === 'fail') return this.fail(c, run, stale, capMs, d.why);
    try {
      const moved = await c.store.requeueRun({
        runId: run.id,
        fromSha: d.fromSha,
        ...(d.adoptSha !== undefined ? { adoptSha: d.adoptSha } : {}),
        stepCapMs: capMs,
        now: c.clock.now(),
        actor: 'service',
      });
      c.log.warn('recovery.requeued', { runId: run.id, attempt: moved.attempts, adopted: d.adoptSha !== undefined });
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
    why: 'attempts' | 'moved' | 'unverifiable' | 'unanswered',
  ): Promise<Outcome> {
    await this.endStale(c, stale, capMs);
    const failed = await failRun(c, run.id, 'interrupted');
    if (!failed) return 'moved-on';
    c.log.warn('recovery.failed', { runId: run.id, why, attempts: run.attempts });
    return 'failed';
  }

  /**
   * Ends each stale step `killed`, charged from `started_at` to its last heartbeat (`seen_at`;
   * nothing before the first beat), capped at `capMs` (null: uncapped): never the downtime.
   */
  private async endStale(c: RecoveryContext, stale: readonly RunStep[], capMs: number | null): Promise<void> {
    const now = c.clock.now().getTime();
    for (const s of stale) {
      const seen = Math.min(now, (s.seenAt ?? s.startedAt).getTime());
      const elapsed = Math.max(0, seen - s.startedAt.getTime());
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
   *
   * Decision 93, with more than one slot: false while a slot in `slots` (the slots the steps ran
   * in) has a VM that did not answer, so only the work in a down slot VM waits. And each handle is
   * destroyed holding its slot's lock, never waiting: the runner's `destroy` ends every run-user
   * process in that VM, so it must never run beside a live step there (busy: tried next time).
   */
  private async destroySandboxes(
    c: RecoveryContext,
    runId: string | null,
    stepId: string | null,
    slots: readonly number[] = [1],
  ): Promise<boolean> {
    const n = c.config?.run?.maxLiveSteps ?? 1;
    const view = n > 1 ? slotView(c.sandbox) : null;
    try {
      const handles = runId ? await c.sandbox.list(runId) : await c.sandbox.list();
      if (view && slots.some((s) => view.unreachableSlots().has(s))) return false;
      for (const h of handles) {
        if (stepId !== null && h.stepId !== stepId) continue;
        if (!view) {
          await c.sandbox.destroy(h);
          continue;
        }
        const slot = view.slotOfKnown(h) ?? 1;
        const held = await c.store.withSandboxSlot(() => c.sandbox.destroy(h), { wait: false, slots: n, slot });
        if (!held.acquired) return false;
      }
      return true;
    } catch (err) {
      c.log.error('recovery.sandbox_unanswered', { error: err instanceof Error ? err.name : 'unknown' });
      return false;
    }
  }

  /**
   * A `running` step of no `running` run (triage, a session review's `verify`, a run's `verify`
   * while it waits on CI, or a step whose run has ended) that no one in this process holds: failed
   * as an orphan (v0.2, V2-7), after its sandbox is gone, charged to its last heartbeat and at most
   * what was left of its run's limit (M1). A step of a `running` run belongs to that run's
   * recovery above. The database allows one `running` step per sandbox slot
   * (`run_steps_one_running_per_slot`; decision 93), so there is at most one per slot to look at
   * (L5: nothing waits behind it).
   */
  private async endOrphanSteps(c: RecoveryContext): Promise<void> {
    for (const step of await c.store.getRunningSteps()) await this.endOrphanStep(c, step);
  }

  private async endOrphanStep(c: RecoveryContext, step: RunStep): Promise<void> {
    if (this.live({ runId: step.runId, stepId: step.id })) return;
    const run = step.runId ? await c.store.getRun(step.runId) : null;
    if (run?.state === 'running') return;
    if (!(await this.destroySandboxes(c, null, step.id, [step.slot ?? 1]))) return;
    const config = c.factory.current();
    const capMs = run && config ? Math.max(0, runTimeoutMs(config) - run.wallMs) : undefined;
    const ended = await c.store.failOrphanStep(step.id, 'service', capMs);
    if (ended) c.log.warn('recovery.orphan_step_failed', { stepId: step.id, kind: step.kind });
  }
}

export function createRecovery(ctx: () => RecoveryContext, live: LiveCheck): CrashRecovery {
  return new CrashRecovery(ctx, live);
}
