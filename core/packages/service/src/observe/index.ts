// The `observe` module (v0.4, plan-v0.4 §3.1 to §3.5). Wave-A scaffold (V4-0): it registers the
// `digest` action over `ServiceContext.digests` (V4-7) and `store.claimDigestPost` (V4-1), and
// nothing else. V4-8 owns this file from wave B (the module export, `retention.ts`); V4-6 adds
// `export*.ts` (`createExporter`) and V4-7 `digest*.ts` (`createDigests`). The export, expiry and
// prune timers are V4-9's, apart from the loop that drives runs (3.1 step 2, "own timer").
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  DIGEST_CLAIM_DOOR,
  isoWeekOf,
  isoWeekRange,
  V04_ACTION_ERRORS,
} from '@asf/api';
import { type Caller, type Module, NotWired, type ServiceContext } from '../context.js';

/**
 * `digest { week?, claimPost? }` (3.2). `claimPost` is refused on every door but Slack (rule
 * `door`) before anything is read; a week that does not exist is `bad-week`. The view is built
 * first and the post claimed after, so a failed build claims nothing.
 */
export async function handleDigest(
  ctx: Pick<ServiceContext, 'digests' | 'store' | 'clock'>,
  input: ActionInput<'digest'>,
  caller: Caller,
): Promise<ActionOutput<'digest'>> {
  if (input.claimPost === true && caller.door !== DIGEST_CLAIM_DOOR) {
    throw new ApiError('forbidden', `the ${caller.door} door does not claim digest posts`, 'door');
  }
  const week = input.week ?? isoWeekOf(ctx.clock.now());
  if (isoWeekRange(week) === null) throw new ApiError(V04_ACTION_ERRORS['bad-week'], 'no such week', 'bad-week');
  const view = await ctx.digests.build(week, caller).catch((e: unknown) => {
    // Wave A: until V4-9 wires `Digests`, every door gets a typed refusal, not a 500.
    if (e instanceof NotWired) throw new ApiError('refused', 'the digest is not built yet', 'not-built');
    throw e;
  });
  if (input.claimPost !== true) return view;
  const claimed = await ctx.store.claimDigestPost({ week, actor: caller.actor });
  return { ...view, claimed };
}

export const observeModule: Module = {
  name: 'observe',
  register(ctx, http) {
    http.handle('digest', (input, caller) => handleDigest(ctx, input, caller));
  },
};
