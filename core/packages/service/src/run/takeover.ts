// The takeover marker (v0.2 review M1 kept under OAuth; request V3-7, coordinator note). v0.2's
// launcher minted a takeover session token after its takeover check; v0.3 retires session tokens,
// so `factory start` records the passed check here instead (`takeover`, CLI only), and the
// read-only `/session` brief read honours it under v0.2's conditions. Everything fails closed:
// no marker, another identity, an expired marker or a later run serves nothing.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  StoreConflictError,
  TAKEOVER_CLOSED_RULE,
  TAKEOVER_MARKER_TTL_MS,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';

type TakeoverCtx = Pick<ServiceContext, 'store' | 'clock'>;

/** `takeover` (CLI only: the HTTP API refuses every other door before this runs). */
export async function recordTakeover(
  ctx: TakeoverCtx,
  input: ActionInput<'takeover'>,
  caller: Caller,
): Promise<ActionOutput<'takeover'>> {
  if (caller.door !== 'cli') throw new ApiError('forbidden', 'takeover is recorded by factory start only', 'door');
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item');
  const now = ctx.clock.now();
  try {
    const m = await ctx.store.recordTakeover({
      workItemId: item.id,
      runId: input.runId,
      ownerId: caller.owner.id,
      now,
      expiresAt: new Date(now.getTime() + TAKEOVER_MARKER_TTL_MS),
    });
    return { key: item.key, runId: m.runId, expiresAt: m.expiresAt.toISOString() };
  } catch (err) {
    if (err instanceof StoreConflictError && err.code === 'not-found') {
      throw new ApiError('not-found', 'no such run for that item');
    }
    if (err instanceof StoreConflictError && err.code === 'state') {
      throw new ApiError('conflict', 'only the latest failed or cancelled run is taken over', TAKEOVER_CLOSED_RULE);
    }
    throw err;
  }
}

/**
 * The run a `/session` caller may read an ended item's brief for: only for a call the MCP door
 * marked as its `/session` endpoint (`sessionUserId`), by the configured owner, with an unexpired
 * marker that owner recorded for the item. The reader (`StepInputs.forSession`) then checks that
 * the run is still the item's latest and both are `failed` or `cancelled`. Null otherwise.
 */
export async function takeoverRunFor(ctx: TakeoverCtx, key: string, caller: Caller): Promise<string | null> {
  const uid = caller.sessionUserId;
  if (uid === undefined || caller.door !== 'mcp' || uid !== caller.owner.id) return null;
  const item = await ctx.store.getWorkItemByKey(key);
  if (!item) return null;
  const m = await ctx.store.findTakeover({ workItemId: item.id, ownerId: uid, now: ctx.clock.now() });
  return m?.runId ?? null;
}
