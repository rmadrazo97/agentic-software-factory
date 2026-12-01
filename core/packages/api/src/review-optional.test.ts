// Decision 75's contract: the reviews mark (least permissive first, `required` by default), and the
// switch view and `merge.auto` rows the factory `status` and the digest carry: strict, codes, keys
// and app names only.
import { describe, expect, it } from 'vitest';
import { AutoMergeSwitchViewSchema, DIGEST_MERGE_AUTO_MAX, DigestViewSchema, MergeAutoRowSchema } from './actions.js';
import { APP_REVIEWS, APP_REVIEWS_DEFAULT } from './states.js';

describe('decision 75: the contract', () => {
  it('reviews: required first (the default), optional the grant', () => {
    expect(APP_REVIEWS).toEqual(['required', 'optional']);
    expect(APP_REVIEWS_DEFAULT).toBe('required');
  });

  it('the switch view: a mode and one reviews code per app; nothing else', () => {
    const v = { mode: 'low-risk', apps: [{ app: 'shop', reviews: 'optional' }] };
    expect(AutoMergeSwitchViewSchema.parse(v)).toEqual(v);
    expect(() => AutoMergeSwitchViewSchema.parse({ ...v, owner: 'octocat' })).toThrow();
    expect(() => AutoMergeSwitchViewSchema.parse({ mode: 'on', apps: [] })).toThrow();
    expect(() =>
      AutoMergeSwitchViewSchema.parse({ mode: 'low-risk', apps: [{ app: 'shop', reviews: 'off' }] }),
    ).toThrow();
  });

  it('a merge.auto row: key, app, time, merged and refusal codes; no text', () => {
    const row = {
      key: 'SHOP-1',
      app: 'shop',
      at: '2026-11-24T10:00:00.000Z',
      merged: false,
      refusals: ['reviews-required'],
    };
    expect(MergeAutoRowSchema.parse(row)).toEqual(row);
    expect(() => MergeAutoRowSchema.parse({ ...row, title: 'x' })).toThrow();
    expect(() => MergeAutoRowSchema.parse({ ...row, refusals: ['because'] })).toThrow();
    const block = DigestViewSchema.shape.mergeAuto;
    const rows = Array.from({ length: DIGEST_MERGE_AUTO_MAX + 1 }, () => row);
    expect(() => block.parse({ switch: { mode: 'report-only', apps: [] }, rows, more: 0 })).toThrow();
    expect(block.parse(undefined)).toBeUndefined();
  });
});
