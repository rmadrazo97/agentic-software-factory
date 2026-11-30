// HTTP handlers of the run module (`ACTION_OWNERS`): status, kill, pause, resume, retry.
// Each refuses with a typed `ApiError` and a rule code; none returns free text.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  factoryBranch,
  type NewRun,
  StoreConflictError,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import type { Control } from './control.js';
import { runnerModelId } from './limits.js';

export async function kill(
  ctx: ServiceContext,
  control: Control,
  input: ActionInput<'kill'>,
  caller: Caller,
): Promise<ActionOutput<'kill'>> {
  if ('all' in input) {
    const r = await control.pauseAll('kill-all', true, caller.actor);
    const cancelled: ActionOutput<'kill'>['cancelled'] = [];
    for (const run of r.cancelled) {
      const item = await ctx.store.getWorkItem(run.workItemId);
      if (item) cancelled.push({ key: item.key, runId: run.id });
    }
    return { cancelled, paused: true, killedLiveStep: r.killedLiveStep };
  }
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  const active = await ctx.store.getActiveRun(item.id);
  if (!active) throw new ApiError('conflict', 'the item has no active run', 'no-active-run');
  const r = await control.killRun(active.id, 'killed', caller.actor);
  return {
    cancelled: r.run ? [{ key: item.key, runId: active.id }] : [],
    paused: await control.paused(),
    killedLiveStep: r.killedLive,
  };
}

/**
 * `retry` (plan §10, D16): a new run from the same accepted brief, under the same applied limits
 * (nothing retries with higher ones), from the app's current default-branch head.
 */
export async function retry(
  ctx: ServiceContext,
  input: ActionInput<'retry'>,
  caller: Caller,
): Promise<ActionOutput<'retry'>> {
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  if (item.requesterId !== ctx.config.owner.id) throw new ApiError('refused', 'not the owner’s item', 'not-owner');
  if (item.state !== 'failed') throw new ApiError('conflict', 'only a failed item can be retried', 'not-failed');
  if (await ctx.store.getActiveRun(item.id)) throw new ApiError('conflict', 'a run is active', 'run-active');
  if (!(await ctx.store.getAcceptedBrief(item.id)))
    throw new ApiError('conflict', 'the item has no accepted brief', 'no-accepted-brief');
  const config = ctx.factory.current();
  if (!config) throw new ApiError('unavailable', 'no applied configuration', 'config-invalid');
  const repo = config.apps[item.app]?.repo;
  if (!repo) throw new ApiError('refused', 'the app is not configured', 'unknown-app');
  const modelId = runnerModelId(config);
  if (!modelId) throw new ApiError('refused', 'the runner model is not allowed', 'model-not-allowed');
  let head: { sha: string };
  try {
    head = await ctx.forge.defaultBranch(repo);
  } catch {
    throw new ApiError('unavailable', 'the forge did not answer', 'forge-unavailable');
  }
  const delivered = ctx.sandbox.delivers();
  const fields: Omit<NewRun, 'briefId' | 'trigger'> = {
    workItemId: item.id,
    app: item.app,
    lane: 'development',
    agent: config.lane.agent,
    route: 'seat',
    spendNote: 'seat, uncounted',
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: head.sha,
    // The branch names the run ID, which exists only once the row does: set in the same transaction.
    branch: `factory/${item.key}-pending`,
  };
  try {
    const run = await ctx.store.tx(async (q) => {
      const r = await q.createRetryRun({ workItemId: item.id, run: fields, actor: caller.actor });
      return q.updateRun(r.id, { branch: factoryBranch(item.key, r.id) });
    });
    return { key: item.key, runId: run.id, state: 'queued' };
  } catch (err) {
    if (err instanceof StoreConflictError) throw new ApiError('conflict', 'the item moved; try again', err.code);
    throw err;
  }
}
