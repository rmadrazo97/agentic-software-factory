// The `raise` module (v0.5, plan-v0.5 §3.1 to §3.3): agent requests. It registers the `close`
// action over `store.closeRaised` and exports `createRaises(ctx)`, the `Raises` part (the `raise`
// tool's sink, the evidence check, the daily expiry) for the wiring.
//
// Wave A (V5-0): `close` is complete over the store port; `createRaises` is the fail-closed
// placeholder (`notWiredRaiseParts`: every raise refused `not-allowed`, nothing checked or
// expired). V5-6 owns this folder and builds the part from `@asf/raise`; V5-11 wires its ticks.
import { type ActionInput, type ActionOutput, ApiError, V05_ACTION_ERRORS } from '@asf/api';
import { type Caller, type Module, notWiredRaiseParts, type Raises, type ServiceContext } from '../context.js';

/**
 * `close {key, reason}` (3.3): an undecided agent item goes `cancelled` with the person's reason.
 * The store checks and moves under the item's row lock; refusals map to `V05_ACTION_ERRORS`.
 */
export async function handleClose(
  ctx: Pick<ServiceContext, 'store' | 'clock'>,
  input: ActionInput<'close'>,
  caller: Caller,
): Promise<ActionOutput<'close'>> {
  const r = await ctx.store
    .closeRaised({ key: input.key, reason: input.reason, now: ctx.clock.now(), actor: caller.actor })
    .catch((e: unknown) => {
      // Wave A: until V5-1 builds the query, every door gets a typed refusal, not a 500.
      if (e instanceof Error && e.name === 'StoreNotBuilt') {
        throw new ApiError('refused', 'close is not built yet', 'not-built');
      }
      throw e;
    });
  if (r.ok) return { key: input.key, state: 'cancelled', reason: input.reason };
  switch (r.error) {
    case 'not-found':
      throw new ApiError('not-found', 'no such item');
    case 'not-agent-raised':
      throw new ApiError(
        V05_ACTION_ERRORS['not-agent-raised'],
        'the item was not raised by an agent',
        'not-agent-raised',
      );
    case 'already-decided':
      throw new ApiError(V05_ACTION_ERRORS['already-decided'], 'the item is already decided', 'already-decided');
    case 'bad-reason':
      throw new ApiError('invalid-input', 'that reason cannot be given');
  }
}

/** The `Raises` part (V5-6). Wave A: the fail-closed placeholder. `ctx` is a getter, read when the part works. */
export function createRaises(_ctx: () => ServiceContext): Raises {
  return notWiredRaiseParts().raises;
}

export const raiseModule: Module = {
  name: 'raise',
  register(ctx, http) {
    http.handle('close', (input, caller) => handleClose(ctx, input, caller));
  },
};
