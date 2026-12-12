// HTTP handlers of the run module (`ACTION_OWNERS`): status, kill, pause, resume, retry.
// Each refuses with a typed `ApiError` and a rule code; none returns free text.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  factoryBranch,
  type HandoverCheck,
  type NewRun,
  NO_ACCEPTED_BRIEF_RULE,
  type Repo,
  type Run,
  SESSION_HEAD_REFUSAL_RULES,
  StoreConflictError,
  V03_ACTION_ERRORS,
  type WorkItem,
} from '@asf/api';
import { startClassOf } from '../budget/start-class.js';
import { type Caller, HandoverRefused, type HandoverStart, type ServiceContext } from '../context.js';
import { isFailedTriage, retryFailedTriage } from '../intake/triage.js';
import { ciWaitExpiry } from '../review/steps.js';
import type { Control } from './control.js';
import { newRunRoute } from './key-route.js';
import { runnerModelId } from './limits.js';
import { textExpired } from './step-inputs.js';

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
  // v0.8 (3.1, inv-83): the app level. Its claims are blocked, its live steps ended, its active runs
  // cancelled; another app's step runs on. An app the applied config does not know is refused (a
  // typo never reads as a kill that did nothing).
  if ('app' in input) {
    const config = ctx.factory.current();
    if (!config) throw new ApiError('unavailable', 'no applied configuration', 'config-invalid');
    if (!config.apps[input.app] && !(await hasRuns(ctx, input.app)))
      throw new ApiError('not-found', 'no such app', 'unknown-app');
    const r = await control.killApp(input.app, caller.actor);
    const cancelled: ActionOutput<'kill'>['cancelled'] = [];
    for (const run of r.cancelled) {
      const item = await ctx.store.getWorkItem(run.workItemId);
      if (item) cancelled.push({ key: item.key, runId: run.id });
    }
    return { cancelled, paused: await control.paused(), killedLiveStep: r.killedLive };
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

/** An app not (yet) in the config may still have runs: an onboarding run names its new app. */
async function hasRuns(ctx: ServiceContext, app: string): Promise<boolean> {
  return (await ctx.store.listRuns({ states: ['queued', 'running', 'waiting'], app, limit: 1 })).length > 0;
}

/**
 * `retry` (plan §10, D16): a new run from the same accepted brief, under the same applied limits
 * (nothing retries with higher ones). v0.2 (§3.5): also from `cancelled` (a killed run or a closed
 * pull request hands the item back), and the run starts where `Handover` says: the requester's
 * open `session/<key>` pull request head when there is one, else the default-branch head. A
 * refused hand-over logs `handover.refused` and creates nothing (invariant 20).
 */
export async function retry(
  ctx: ServiceContext,
  input: ActionInput<'retry'>,
  caller: Caller,
): Promise<ActionOutput<'retry'>> {
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  if (item.requesterId !== ctx.config.owner.id) throw new ApiError('refused', 'not the owner’s item', 'not-owner');
  // GH-104 spec 3: a run parked by an incomplete verify verifies its head again (no new run).
  if (item.state === 'in_review') {
    const active = await ctx.store.getActiveRun(item.id);
    if (active && isVerifyParked(active)) return retryVerify(ctx, item, active, caller);
  }
  if (item.state !== 'failed' && item.state !== 'cancelled')
    throw new ApiError('conflict', 'only a failed or cancelled item can be retried', 'not-failed');
  if (await ctx.store.getActiveRun(item.id)) throw new ApiError('conflict', 'a run is active', 'run-active');
  const brief = await ctx.store.getAcceptedBrief(item.id);
  // GH-118: a failed triage is triaged again from the stored request text; with none, refused as before.
  if (!brief && (await isFailedTriage(ctx, item))) {
    let r: Awaited<ReturnType<typeof retryFailedTriage>>;
    try {
      r = await retryFailedTriage(ctx, item, caller.actor);
    } catch (err) {
      if (err instanceof StoreConflictError) throw new ApiError('conflict', 'the item moved; try again', err.code);
      throw err;
    }
    if (r === 'retried') return { key: item.key, state: 'created' };
    if (r === 'unavailable')
      throw new ApiError('unavailable', 'the request text could not be read; nothing was started');
  }
  // A declined or expired draft is `cancelled` too, with no accepted brief and no run: it stays ended.
  if (item.state === 'cancelled') {
    const earlier = await ctx.store.listRuns({ workItemId: item.id, limit: 1 });
    if (!brief || earlier.length === 0)
      throw new ApiError('refused', 'the item has no accepted brief and no earlier run', NO_ACCEPTED_BRIEF_RULE);
  }
  if (!brief) throw new ApiError('conflict', 'the item has no accepted brief', NO_ACCEPTED_BRIEF_RULE);
  // v0.4 §3.4 step 3: a redacted brief cannot be run again; a new request starts over.
  if (brief.redactedAt) throw textExpired();
  const config = ctx.factory.current();
  if (!config) throw new ApiError('unavailable', 'no applied configuration', 'config-invalid');
  // AU-9 (issue #12): a failed onboarding item retries from its accepted estimate. Its app is not
  // configured until onboarding succeeds, so its repo is the item's own (as at accept), the name
  // must still be free (`app-exists`), and it starts from the repo's protected head, never a
  // session pull request.
  const onboarding = brief.body.route === 'onboard';
  if (onboarding) {
    if (Object.hasOwn(config.apps, item.app)) {
      throw new ApiError(V03_ACTION_ERRORS['app-exists'], 'an app of that name is already configured', 'app-exists');
    }
    if (!item.onboardRepo)
      throw new ApiError('unavailable', 'the onboarding repo could not be read; nothing was started');
  } else {
    const repo = config.apps[item.app]?.repo;
    if (!repo) throw new ApiError('refused', 'the app is not configured', 'unknown-app');
  }
  const modelId = runnerModelId(config);
  if (!modelId) throw new ApiError('refused', 'the runner model is not allowed', 'model-not-allowed');
  // v0.7 (3.1, 3.6): a retry is a new run, on the route the applied model map selects now.
  const { route, spendNote } = newRunRoute(ctx, config);
  const start =
    onboarding && item.onboardRepo
      ? await onboardRepoHead(ctx, item.onboardRepo)
      : await resolveStart(ctx, item, caller);
  const delivered = ctx.sandbox.delivers();
  const fields: Omit<NewRun, 'briefId' | 'trigger'> = {
    workItemId: item.id,
    app: item.app,
    lane: 'development',
    agent: config.lane.agent,
    route,
    spendNote,
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: start.commit,
    // The branch names the run ID, which exists only once the row does: set in the same transaction.
    branch: `factory/${item.key}-pending`,
    // v0.8 agentic defence (§4): written at insert; a person's retry of an accepted brief (VS-3 refines).
    startClass: startClassOf({ kind: 'run', trigger: 'retry', acceptedByLevelHolder: true }),
  };
  try {
    const run = await ctx.store.tx(async (q) => {
      const r = await q.createRetryRun({
        workItemId: item.id,
        run: fields,
        startFrom: start.startFrom,
        sessionPr: start.sessionPr,
        actor: caller.actor,
      });
      return q.updateRun(r.id, { branch: factoryBranch(item.key, r.id) });
    });
    return { key: item.key, runId: run.id, state: 'queued' };
  } catch (err) {
    if (err instanceof StoreConflictError) throw new ApiError('conflict', 'the item moved; try again', err.code);
    throw err;
  }
}

/** GH-104 spec 3: the run waits in review, parked by an incomplete verify of its head. */
function isVerifyParked(run: Run): boolean {
  return (
    run.state === 'waiting' &&
    run.waitKind === 'review' &&
    run.verifyIncomplete !== null &&
    run.verifyIncomplete !== undefined &&
    run.headSha !== null
  );
}

/**
 * GH-104 spec 3: `retry` of a run parked by an incomplete verify. No run, branch, pull request or
 * build step: in one guarded transaction the park is cleared, the run's time budget restarts from
 * now (`budgetFromMs`, the same limit a fresh run gets), and the run goes back to waiting on CI
 * (item `running`), so the poller verifies the same head again on its next tick.
 */
async function retryVerify(
  ctx: ServiceContext,
  item: WorkItem,
  parked: Run,
  caller: Caller,
): Promise<ActionOutput<'retry'>> {
  try {
    await ctx.store.tx(async (q) => {
      const run = await q.lockRun(parked.id);
      // A kill, merge, head move or report landed since the read: nothing is changed.
      if (!run || !isVerifyParked(run) || run.headSha !== parked.headSha)
        throw new StoreConflictError('state', 'the run is no longer parked');
      await q.updateRun(run.id, { verifyIncomplete: null, tier: null, budgetFromMs: run.wallMs });
      await q.appendLog({
        event: 'verify.retry',
        data: { headSha: run.headSha as string },
        workItemId: item.id,
        runId: run.id,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: caller.actor,
      });
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'waiting',
        waitKind: 'ci',
        expiresAt: ciWaitExpiry(ctx.clock.now()),
        actor: caller.actor,
        item: { from: 'in_review', to: 'running' },
      });
    });
  } catch (err) {
    if (err instanceof StoreConflictError) throw new ApiError('conflict', 'the item moved; try again', err.code);
    throw err;
  }
  return { key: item.key, runId: parked.id, state: 'waiting' };
}

