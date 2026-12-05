// Autonomy review fixes (C-L5): `policy.reviewAgent` with a locked core pack that has no review kit
// (`CorePack.autonomy.review`, the `core:review` skill: a pack pinned before AU-4). Every review
// agent step is refused (`preflight: no-kit-text`) and logged with verdict null, so in
// `agent-reviewed` mode nothing ever merges. The service names it instead of leaving the owner to
// guess: at each apply (start-up included), when the agent's step is refused, and when
// `agent-reviewed` refuses a merge for want of an approval.
import type { CorePack, EffectiveConfig } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { autoMergeModeOf } from '../gates/auto-merge.js';
import { lockedPack } from '../run/checks.js';

/** The notice's fixed name (logs, docs, the doctor). */
export const REVIEW_AGENT_KIT_MISSING = 'review-agent-kit-missing' as const;

export interface ReviewKitNotice {
  rule: typeof REVIEW_AGENT_KIT_MISSING;
  /** The auto-merge mode in force (`agent-reviewed`: nothing merges), or `off`. */
  mode: string;
  message: string;
}

/** Whether `pack` carries the review agent's kit. */
export function hasReviewKit(pack: Pick<CorePack, 'autonomy'> | null): boolean {
  const text = pack?.autonomy?.review?.kitText;
  return typeof text === 'string' && text.length > 0;
}

/** The notice for an applied config and its locked pack, or null (switch off, or the kit is there). */
export function reviewKitNotice(
  config: Pick<EffectiveConfig, 'policy'> | null,
  pack: Pick<CorePack, 'autonomy'> | null,
): ReviewKitNotice | null {
  if (!config?.policy.reviewAgent || hasReviewKit(pack)) return null;
  const mode = autoMergeModeOf([config as EffectiveConfig]) ?? 'off';
  return {
    rule: REVIEW_AGENT_KIT_MISSING,
    mode,
    message:
      mode === 'agent-reviewed'
        ? 'reviewAgent is on but the locked core pack has no review kit (core:review): every agent review is refused, so agent-reviewed auto-merge merges nothing. Run `factory install --update` and merge the lock change.'
        : 'reviewAgent is on but the locked core pack has no review kit (core:review): every agent review is refused. Run `factory install --update` and merge the lock change.',
  };
}

/**
 * The notice for `config` read now from its locked pack (loaded as a run's start loads it); null
 * when the switch is off, the kit is there, or the pack cannot be loaded (that has its own refusal).
 */
export async function reviewKitNoticeNow(
  ctx: Pick<ServiceContext, 'packSource'>,
  config: EffectiveConfig,
): Promise<ReviewKitNotice | null> {
  if (!config.policy.reviewAgent) return null;
  const locked = await lockedPack(ctx, config).catch(() => null);
  if (!locked || !('pack' in locked)) return null;
  return reviewKitNotice(config, locked.pack);
}
