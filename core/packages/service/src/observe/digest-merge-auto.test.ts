// Decisions 68 and 75: the digest's switch block. The switch and the review-optional repos from the
// applied Policy; every `merge.auto` row of the window, oldest first, as key, app, merged and codes;
// nothing with no applied config. The whole view stays strict.
import {
  DIGEST_MERGE_AUTO_MAX,
  DigestViewSchema,
  type EffectiveConfig,
  type LogEntryInput,
  type RunLogEntry,
  type WorkItem,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { mergeAutoDigest } from './digest-merge-auto.js';

const START = new Date('2026-11-23T00:00:00Z');
const END = new Date('2026-11-30T00:00:00Z');
const SHA = 'a'.repeat(40);

function config(mode: 'low-risk' | undefined, optional: readonly string[]): EffectiveConfig {
  return {
    apps: { shop: { repo: { owner: 'o', name: 'shop' } }, web: { repo: { owner: 'o', name: 'web' } } },
    policy: {
      apps: Object.fromEntries(
        ['shop', 'web'].map((a) => [
          a,
          { triggers: ['request'], ...(optional.includes(a) ? { reviews: 'optional' } : {}) },
        ]),
      ),
      autoMerge: { apps: null, paths: ['docs/**'], maxLines: 50, require: [], ...(mode ? { mode } : {}) },
    },
  } as unknown as EffectiveConfig;
}

function row(id: number, at: Date, itemId: string, refusals: string[]): RunLogEntry {
  const merged = refusals.length === 0;
  return {
    id,
    at,
    event: 'merge.auto',
    data: { mode: 'low-risk', merged, headSha: SHA, refusals, blockers: [], mergeSha: merged ? SHA : null },
    workItemId: itemId,
    runId: null,
    stepId: null,
    decision: merged ? 'ok' : 'refused',
    reason: null,
    actor: 'service',
  } as unknown as RunLogEntry & LogEntryInput;
}

function ctx(cfg: EffectiveConfig | null, rows: RunLogEntry[]) {
  const items: Record<string, Pick<WorkItem, 'key' | 'app'>> = {
    i1: { key: 'SHOP-1', app: 'shop' },
    i2: { key: 'WEB-2', app: 'web' },
  };
  return {
    factory: { current: () => cfg },
    store: {
      digestRows: async (i: { events?: readonly string[] }) => {
        expect(i.events).toEqual(['merge.auto']);
        return rows;
      },
      getWorkItem: async (id: string) => (items[id] ? (items[id] as WorkItem) : null),
    },
  } as never;
}

describe('decisions 68 and 75: the digest switch block', () => {
  it('the switch, the review-optional repos and every merge.auto row, oldest first', async () => {
    const rows = [
      row(3, new Date('2026-11-25T10:00:00Z'), 'i1', []),
      row(1, new Date('2026-11-24T10:00:00Z'), 'i2', ['reviews-required']),
      row(2, new Date('2026-11-24T11:00:00Z'), 'i1', ['checks-not-green']),
    ];
    const block = await mergeAutoDigest(ctx(config('low-risk', ['shop']), rows), START, END);
    expect(block).toEqual({
      switch: {
        mode: 'low-risk',
        apps: [
          { app: 'shop', reviews: 'optional' },
          { app: 'web', reviews: 'required' },
        ],
      },
      rows: [
        { key: 'WEB-2', app: 'web', at: '2026-11-24T10:00:00.000Z', merged: false, refusals: ['reviews-required'] },
        { key: 'SHOP-1', app: 'shop', at: '2026-11-24T11:00:00.000Z', merged: false, refusals: ['checks-not-green'] },
        { key: 'SHOP-1', app: 'shop', at: '2026-11-25T10:00:00.000Z', merged: true, refusals: [] },
      ],
      more: 0,
    });
    expect(DigestViewSchema.shape.mergeAuto.parse(block)).toEqual(block);
  });

  it('off, nothing marked: the switch reads report-only and no repo is review-optional', async () => {
    const block = await mergeAutoDigest(ctx(config(undefined, []), []), START, END);
    expect(block?.switch).toEqual({
      mode: 'report-only',
      apps: [
        { app: 'shop', reviews: 'required' },
        { app: 'web', reviews: 'required' },
      ],
    });
    expect(block?.rows).toEqual([]);
  });

  it('beyond the cap the rest are counted; no applied config leaves the block out', async () => {
    const many = Array.from({ length: DIGEST_MERGE_AUTO_MAX + 3 }, (_, i) =>
      row(i + 1, new Date(START.getTime() + i * 1000), 'i1', ['reviews-required']),
    );
    const block = await mergeAutoDigest(ctx(config('low-risk', []), many), START, END);
    expect(block?.rows).toHaveLength(DIGEST_MERGE_AUTO_MAX);
    expect(block?.more).toBe(3);
    expect(await mergeAutoDigest(ctx(null, many), START, END)).toBeUndefined();
  });
});
