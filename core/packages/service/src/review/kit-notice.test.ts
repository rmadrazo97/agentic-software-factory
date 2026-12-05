// Autonomy review fixes (C-L5): `reviewAgent` on with a locked core pack that has no review kit is
// named `review-agent-kit-missing`; in `agent-reviewed` mode the notice says nothing merges.
import type { CorePack, EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { hasReviewKit, REVIEW_AGENT_KIT_MISSING, reviewKitNotice } from './kit-notice.js';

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
