// GH-105: a build step that ended well but changed no files. Its reason (the report's `noChange`)
// is masked and written on a `run.no_change` row, then the run fails with the outcome as its
// reason (`no-change` or `blocked-prerequisite`, never `harness`). A step that gave no reason is
// still recorded, with the reason null, so `factory status` and `needsYou` say it is missing.
import {
  type Mask,
  type NoChangeFacts,
  type NoChangeReport,
  noChangeNext,
  type Run,
  type RunLogEntry,
  STEP_LIMITS,
  terminalLine,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { failRun } from './outcome.js';

/**
 * The row's data from the step's report: the reason masked (with the configured mask), folded to
 * one line and capped; null when the step gave none or nothing is left of it.
 */
export function noChangeFacts(mask: Mask, report: NoChangeReport | undefined): NoChangeFacts {
  const outcome = report?.outcome ?? 'no-change';
  const reason = report ? oneLine(mask(report.reason), STEP_LIMITS.noChangeReason) : null;
  return { outcome, reason, next: noChangeNext(outcome, reason !== null, report?.next) };
}

function oneLine(text: string, max: number): string | null {
  let out = terminalLine(text).replace(/\s+/g, ' ').trim();
  while (out.length > max) out = `${[...out].slice(0, -2).join('')}…`;
  return out.length > 0 ? out : null;
}

/**
 * Records why the step changed nothing and fails the run with its outcome. Writes nothing when
 * the run already left `running` (a kill meanwhile).
 */
export async function failNoChange(
  ctx: Pick<ServiceContext, 'store' | 'mask'>,
  run: Pick<Run, 'id' | 'workItemId'>,
  stepId: string,
  report: NoChangeReport | undefined,
): Promise<NoChangeFacts | null> {
  if ((await ctx.store.getRun(run.id))?.state !== 'running') return null;
  const facts = noChangeFacts(ctx.mask, report);
  await ctx.store.appendLog({
    event: 'run.no_change',
    data: { ...facts },
    workItemId: run.workItemId,
    runId: run.id,
    stepId,
    decision: 'info',
    reason: null,
    actor: 'service',
  });
  await failRun(ctx, run.id, facts.outcome, { check: 'no-change' });
  return facts;
}

/** The latest `run.no_change` row's facts in `rows`, if any. */
export function noChangeOf(rows: readonly RunLogEntry[]): NoChangeFacts | undefined {
  const row = [...rows].reverse().find((e) => e.event === 'run.no_change');
  return row?.event === 'run.no_change' ? { ...row.data } : undefined;
}
