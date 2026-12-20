// Proxy loss (plan-v0.6 §3.5, runtime 1, inv-47): the run's proxy exited mid-step. The executor has
// killed the harness, destroyed the sandbox and ended the step `killed`; here the run is written
// `proxy.lost` and handed to v0.3's requeue (the inv-23 decision, the same store move as the crash
// sweep): queued again from its last pushed commit while attempts are left, else failed
// `proxy-lost`. A branch moved by someone else fails closed (`interrupted`), as after a crash.
// When the forge or the configuration cannot be read the run is left `running` and not live, so
// the crash sweep takes it on its next pass.
import { CURATOR_AGENT, type DeferredWhy, MAX_ATTEMPTS, type Run, StoreConflictError } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { decideRequeue } from '../recovery/decide.js';
import { ownCommitOnTop } from '../recovery/own-commit.js';
import { repoOfRun } from '../recovery/repo.js';
import { runStartClass } from './key-route.js';
import { runTimeoutMs } from './limits.js';
import { failRun } from './outcome.js';
import type { StepDeferred } from './places.js';

export type ProxyLossOutcome = 'requeued' | 'failed' | 'left' | 'not-running';

type LossCtx = Pick<ServiceContext, 'store' | 'forge' | 'factory' | 'clock' | 'log'>;

export async function afterProxyLoss(c: LossCtx, runId: string, stepId: string): Promise<ProxyLossOutcome> {
  return requeueAfterStop(c, runId, stepId, { event: 'proxy.lost', data: {}, exhausted: 'proxy-lost' });
}

/**
 * v0.7 review fixes C2, C3, S2: the same requeue for a step deferred by the budget or stopped by
 * the provider's answer (`StepDeferred`): `event` is logged, the run goes back to `queued` from
 * its last pushed commit while attempts are left, else fails `exhausted`.
 */
export async function requeueAfterStop(
  c: LossCtx,
  runId: string,
  stepId: string | null,
  o:
    | { event: 'proxy.lost'; data: Record<string, never>; exhausted: Parameters<typeof failRun>[2] }
    | { event: 'run.deferred'; data: { why: DeferredWhy }; exhausted: Parameters<typeof failRun>[2] },
): Promise<ProxyLossOutcome> {
  const run = await c.store.getRun(runId);
  if (!run) return 'not-running';
  try {
    await c.store.appendLog({
      ...(o.event === 'proxy.lost' ? { event: o.event, data: o.data } : { event: o.event, data: o.data }),
      workItemId: run.workItemId,
      runId,
      stepId,
      decision: 'failed',
      reason: null,
      actor: 'service',
    });
  } catch {
    c.log.error('run.proxy_lost_unlogged', { runId });
  }
  // A run's step outside `running` (a verify while the run waits on CI): nothing to requeue; its
  // caller sees a killed step and tries again later.
  if (run.state !== 'running') return 'not-running';
  const fail = async (reason: Parameters<typeof failRun>[2]): Promise<ProxyLossOutcome> => {
    await failRun(c, runId, reason);
    c.log.warn(o.event === 'proxy.lost' ? 'run.proxy_lost_failed' : 'run.deferred_failed', { runId, reason });
    return 'failed';
  };
  if (run.attempts >= MAX_ATTEMPTS) return fail(o.exhausted);

  const config = c.factory.current();
  const where = await repoOfRun(c, run, config);
  if (where.kind === 'gone') return fail('interrupted');
  if (where.kind === 'unknown' || !config) return 'left';
  let head: string | null;
  try {
    head = (await c.forge.listBranches(where.repo)).find((b) => b.name === run.branch)?.sha ?? null;
  } catch {
    return 'left';
  }
  // Context auto-merge: as in recovery/sweep.ts, a curator run's recorded head is its published
  // head, so it never adopts a commit onto it.
  const curator = run.agent === CURATOR_AGENT && run.trigger === 'schedule';
  const ownOnTop =
    !curator && head !== null && head !== run.headSha && (await ownCommitOnTop(c, where.repo, run, head));
  const d = decideRequeue({ attempts: run.attempts, stored: run.headSha, forge: head, ownOnTop });
  if (d.kind === 'fail') return fail(d.why === 'attempts' ? o.exhausted : 'interrupted');
  try {
    const moved = await c.store.requeueRun({
      runId,
      fromSha: d.fromSha,
      ...(d.adoptSha !== undefined ? { adoptSha: d.adoptSha } : {}),
      // The lost step is ended already, charged its own wall time.
      stepCapMs: Math.max(0, runTimeoutMs(config) - run.wallMs),
      now: c.clock.now(),
      actor: 'service',
    });
    c.log.warn(o.event === 'proxy.lost' ? 'run.proxy_lost_requeued' : 'run.deferred_requeued', {
      runId,
      attempt: moved.attempts,
    });
    return 'requeued';
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    if (err.code === 'attempts') return fail(o.exhausted);
    if (err.code === 'sha') return fail('interrupted');
    // `state`: a kill moved the run first.
    return 'not-running';
  }
}

type DeferCtx = LossCtx & Pick<ServiceContext, 'config'>;

/**
 * Review fixes S2, C2, C3: a deferred step's run goes back to `queued` (v0.3's requeue, from its
 * last pushed commit, attempts counted), and into the budget queue when the month or the
 * provider's spend limit is the reason (`hold`). When its attempts run out it fails with the
 * closest reason: `preflight` (a refused key or the provider limit), `sandbox` (no upstream),
 * `limit` (the month).
 */
export async function deferRun(c: DeferCtx, run: Run, d: StepDeferred): Promise<ProxyLossOutcome> {
  c.log.warn('run.step_deferred', { runId: run.id, why: d.why });
  const exhausted: Parameters<typeof failRun>[2] =
    d.why === 'answer-auth' || d.why === 'preflight' ? 'preflight' : d.why === 'answer-queue' ? 'sandbox' : 'limit';
  const out = await requeueAfterStop(c, run.id, d.stepId, { event: 'run.deferred', data: { why: d.why }, exhausted });
  if (out !== 'requeued' || !d.hold) return out;
  try {
    await c.store.setBudgetHold(run.id, {
      held: true,
      startClass: runStartClass(run, null, c.config.owner.id),
      actor: 'service',
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
  return out;
}
