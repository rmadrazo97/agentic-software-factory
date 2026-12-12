// GH-105: a build step that changed no file. Its run fails with a reason code of its own
// (`no-change`, or `blocked-prerequisite` when the brief depends on work not yet on main), never
// `harness`, and the step's own reason is recorded, masked, on a `run.no_change` row with one
// suggested next action. A step that gave no reason is recorded too, with the reason null, so
// `factory status` and needs-you say it is missing instead of failing silently.
import { defaultNoChangeNext, type LogEventData, maskLine, type NoChangeReport, type Run, STEP_LIMITS } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { failRun } from './outcome.js';

export type NoChangeOutcome = LogEventData<'run.no_change'>;

/** The outcome of a no-change step from its (validated) report's `noChange`, masked and capped. */
export function noChangeOutcome(report: NoChangeReport | undefined): NoChangeOutcome {
  let masked = report ? maskLine(report.reason, STEP_LIMITS.noChangeReason) : '';
  // `maskLine` counts code points; the log schema counts UTF-16 units.
  while (masked.length > STEP_LIMITS.noChangeReason) masked = `${[...masked].slice(0, -2).join('')}…`;
  const reason = masked.length > 0 ? masked : null;
  const kind = report?.kind ?? 'no-change';
  return { kind, reason, next: report?.next ?? defaultNoChangeNext(kind, reason !== null) };
}

/** Records the `run.no_change` row, then fails the run with the outcome's kind (check `no-change`). */
export async function endNoChange(
  ctx: Pick<ServiceContext, 'store'>,
  run: Pick<Run, 'id' | 'workItemId'>,
  stepId: string | null,
  report: NoChangeReport | undefined,
): Promise<NoChangeOutcome> {
  const outcome = noChangeOutcome(report);
  await ctx.store.appendLog({
    event: 'run.no_change',
    data: outcome,
    workItemId: run.workItemId === '' ? null : run.workItemId,
    runId: run.id,
    stepId,
    decision: 'info',
    reason: null,
    actor: 'service',
  });
  await failRun(ctx, run.id, outcome.kind, { check: 'no-change' });
  return outcome;
}
