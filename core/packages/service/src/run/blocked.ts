// GH-143 (spec GH-121/3): a `build` or `fix` step that reports a blocker (`StepReport.blocker`)
// parks its run `waiting (blocked)` instead of publishing work it knows is incomplete. Nothing is
// published. The reason is agent free text that fetched or injected content could steer, so it is
// masked and capped at 300 characters here, before it is stored (one `blocker` text row) or
// commented, and it never goes into a log row: `run.blocked` carries the step and blocker kinds
// only. The owner's ways out are the existing ones: kill the run, or let it expire.
import {
  BLOCKED_WAIT_EXPIRY_DAYS,
  maskLine,
  type Run,
  STEP_BLOCKER_KINDS,
  STEP_LIMITS,
  type StepBlocker,
  type StepBlockerKind,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Fixed text when masking leaves nothing of the step's reason. */
const NO_REASON = '(no reason given)';

/** The step's reason masked and capped at `STEP_LIMITS.blockerReason` (UTF-16 units, as stored). */
export function maskBlockerReason(reason: string): string {
  let masked = maskLine(reason, STEP_LIMITS.blockerReason);
  // `maskLine` counts code points; the stored and served limit counts UTF-16 units.
  while (masked.length > STEP_LIMITS.blockerReason) masked = `${[...masked].slice(0, -2).join('')}…`;
  return masked.length > 0 ? masked : NO_REASON;
}

/**
 * Parks the `running` run on its step's blocker: the masked reason as the run's `blocker` text row,
 * a `run.blocked { step, kind }` log row and `running → waiting (blocked)`, expiring after
 * `BLOCKED_WAIT_EXPIRY_DAYS`. One store transaction. Returns the masked reason it stored.
 */
export async function parkBlocked(
  ctx: Pick<ServiceContext, 'store' | 'clock'>,
  run: Pick<Run, 'id'>,
  stepId: string,
  step: 'build' | 'fix',
  blocker: StepBlocker,
): Promise<string> {
  const maskedReason = maskBlockerReason(blocker.reason);
  await ctx.store.blockRun({
    runId: run.id,
    stepId,
    step,
    kind: blocker.kind,
    maskedReason,
    expiresAt: new Date(ctx.clock.now().getTime() + BLOCKED_WAIT_EXPIRY_DAYS * DAY_MS),
    actor: 'service',
  });
  return maskedReason;
}

/** The pull request comment on a blocked fix: fixed text around the masked, capped reason only. */
export function blockedComment(maskedReason: string): string {
  return [
    'This run is blocked: its fix step reported a blocker it could not clear, so nothing was published.',
    'The run waits for the owner: kill it, or let it expire, then change the brief or retry once the blocker is cleared.',
    '',
    `> ${maskedReason.replace(/[\r\n]+/g, ' ')}`,
  ].join('\n');
}

/**
 * What `status` shows of a run waiting `blocked`: the blocker kind from its latest `run.blocked`
 * row and the masked reason from its `blocker` text row; null for any other run, or when either is
 * gone (an expired text row).
 */
export async function openBlocker(
  ctx: Pick<ServiceContext, 'store'>,
  run: Run,
): Promise<{ kind: StepBlockerKind; reason: string } | null> {
  if (run.state !== 'waiting' || run.waitKind !== 'blocked' || !run.blockerTextId) return null;
  const reason = await ctx.store.getText(run.blockerTextId);
  if (reason === null) return null;
  // GH-136: read from the item's newest row back; a blocked run is its item's open run.
  const row = await ctx.store.latestItemLog({ workItemId: run.workItemId, event: 'run.blocked' });
  const kind = row?.event === 'run.blocked' && row.runId === run.id ? row.data.kind : null;
  if (kind === null || !STEP_BLOCKER_KINDS.includes(kind)) return null;
  return { kind, reason: reason.slice(0, STEP_LIMITS.blockerReason) };
}
