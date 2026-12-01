// v0.8 agentic defence (plan-v0.8-security §5 VS-6; TRG-4, SEC-1; inv-90, inv-91): how the worker
// drives an `alert` run. The run was queued by `triggers/alert.ts` (class `security`, no item,
// brief, branch or pull request); here it takes exactly one `scan` step:
//  - its input is the alert's fixed fields as the alert store holds them (`alertOfRun`), rebuilt by
//    the same shape checks as at intake (`logAlertStepInput`, `alertStepInput`); anything off is no step;
//  - the app at the run's `appCommit` (the protected commit the rule was read at), minus
//    `dataBoundaries.deny` and the paths an alert run never mounts;
//  - no credential and model-only egress (the executor's fixed code keyed on the trigger);
//  - its one `raise` is the add-on agent's (`AlertRaiseInputSchema`); nothing is published.
// The step's verdict is one text-free row (`alert.triaged`), the digest's count. Then the run ends
// `done`, or `failed` with a code. Nothing of the alert's values is logged.
import {
  type AlertFieldValue,
  type EffectiveConfig,
  type HookSourceConfig,
  type Run,
  type ScanInput,
  ScanOutputSchema,
  StoreConflictError,
} from '@asf/api';
import { alertStepInput, logAlertStepInput, withheldFromAlertRun } from '@asf/script-monitor';

/** SEC-1: the paths an `alert` run never mounts (the script copies), besides `dataBoundaries.deny`. */
export { withheldFromAlertRun };

import type { RunStepResult, ServiceContext } from '../context.js';
import { LOG_TRIAGE_AGENT, SCRIPT_TRIAGE_AGENT } from '../triggers/alert.js';
import { remainingBudgetMs } from './limits.js';

/** What the `scan` step came to, as `alert.triaged` records it (`none`: no valid verdict). */
export type AlertTriage = 'benign' | 'unclear' | 'suspected' | 'none';

/**
 * The `scan` input of an `alert` run, or null (no step): the source still configured with its
 * lane, the alert row of this run, and the fields passing the intake's shape checks again.
 */
export function alertScanInput(
  run: Pick<Run, 'id' | 'app' | 'agent' | 'appCommit'>,
  sources: readonly HookSourceConfig[],
  alert: { deliveryId: string; source: string; fields: Readonly<Record<string, AlertFieldValue>> } | null,
  now: Date,
): ScanInput | null {
  if (!alert) return null;
  const source = sources.find((s) => s.name === alert.source);
  if (source?.kind !== 'alert' || source.app !== run.app || typeof source.lane !== 'string') return null;
  const at = { app: run.app, lane: source.lane, commit: run.appCommit };
  const wake = {
    kind: 'alert' as const,
    source: alert.source,
    deliveryId: alert.deliveryId,
    receivedAt: now,
    fields: alert.fields,
  };
  if (run.agent === LOG_TRIAGE_AGENT) return logAlertStepInput(at, wake);
  if (run.agent === SCRIPT_TRIAGE_AGENT) return alertStepInput(at, wake);
  return null;
}

/** The verdict of a finished `scan` step, or `none`. */
export function triageOf(res: RunStepResult): AlertTriage {
  if (!res.result.ok || res.timedOut) return 'none';
  const out = ScanOutputSchema.safeParse(res.result.structured);
  return out.success ? out.data.verdict : 'none';
}

/** Writes `alert.triaged {verdict}` for the run (codes only). Never throws. */
export async function recordTriage(
  ctx: Pick<ServiceContext, 'store' | 'log'>,
  run: Run,
  verdict: AlertTriage,
): Promise<void> {
  await ctx.store
    .appendLog({
      event: 'alert.triaged',
      data: { verdict },
      workItemId: null,
      runId: run.id,
      stepId: null,
      decision: verdict === 'none' ? 'failed' : 'ok',
      reason: null,
      actor: 'service',
    })
    .catch(() => ctx.log.error('alert.triage_unrecorded', { runId: run.id }));
}

/**
 * Ends a `running` alert run `done` through the alert store (`TriggerStore.endAlertRun`: an alert
 * run never waits on a pull request, so it never passes `waiting`). Without that store it fails the
 * run `interrupted` rather than leave it running (fail visible). A raced move leaves it as it is.
 */
export async function endAlertRun(ctx: Pick<ServiceContext, 'store' | 'defence'>, runId: string): Promise<void> {
  const end = ctx.defence?.triggers?.endAlertRun;
  if (end) {
    await end.call(ctx.defence?.triggers, runId);
    return;
  }
  try {
    const run = await ctx.store.getRun(runId);
    if (run?.state === 'running')
      await ctx.store.moveRun(runId, { from: 'running', to: 'failed', reason: 'interrupted', actor: 'service' });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

/** What the scan step needs of the applied configuration: the app's repo, and the time left. */
export function alertStepPlace(
  config: EffectiveConfig,
  run: Run,
): { repo: { owner: string; name: string }; budgetMs: number } | null {
  const repo = Object.hasOwn(config.apps, run.app) ? config.apps[run.app]?.repo : undefined;
  if (!repo) return null;
  return { repo, budgetMs: remainingBudgetMs(run, config) };
}
