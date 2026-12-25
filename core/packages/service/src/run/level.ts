// The level re-read (plan-v0.8 3.5; identity 8: "the requester's level is re-checked at every issue.
// If it is gone, the run waits"; inv-78's "a level removed mid-run: the next step waits"). Every
// step of a person's run starts only while its accountable person (the item's `requester`, an
// opaque ID) may still act, read again from the forge (no cache). Otherwise the run parks
// `waiting (level)` for `LEVEL_WAIT_EXPIRY_DAYS`; the run module's tick reads it again for each such
// run and queues it once it holds, or cancels it `expired` at the deadline. A forge that does not
// answer is no level (fail closed). An event item (`sre`, decision 50) has no accountable person:
// its brief is the service's own row and nobody accepts it.
//
// Sign-in plan item 9 (decision github-signin §5.5, §5.6): the host-team `policy.levels` are gone.
// - `access.fromGitHub` off (the default, today): `People.stepStart`, decision 60 (the configured
//   owner Ship with no forge read, the control repository's writers Build), and the start checks'
//   `owner-mismatch` stands: only the configured owner's items start.
// - On: a person's item starts too, and at each step the accountable person must hold the role that
//   approves a plan (`ACTION_ROLES.accept`) on the repository of the item's app, read live from
//   GitHub (`roleFor`): a run parks when its accountable person loses it.
import {
  canMoveItem,
  type EffectiveConfig,
  LEVEL_WAIT_EXPIRY_DAYS,
  type PeopleRefusal,
  type Run,
  roleMeets,
  roleNeedFor,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { roleReaderOf } from '../intake/decision-role.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export type LevelGate = { go: true } | { go: false; why: PeopleRefusal };

/**
 * True while `access.fromGitHub` is on in `config`: anyone's item may start, judged by the
 * accountable person's GitHub role (sign-in plan item 9). Off: only the configured owner's items.
 */
export function personItemsOn(config: Pick<EffectiveConfig, 'policy'>): boolean {
  return config.policy.access?.fromGitHub === true;
}

/**
 * May a step of `item`'s run start now? `go` for an event item, and for an item with no opaque
 * requester (made before v0.8) that is the configured owner's. Otherwise the accountable person
 * must still be allowed: with `access.fromGitHub` on, `accept`'s role on the item's app's repository,
 * read live; off, Build (`People.stepStart`). No accountable person, a forge that does not answer or a
 * `people` that throws: `go: false` (fail closed: missing data is never a level).
 */
export async function levelGate(
  ctx: Pick<ServiceContext, 'people' | 'store' | 'forge' | 'log'> & Partial<Pick<ServiceContext, 'config'>>,
  config: Pick<EffectiveConfig, 'policy' | 'apps'>,
  item: Pick<WorkItem, 'requester' | 'eventKind' | 'app'> & Partial<Pick<WorkItem, 'requesterId'>>,
): Promise<LevelGate> {
  if (item.eventKind) return { go: true };
  const accountable = item.requester ?? null;
  if (!accountable) {
    const owner = ctx.config?.owner.id;
    if (owner !== undefined && item.requesterId === owner) return { go: true };
    return { go: false, why: 'not-a-member' };
  }
  try {
    if (personItemsOn(config)) return await roleGate(ctx, config, item.app, accountable, ctx.config?.owner.id);
    const r = await ctx.people.stepStart(accountable);
    return r.go ? { go: true } : { go: false, why: r.why };
  } catch {
    return { go: false, why: 'level-unreadable' };
  }
}

/**
 * The switch-on gate: the role `accept` needs on the item's app's repository, read live, so a plan
 * someone may approve is never one whose run then parks (decision 103). An app outside the
 * configuration (an onboarding's proposed name) has no repository to judge: as for its decision
 * (`intake/decision-role.ts`, owner-only until the owner decides the `onboard` row), only the
 * configured owner's run goes.
 */
async function roleGate(
  ctx: Pick<ServiceContext, 'store' | 'forge' | 'log'>,
  config: Pick<EffectiveConfig, 'apps'>,
  app: string,
  accountable: string,
  ownerId: number | undefined,
): Promise<LevelGate> {
  const forgeId = await ctx.store.forgeIdOf(accountable);
  if (forgeId === null) return { go: false, why: 'not-a-member' };
  const repo = Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (repo === undefined) return forgeId === ownerId ? { go: true } : { go: false, why: 'not-a-member' };
  const r = await roleReaderOf(ctx).roleFor(forgeId, repo);
  if (r.kind === 'role') {
    return roleMeets(roleNeedFor('accept'), { appRole: r.role }) ? { go: true } : { go: false, why: 'level-too-low' };
  }
  if (r.kind === 'none') return { go: false, why: 'not-a-member' };
  return { go: false, why: 'level-unreadable' };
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
  ctx: Pick<ServiceContext, 'store' | 'clock' | 'people' | 'factory' | 'forge' | 'log'> &
    Partial<Pick<ServiceContext, 'config'>>,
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