/** AU-9 (issue #12): an onboarding retry's base, the repo's protected head (as at accept). */
async function onboardRepoHead(ctx: ServiceContext, repo: Repo): Promise<HandoverStart> {
  try {
    return { startFrom: 'base', commit: (await ctx.forge.defaultBranch(repo)).sha, sessionPr: null };
  } catch {
    throw new ApiError('unavailable', 'the forge could not be read; nothing was started');
  }
}

/** Fixed refusal texts per check (never a path or a pull request title). */
const HANDOVER_REFUSAL_TEXT: Record<HandoverCheck, string> = {
  'forbidden-path': 'your session pull request changes a guarded path; merge that part yourself, then retry',
  'hidden-text': 'your session pull request has hidden text in an instruction file; remove it, then retry',
  unreadable: 'the session pull request or the default branch could not be read; nothing was started',
};

/**
 * Where the new run starts (v0.2 §3.5 step 1), through `ctx.handover`. A `HandoverRefused`, or
 * any other failure to say (forge down, not wired), is a refusal: never a guessed base (inv 16).
 */
async function resolveStart(ctx: ServiceContext, item: WorkItem, caller: Caller): Promise<HandoverStart> {
  try {
    // v0.5: an agent item has no requester until a person accepts it; a retry needs one (fail closed).
    if (item.requesterId === null) throw new HandoverRefused('unreadable', null);
    return await ctx.handover.resolveStart({ key: item.key, app: item.app, requesterId: item.requesterId });
  } catch (err) {
    const refused = err instanceof HandoverRefused ? err : new HandoverRefused('unreadable', null);
    await ctx.store.appendLog({
      event: 'handover.refused',
      data: { check: refused.check, sessionPr: refused.sessionPr, paths: refused.paths.length },
      workItemId: item.id,
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: caller.actor,
    });
    ctx.log.warn('run.handover_refused', { check: refused.check, paths: refused.paths.length });
    throw new ApiError('refused', HANDOVER_REFUSAL_TEXT[refused.check], SESSION_HEAD_REFUSAL_RULES[refused.check]);
  }
}
