// Issue #64 review: the merged-head cache behind the session-branch rows.
import type { Pr, Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { MergedHeads, NOT_MERGED_TTL_MS, readSessionRows } from './session-rows.js';

describe('MergedHeads', () => {
  it('keeps "merged" for good and "not merged" for the TTL', () => {
    const c = new MergedHeads();
    c.set('yes', true, 0);
    c.set('no', false, 0);
    expect(c.get('yes', 10 * NOT_MERGED_TTL_MS)).toBe(true);
    expect(c.get('no', NOT_MERGED_TTL_MS - 1)).toBe(false);
    expect(c.get('no', NOT_MERGED_TTL_MS)).toBeUndefined();
    expect(c.get('unknown', 0)).toBeUndefined();
  });

  it('is bounded: the least recently used answer is dropped first', () => {
    const c = new MergedHeads(2);
    c.set('a', true, 0);
    c.set('b', true, 0);
    expect(c.get('a', 0)).toBe(true); // a is now the most recent
    c.set('c', true, 0);
    expect(c.get('b', 0)).toBeUndefined();
    expect(c.get('a', 0)).toBe(true);
    expect(c.get('c', 0)).toBe(true);
  });
});

describe('readSessionRows', () => {
  const OWNER = 7;
  const REVIEWER = 8;
  const pr = (n: number): Pr => ({
    number: n,
    title: `Change ${n}`,
    headRef: `session/change-${n}`,
    headSha: n.toString(16).padStart(40, '0'),
    baseSha: 'f'.repeat(40),
    state: 'open',
    draft: false,
    authorId: OWNER,
    files: [],
    additions: 0,
    deletions: 0,
    mergeable: true,
  });
  const NUMBERS = [9, 3, 12, 5, 1, 7, 10];
  const REPO = { owner: 'o', name: 'r' } as never;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** A forge whose reviews and checks are told apart by pull request; counts the pull requests read at once. */
  const forgeOf = (reviewsOf: (n: number) => Promise<Review[]>) => {
    const seen = { reading: 0, most: 0, asked: [] as number[] };
    const forge = {
      defaultBranch: async () => ({ name: 'main', sha: 'e'.repeat(40) }),
      reviews: async (_: unknown, n: number) => {
        seen.asked.push(n);
        seen.reading += 1;
        seen.most = Math.max(seen.most, seen.reading);
        try {
          return await reviewsOf(n);
        } finally {
          seen.reading -= 1;
        }
      },
      // Only pull request 5's head has red CI.
      checks: async (_: unknown, sha: string) => {
        await sleep(1);
        return [{ name: 'ci', status: sha === pr(5).headSha ? 'failure' : 'success' }];
      },
      closedPRs: async () => [],
      listOpenPRs: async () => NUMBERS.map(pr),
      listBranches: async () => [],
    };
    return { forge, seen };
  };

  it("reads the owner's pull requests 4 at a time, each row with its own reviews and checks, in number order", async () => {
    // Pull request 3 has changes asked for and 10 is approved on its head; the others wait for a review.
    // The earlier pull requests answer last, so a row given another one's answer would show it.
    const { forge, seen } = forgeOf(async (n) => {
      await sleep(20 - n);
      const word = n === 3 ? 'changes_requested' : n === 10 ? 'approved' : null;
      return word ? [{ id: n, authorId: REVIEWER, state: word, commitSha: pr(n).headSha, body: '' }] : [];
    });
    const out = await readSessionRows(forge as never, 'app', REPO, OWNER);
    expect(out.prs.map((p) => [p.prNumber, p.states])).toEqual([
      [1, ['in_review']],
      [3, ['changes_requested']],
      [5, ['in_review', 'checks_red']],
      [7, ['in_review']],
      [9, ['in_review']],
      [10, ['approved']],
      [12, ['in_review']],
    ]);
    expect(seen.most).toBe(4);
  });

  it('takes no other pull request once a read has failed', async () => {
    const { forge, seen } = forgeOf(async (n) => {
      if (n === 1) {
        await sleep(1);
        throw new Error('forge down');
      }
      await sleep(10);
      return [];
    });
    await expect(readSessionRows(forge as never, 'app', REPO, OWNER)).rejects.toThrow('forge down');
    await sleep(50);
    expect(seen.asked.sort((a, b) => a - b)).toEqual([1, 3, 5, 7]);
  });
});
