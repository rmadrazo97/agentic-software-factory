// The level re-read (plan-v0.8 3.5; identity 8: "the requester's level is re-checked at every issue.
// If it is gone, the run waits"; inv-78's "a level removed mid-run: the next step waits"). Every
// step of a person's run starts only while its accountable person (the item's `requester`, an
// opaque ID) still holds Build, read again from the forge through `People.stepStart` (no cache):
// host teams with `policy.levels`; without them decision 60's default (the configured owner Ship
// with no forge read, the control repository's writers Build). Otherwise the run parks
// `waiting (level)` for `LEVEL_WAIT_EXPIRY_DAYS`; the run module's tick reads the level again for
// each such run and queues it once the level is back, or cancels it `expired` at the deadline. A
// forge that does not answer is no level (fail closed).
// Without `policy.levels` the start checks' `owner-mismatch` also stands (v0.7). An event item
// (`sre`, decision 50) has no accountable person: its brief is the service's own row and nobody
// accepts it.
import {
  canMoveItem,
  type EffectiveConfig,
  LEVEL_WAIT_EXPIRY_DAYS,
  type PeopleRefusal,
  type Run,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export type LevelGate = { go: true } | { go: false; why: PeopleRefusal };

/** True when the applied policy reads levels from host teams (v0.8 people), not v0.7's one owner. */
export function levelsOn(config: Pick<EffectiveConfig, 'policy'>): boolean {
  const l = config.policy.levels;
  return l !== null && l !== undefined;
}

/**
 * May a step of `item`'s run start now? `go` for an event item; otherwise the accountable person
 * must hold Build now (`People.stepStart`). Without levels, an item with no opaque requester (made
 * before v0.8) that is the configured owner's goes as in v0.7. No accountable person, a forge that
 * does not answer or a `people` that throws: `go: false` (fail closed: missing data is never a level).
 */
export async function levelGate(
  ctx: Pick<ServiceContext, 'people'> & Partial<Pick<ServiceContext, 'config'>>,
  config: Pick<EffectiveConfig, 'policy'>,
  item: Pick<WorkItem, 'requester' | 'eventKind'> & Partial<Pick<WorkItem, 'requesterId'>>,
): Promise<LevelGate> {
  if (item.eventKind) return { go: true };
  const accountable = item.requester ?? null;
  if (!accountable) {
    const owner = ctx.config?.owner.id;
    if (!levelsOn(config) && owner !== undefined && item.requesterId === owner) return { go: true };
    return { go: false, why: 'not-a-member' };
  }
  try {
    const r = await ctx.people.stepStart(accountable);
    return r.go ? { go: true } : { go: false, why: r.why };
  } catch {
    return { go: false, why: 'level-unreadable' };
  }
}

/**
 * Parks a `running` run `waiting (level)` until the level is back or `LEVEL_WAIT_EXPIRY_DAYS` pass;
 * the item stays `running`. A run that moved meanwhile (a kill) is left as it is.
 */
export async function parkOnLevel(
  ctx: Pick<ServiceContext, 'store' | 'clock' | 'log'>,
  runId: string,
  why: PeopleRefusal,
): Promise<void> {
  try {
    await ctx.store.moveRun(runId, {
      from: 'running',
      to: 'waiting',
      waitKind: 'level',
      expiresAt: new Date(ctx.clock.now().getTime() + LEVEL_WAIT_EXPIRY_DAYS * DAY_MS),
      actor: 'service',
    });
    ctx.log.warn('run.level_wait', { runId, why });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

/**
 * The tick's sweep of `waiting (level)` runs: past the deadline, cancelled `expired`; else the level
 * is read again and, when it holds, the run goes back to `queued` (its item too) and starts through
 * the ordinary claim, where every start check runs again. Returns how many moved.
 */
export async function sweepLevelWaits(
  ctx: Pick<ServiceContext, 'store' | 'clock' | 'people' | 'factory'> & Partial<Pick<ServiceContext, 'config'>>,
): Promise<{ requeued: number; expired: number }> {
  const out = { requeued: 0, expired: 0 };
  const waiting = await ctx.store.listRuns({ states: ['waiting'], waitKind: 'level' });
  if (waiting.length === 0) return out;
  const now = ctx.clock.now().getTime();
  const config = ctx.factory.current();
  for (const run of waiting) {
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (run.expiresAt && run.expiresAt.getTime() <= now) {
      if (await moveFromLevel(ctx, run, item, 'cancelled')) out.expired += 1;
      continue;
    }
    if (!config || !item) continue;
    const gate = await levelGate(ctx, config, item);
    if (gate.go && (await moveFromLevel(ctx, run, item, 'queued'))) out.requeued += 1;
  }
  return out;
}

async function moveFromLevel(
  ctx: Pick<ServiceContext, 'store'>,
  run: Run,
  item: WorkItem | null,
  to: 'queued' | 'cancelled',
): Promise<boolean> {
  try {
    await ctx.store.moveRun(run.id, {
      from: 'waiting',
      to,
      actor: 'service',
      ...(to === 'cancelled' ? { reason: 'expired' as const } : {}),
      ...(item && canMoveItem(item.state, to) ? { item: { from: item.state, to } } : {}),
    });
    return true;
  } catch (err) {
    if (err instanceof StoreConflictError) return false;
    throw err;
  }
}
