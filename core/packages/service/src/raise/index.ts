// The `raise` module (v0.5, plan-v0.5 §3.1 to §3.3): agent requests. It registers the `close`
// action over `store.closeRaised` and exports `createRaises(ctx)`, the `Raises` part (the `raise`
// tool's sink, the evidence check, the daily expiry) for the wiring, which ticks the last two.
// The logic is `@asf/raise`'s pure functions; this folder gives them the store, the step row, the
// effective config, the sandbox and the forge.
import {
  type ActionInput,
  type ActionOutput,
  type AlertRaiseInput,
  ApiError,
  type CorePack,
  type RaiseAnswer,
  type RaiseInput,
  type Store,
  V05_ACTION_ERRORS,
} from '@asf/api';
import { expiryCutoff } from '@asf/raise';
import type { Clock } from '@asf/seams';
import type { Caller, Module, PackSource, Raises, ServiceContext } from '../context.js';
import { securityAgentTools } from '../triggers/addon.js';
import { EvidenceChecker, type EvidenceCheckOptions, type EvidenceDeps } from './evidence.js';
import { type RaiseSinkDeps, raiseFromRunToken } from './sink.js';

export { EvidenceChecker, type EvidenceCheckOptions, type EvidenceDeps } from './evidence.js';
export { factsFor, type RaiseSinkDeps, raiseFromRunToken } from './sink.js';

/**
 * `close {key, reason}` (3.3): an undecided agent item goes `cancelled` with the person's reason.
 * The store checks and moves under the item's row lock; refusals map to `V05_ACTION_ERRORS`.
 */
export async function handleClose(
  ctx: Pick<ServiceContext, 'store' | 'clock'>,
  input: ActionInput<'close'>,
  caller: Caller,
): Promise<ActionOutput<'close'>> {
  const r = await ctx.store.closeRaised({
    key: input.key,
    reason: input.reason,
    now: ctx.clock.now(),
    actor: caller.actor,
  });
  if (r.ok) return { key: input.key, state: 'cancelled', reason: input.reason };
  switch (r.error) {
    case 'not-found':
      throw new ApiError('not-found', 'no such item', 'unknown-key');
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

/** What the `Raises` part reads; `ServiceContext` has all of it (tests pass fakes). */
export type RaiseContext = RaiseSinkDeps &
  EvidenceDeps & {
    store: RaiseSinkDeps['store'] & EvidenceDeps['store'] & Pick<Store, 'expireRaised'>;
    clock: Pick<Clock, 'now'>;
    /** v0.8 agentic defence: the pinned security pack (an `alert` run's agent tools). */
    packSource?: PackSource;
    /** v1.x ASK: the applied locked core pack (its `core:answer` agent's tools). */
    pack?: Pick<CorePack, 'agents'>;
  };

/** The `Raises` part. `ctx` is a getter, read when a raise, check or sweep runs. No method throws. */
export class RaiseParts implements Raises {
  private readonly evidence: EvidenceChecker;

  constructor(
    private readonly ctx: () => RaiseContext,
    opts: { evidence?: EvidenceCheckOptions } = {},
  ) {
    this.evidence = new EvidenceChecker(ctx, opts.evidence);
  }

  raise(tokenHash: string, input: RaiseInput | AlertRaiseInput): Promise<RaiseAnswer> {
    const ctx = this.ctx();
    // v0.8 agentic defence (VS-6): an `alert` run's agent tools come from its security pack.
    return raiseFromRunToken(
      {
        ...ctx,
        alertAgentTools: (agent) => securityAgentTools(ctx, agent),
        // v1.x ASK: the locked pack's `core:answer` tools, for an ask step's raise.
        answerAgentTools: () => ctx.pack?.agents.answer?.tools ?? null,
      },
      tokenHash,
      input,
    );
  }

  checkEvidence(): Promise<void> {
    return this.evidence.checkOne();
  }

  /** The daily tick: undecided public agent items older than `RAISED_EXPIRY_DAYS` close as `expired`. */
  async sweep(): Promise<{ expired: number }> {
    const ctx = this.ctx();
    try {
      const now = ctx.clock.now();
      const r = await ctx.store.expireRaised({ cutoff: expiryCutoff(now), now });
      if (r.expired > 0) ctx.log.info('raise.expired', { expired: r.expired });
      return r;
    } catch (err) {
      ctx.log.error('raise.sweep_failed', { error: err instanceof Error ? err.name : 'unknown' });
      return { expired: 0 };
    }
  }
}

/** The `Raises` part for the wiring (V5-11 ticks `checkEvidence` and, daily, `sweep`). */
export function createRaises(ctx: () => ServiceContext): Raises {
  return new RaiseParts(ctx);
}

export const raiseModule: Module = {
  name: 'raise',
  register(ctx, http) {
    http.handle('close', (input, caller) => handleClose(ctx, input, caller));
  },
};
