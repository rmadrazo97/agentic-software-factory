// Decisions 68 and 75: the digest's switch block in Slack: the mode, the review-optional repos and
// each merge.auto row as key, app and codes. No person, no text.
import { describe, expect, it } from 'vitest';
import { digest, factoryStatus as statusText } from './templates.js';
import { digestView, factoryStatus } from './testing/fixtures.js';

describe('decisions 68 and 75: the switch block', () => {
  it('lists the switch, the review-optional repos and every merge.auto row', () => {
    const text = digest(
      digestView({
        mergeAuto: {
          switch: {
            mode: 'low-risk',
            apps: [
              { app: 'shop', reviews: 'optional' },
              { app: 'web', reviews: 'required' },
            ],
          },
          rows: [
            { key: 'WEB-2', app: 'web', at: '2026-11-24T10:00:00.000Z', merged: false, refusals: ['reviews-required'] },
            { key: 'SHOP-1', app: 'shop', at: '2026-11-25T10:00:00.000Z', merged: true, refusals: [] },
          ],
          more: 1,
        },
      }),
    );
    expect(text).toContain(
      'Auto-merge: low-risk (review-optional repos only) · review-optional repos: shop · merge.auto 3 (1 merged)',
    );
    expect(text).toContain('• WEB-2 web refused reviews-required');
    expect(text).toContain('• SHOP-1 shop merged');
    expect(text).toContain('• 1 more');
  });

  it('an older service without the block prints none of it', () => {
    expect(digest(digestView())).not.toContain('merge.auto');
  });

  it('factory status names the switch and the review-optional repos', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const on = statusText(
      factoryStatus({ autoMerge: { mode: 'low-risk', apps: [{ app: 'shop', reviews: 'optional' }] } }),
      now,
    );
    expect(on).toContain('Auto-merge: low-risk (review-optional repos only) · review-optional repos: shop');
    expect(statusText(factoryStatus(), now)).not.toContain('Auto-merge');
  });
});
