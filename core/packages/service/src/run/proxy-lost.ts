// Proxy loss (plan-v0.6 §3.5, runtime 1, inv-47): the run's proxy exited mid-step. The executor has
// killed the harness, destroyed the sandbox and ended the step `killed`; here the run is written
// `proxy.lost` and handed to v0.3's requeue (the inv-23 decision, the same store move as the crash
// sweep): queued again from its last pushed commit while attempts are left, else failed
// `proxy-lost`. A branch moved by someone else fails closed (`interrupted`), as after a crash.
// When the forge or the configuration cannot be read the run is left `running` and not live, so
// the crash sweep takes it on its next pass.
import { MAX_ATTEMPTS, StoreConflictError } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { decideRequeue } from '../recovery/decide.js';
import { ownCommitOnTop } from '../recovery/own-commit.js';
import { repoOfRun } from '../recovery/repo.js';
import { runTimeoutMs } from './limits.js';
import { failRun } from './outcome.js';

export type ProxyLossOutcome = 'requeued' | 'failed' | 'left' | 'not-running';

type LossCtx = Pick<ServiceContext, 'store' | 'forge' | 'factory' | 'clock' | 'log'>;

export async function afterProxyLoss(c: LossCtx, runId: string, stepId: string): Promise<ProxyLossOutcome> {
  const run = await c.store.getRun(runId);
  if (!run) return 'not-running';
  try {
    await c.store.appendLog({
      event: 'proxy.lost',
      data: {},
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
    c.log.warn('run.proxy_lost_failed', { runId, reason });
    return 'failed';
  };
  if (run.attempts >= MAX_ATTEMPTS) return fail('proxy-lost');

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
  const ownOnTop = head !== null && head !== run.headSha && (await ownCommitOnTop(c, where.repo, run, head));
  const d = decideRequeue({ attempts: run.attempts, stored: run.headSha, forge: head, ownOnTop });
  if (d.kind === 'fail') return fail(d.why === 'attempts' ? 'proxy-lost' : 'interrupted');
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
    c.log.warn('run.proxy_lost_requeued', { runId, attempt: moved.attempts });
    return 'requeued';
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    if (err.code === 'attempts') return fail('proxy-lost');
    if (err.code === 'sha') return fail('interrupted');
    // `state`: a kill moved the run first.
    return 'not-running';
  }
}
