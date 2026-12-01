// Decisions 68 and 75: the switch and the review-optional repos in `factory status`, and the
// digest's switch block with every `merge.auto` row. Codes, keys and app names only.
import { type ActionOutput, DigestViewSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderFactoryStatus } from './render.js';
import { renderAutoMergeSwitch, renderMergeAutoDigest } from './render-auto-merge.js';
import { renderDigest } from './render-digest.js';
import { factoryStatus } from './testing/fixtures.js';

type Digest = ActionOutput<'digest'>;

const SWITCH_ON = {
  mode: 'low-risk' as const,
  apps: [
    { app: 'shop', reviews: 'optional' as const },
    { app: 'web', reviews: 'required' as const },
  ],
};

const BLOCK: NonNullable<Digest['mergeAuto']> = {
  switch: SWITCH_ON,
  rows: [
    { key: 'WEB-2', app: 'web', at: '2026-11-24T10:00:00.000Z', merged: false, refusals: ['reviews-required'] },
    { key: 'SHOP-1', app: 'shop', at: '2026-11-25T10:00:00.000Z', merged: true, refusals: [] },
    {
      key: 'SHOP-3',
      app: 'shop',
      at: '2026-11-26T10:00:00.000Z',
      merged: false,
      refusals: ['report-blocked', 'checks-not-green'],
    },
  ],
  more: 0,
};

describe('decisions 68 and 75: the switch as the CLI prints it', () => {
  it('names the mode and the review-optional repos', () => {
    expect(renderAutoMergeSwitch(SWITCH_ON)).toBe(
      'low-risk (merges the lowest tier with no click, on review-optional repos only); review-optional repos: shop',
    );
    expect(renderAutoMergeSwitch({ mode: 'report-only', apps: [{ app: 'web', reviews: 'required' }] })).toBe(
      'report-only (nothing merges without your approval); review-optional repos: none',
    );
  });

  it('factory status shows the line; an older service without it shows none', () => {
    expect(renderFactoryStatus(factoryStatus({ autoMerge: SWITCH_ON }))).toContain(
      'auto-merge   low-risk (merges the lowest tier with no click, on review-optional repos only); review-optional repos: shop',
    );
    expect(renderFactoryStatus(factoryStatus())).not.toContain('auto-merge   ');
  });

  it('the digest block lists every merge.auto row, an unmarked repo’s refusal as expected', () => {
    DigestViewSchema.shape.mergeAuto.parse(BLOCK);
    expect(renderMergeAutoDigest(BLOCK)).toEqual([
      'Auto-merge: low-risk (merges the lowest tier with no click, on review-optional repos only); review-optional repos: shop',
      '  merge.auto this week: 3 (1 merged, 2 refused)',
      '  2026-11-24T10:00:00.000Z  WEB-2     web  refused reviews-required (reviews required on this repo)',
      '  2026-11-25T10:00:00.000Z  SHOP-1    shop  merged',
      '  2026-11-26T10:00:00.000Z  SHOP-3    shop  refused report-blocked, checks-not-green',
    ]);
    expect(renderMergeAutoDigest({ ...BLOCK, rows: [], more: 4 })[1]).toBe(
      '  merge.auto this week: 4 (0 merged, 0 refused, 4 more not listed)',
    );
  });

  it('renderDigest prints the block, and says the report merges on review-optional repos when on', () => {
    const d: Digest = {
      window: {
        week: '2026-W48',
        start: '2026-11-23T00:00:00.000Z',
        end: '2026-11-30T00:00:00.000Z',
        weeks: 1,
        countsOnly: false,
        early: false,
      },
      heartbeat: [],
      needsYou: [],
      needsYouMore: 0,
      limitFailures: [],
      refusals: [],
      unverified: 0,
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
      autoMerge: { would: 2, total: 3, byBlocker: [], laterChanged: 0 },
      mergeAuto: BLOCK,
    };
    const out = renderDigest(d);
    expect(out).toContain('Would auto-merge (the switch merges these on review-optional repos only): 2 of 3');
    expect(out).toContain('  merge.auto this week: 3 (1 merged, 2 refused)');
    const { mergeAuto: _m, ...older } = d;
    expect(renderDigest(older)).toContain(
      'Would auto-merge (report only; every change merged on your approval): 2 of 3',
    );
    expect(renderDigest(older)).not.toContain('merge.auto');
  });
});
