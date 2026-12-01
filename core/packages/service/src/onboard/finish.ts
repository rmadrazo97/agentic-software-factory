// An onboarding run's end (plan-v0.3 §3.4 step 5): `done` when both pull requests are merged,
// `cancelled (closed)` when either is closed unmerged. The owner merges both; the service never
// does (invariant 26): this tick only reads their state. A pull request that cannot be read leaves
// the run where it is (fail closed) until the next tick or the wait's expiry.
import { controlBranch, type Run, type Store, StoreConflictError, type WorkItem } from '@asf/api';
import type { Forge, Pr } from '@asf/seams';
import type { RunControl, ServiceConfig, ServiceLogger } from '../context.js';
import { onboardRepo } from './control.js';

export interface OnboardFinishDeps {
  config: Pick<ServiceConfig, 'controlRepo'>;
  store: Pick<Store, 'listRuns' | 'getRun' | 'getWorkItem' | 'getText' | 'listLog' | 'tx'>;
  forge: Pick<Forge, 'getPR' | 'listOpenPRs'>;
  control: Pick<RunControl, 'kill'>;
  log: ServiceLogger;
}

export type OnboardOutcome = 'done' | 'cancelled' | 'waiting' | 'skipped';

/** One pass over every waiting onboarding run. Errors are per run: one bad run stops no other. */
export async function finishOnboardings(deps: OnboardFinishDeps): Promise<Record<string, OnboardOutcome>> {
  const runs = await deps.store.listRuns({ states: ['waiting'] });
  const out: Record<string, OnboardOutcome> = {};
  for (const listed of runs) {
    if (listed.waitKind !== 'review' && listed.waitKind !== 'ci') continue;
    try {
      out[listed.id] = await finishOne(deps, listed.id);
    } catch (err) {
      deps.log.warn('onboard.finish_failed', { runId: listed.id, error: err instanceof Error ? err.name : 'unknown' });
    }
  }
  return out;
}

export async function finishOne(deps: OnboardFinishDeps, runId: string): Promise<OnboardOutcome> {
  const run = await deps.store.getRun(runId);
  if (run?.state !== 'waiting') return 'skipped';
  const item = await deps.store.getWorkItem(run.workItemId);
  if (item?.route !== 'onboard') return 'skipped';
  // The app pull request is opened second: until it exists there is nothing to finish.
  if (run.prNumber === null) return 'waiting';
  const repo = await onboardRepo(deps, item.requestTextId);
  const controlPr = await controlPrNumber(deps, run, item);
  if (!repo || controlPr === null) {
    deps.log.warn('onboard.finish_unreadable', { runId: run.id });
    return 'waiting';
  }
  const appPr = await deps.forge.getPR(repo, run.prNumber);
  const ctlPr = await deps.forge.getPR(deps.config.controlRepo, controlPr);
  if (appPr.state === 'closed' || ctlPr.state === 'closed') {
    await deps.control.kill(run.id, 'closed', 'service');
    deps.log.info('onboard.cancelled', { runId: run.id, appPr: appPr.number, controlPr: ctlPr.number });
    return 'cancelled';
  }
  if (appPr.state !== 'merged' || ctlPr.state !== 'merged') return 'waiting';
  return (await recordDone(deps, run, item)) ? 'done' : 'skipped';
}

/**
 * Where the control pull request's number is: the run row (`control_pr_number`), else the
 * `onboard.published` row, else the open pull request on the run's control branch. Null when none
 * says (a merged or closed PR whose number was never recorded): the run waits, fail closed.
 */
async function controlPrNumber(deps: OnboardFinishDeps, run: Run, item: WorkItem): Promise<number | null> {
  if (run.controlPrNumber !== null) return run.controlPrNumber;
  const rows = await deps.store.listLog({ runId: run.id });
  for (const row of rows) if (row.event === 'onboard.published') return row.data.controlPr;
  const branch = controlBranch(item.key, run.id);
  const open: Pr[] = await deps.forge.listOpenPRs(deps.config.controlRepo);
  return open.find((p) => p.headRef === branch)?.number ?? null;
}

/** Run `done`, item `merged` (through `in_review` if it was still `running`), in one transaction. */
async function recordDone(deps: OnboardFinishDeps, run: Run, item: WorkItem): Promise<boolean> {
  try {
    await deps.store.tx(async (q) => {
      const cur = await q.lockRun(run.id);
      if (cur?.state !== 'waiting') throw new StoreConflictError('state', 'run moved');
      const now = await q.getWorkItem(item.id);
      if (now?.state === 'running') await q.moveItem(item.id, { from: 'running', to: 'in_review', actor: 'service' });
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'done',
        actor: 'service',
        item: { from: 'in_review', to: 'merged' },
      });
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    // A kill, an expiry or the review poller ended the run first: nothing more to do.
    return false;
  }
  deps.log.info('onboard.done', { runId: run.id });
  return true;
}
