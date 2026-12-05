// Autonomy review fixes (C-L5): `reviewAgent` on with a locked core pack that has no review kit is
// named `review-agent-kit-missing`; in `agent-reviewed` mode the notice says nothing merges.
import type { CorePack, EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  hasReviewKit,
  REVIEW_AGENT_KIT_MISSING,
  REVIEW_KIT_FIX,
  reviewKitNotice,
  reviewKitState,
} from './kit-notice.js';

const policy = (over: Partial<EffectiveConfig['policy']>) => ({ policy: over as EffectiveConfig['policy'] });
const NO_KIT = { autonomy: undefined } as unknown as CorePack;
const KIT = { autonomy: { review: { kitText: 'review kit\n' } } } as unknown as CorePack;

describe('the review agent kit notice (C-L5)', () => {
  it('off (no reviewAgent): no notice, whatever the pack', () => {
    expect(reviewKitNotice(policy({}), NO_KIT)).toBeNull();
    expect(reviewKitNotice(null, null)).toBeNull();
  });

  it('on with the kit: no notice', () => {
    expect(hasReviewKit(KIT)).toBe(true);
    expect(reviewKitNotice(policy({ reviewAgent: { fixOn: ['high'] } }), KIT)).toBeNull();
  });

  it('on without the kit (or with no pack): named review-agent-kit-missing', () => {
    for (const pack of [NO_KIT, null, { autonomy: { review: { kitText: '' } } } as unknown as CorePack]) {
      expect(reviewKitNotice(policy({ reviewAgent: { fixOn: [] } }), pack)).toMatchObject({
        rule: REVIEW_AGENT_KIT_MISSING,
        mode: 'off',
      });
    }
    expect(REVIEW_AGENT_KIT_MISSING).toBe('review-agent-kit-missing');
  });

  it('agent-reviewed mode says why nothing merges', () => {
    const n = reviewKitNotice(
      policy({
        reviewAgent: { fixOn: ['high'] },
        autoMerge: { mode: 'agent-reviewed' } as EffectiveConfig['policy']['autoMerge'],
      }),
      NO_KIT,
    );
    expect(n).toMatchObject({ rule: REVIEW_AGENT_KIT_MISSING, mode: 'agent-reviewed' });
    expect(n?.message).toContain('agent-reviewed auto-merge merges nothing');
  });
});

// P-H1: factory `status` names a review agent that cannot run, and the fix moves the ref first.
describe('the review kit state for factory status (P-H1)', () => {
  const lock = {
    alias: 'core',
    git: 'https://example.invalid/o/f',
    ref: 'v1.0.0',
    commit: 'a'.repeat(40),
    contentHash: `sha256:${'b'.repeat(64)}`,
  };
  const source = { commit: lock.commit, contentHash: lock.contentHash };
  const config = (on: boolean) =>
    ({
      pack: lock,
      policy: { ...(on ? { reviewAgent: {} } : {}), packs: { allow: [] } },
    }) as unknown as EffectiveConfig;
  type Ctx = Parameters<typeof reviewKitState>[0];
  const ctx = (pack: unknown) => ({ packSource: { load: async () => pack } }) as unknown as Ctx;

  it('absent while the agent is off or the pack cannot be loaded; else ok or missing', async () => {
    expect(await reviewKitState(ctx({ ...KIT, source }), config(false))).toBeUndefined();
    expect(await reviewKitState(ctx({ ...KIT, source }), config(true))).toBe('ok');
    expect(await reviewKitState(ctx({ ...NO_KIT, source }), config(true))).toBe('missing');
    const failing = { packSource: { load: async () => Promise.reject(new Error('x')) } } as unknown as Ctx;
    expect(await reviewKitState(failing, config(true))).toBeUndefined();
  });

  it('the fix names the ref change before install (install alone rewrites nothing)', () => {
    expect(REVIEW_KIT_FIX).toMatch(/packs\.core\.ref.*factory install --update/);
  });
});
