import type { ClosedPr } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { FAILED_PR_LOOKUPS_MAX, failedPrsMerged } from './failed-pr-merged.js';
import { NOT_MERGED_TTL_MS } from './session-rows.js';

const repo = { owner: 'acme', name: 'web' };

function fakeForge(closed: Record<string, ClosedPr[]>) {
  const looked: string[] = [];
  return {
    looked,
    fail: false,
    async closedPRs(_r: unknown, branch: string): Promise<ClosedPr[]> {
      looked.push(branch);
      if (this.fail) throw new Error('down');
      return closed[branch] ?? [];
    },
  };
}

describe('failedPrsMerged', () => {
  it("says merged only for the run's own pull request, and caches the answers", async () => {
    const forge = fakeForge({
      'factory/GH-1-a': [{ number: 4, headSha: 'a'.repeat(40), merged: true }],
      'factory/GH-2-b': [{ number: 5, headSha: 'b'.repeat(40), merged: false }],
      // Another pull request from the same branch was merged; the run's own was not.
      'factory/GH-3-c': [
        { number: 9, headSha: 'c'.repeat(40), merged: true },
        { number: 6, headSha: 'd'.repeat(40), merged: false },
      ],
    });
    const prs = [
      { repo, branch: 'factory/GH-1-a', prNumber: 4 },
      { repo, branch: 'factory/GH-2-b', prNumber: 5 },
      { repo, branch: 'factory/GH-3-c', prNumber: 6 },
    ];
    expect(await failedPrsMerged(forge, prs, 0)).toEqual([true, false, false]);
    expect(forge.looked).toHaveLength(3);

    // Polled again: nothing is read. Past the "not merged" TTL only those are read again.
    forge.looked.length = 0;
    expect(await failedPrsMerged(forge, prs, 1000)).toEqual([true, false, false]);
    expect(forge.looked).toEqual([]);
    expect(await failedPrsMerged(forge, prs, NOT_MERGED_TTL_MS)).toEqual([true, false, false]);
    expect(forge.looked).toEqual(['factory/GH-2-b', 'factory/GH-3-c']);
  });

  it('a failed read is unknown and not kept', async () => {
    const forge = fakeForge({ 'factory/GH-1-a': [{ number: 4, headSha: 'a'.repeat(40), merged: true }] });
    const prs = [{ repo, branch: 'factory/GH-1-a', prNumber: 4 }];
    forge.fail = true;
    expect(await failedPrsMerged(forge, prs, 0)).toEqual([undefined]);
    forge.fail = false;
    expect(await failedPrsMerged(forge, prs, 0)).toEqual([true]);
    expect(forge.looked).toHaveLength(2);
  });

  it(`reads at most ${FAILED_PR_LOOKUPS_MAX} branches per answer; the rest come on later polls`, async () => {
    const forge = fakeForge({});
    const prs = Array.from({ length: FAILED_PR_LOOKUPS_MAX + 3 }, (_, i) => ({
      repo,
      branch: `factory/GH-${i + 1}-x`,
      prNumber: i + 1,
    }));
    const first = await failedPrsMerged(forge, prs, 0);
    expect(forge.looked).toHaveLength(FAILED_PR_LOOKUPS_MAX);
    expect(first.filter((m) => m === undefined)).toHaveLength(3);
    forge.looked.length = 0;
    expect(await failedPrsMerged(forge, prs, 1)).toEqual(prs.map(() => false));
    expect(forge.looked).toHaveLength(3);
  });
});
