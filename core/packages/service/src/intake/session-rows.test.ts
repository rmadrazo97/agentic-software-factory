// Issue #64 review: the merged-head cache behind the session-branch rows.
import type { Pr } from '@asf/seams';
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
  it("reads the owner's pull requests at most 4 at a time and keeps their number order", async () => {
    const OWNER = 7;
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
    const open = [9, 3, 12, 5, 1, 7, 10].map(pr);
    let inFlight = 0;
    let most = 0;
    const slow = async <T>(v: T): Promise<T> => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return v;
    };
    const forge = {
      defaultBranch: async () => ({ name: 'main', sha: 'e'.repeat(40) }),
      reviews: () => slow([]),
      checks: () => slow([]),
      closedPRs: async () => [],
      listOpenPRs: async () => open,
      listBranches: async () => [],
    };
    const out = await readSessionRows(forge as never, 'app', { owner: 'o', name: 'r' } as never, OWNER);
    expect(out.prs.map((p) => p.prNumber)).toEqual([1, 3, 5, 7, 9, 10, 12]);
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThanOrEqual(8); // 4 pull requests, each with its reviews and checks read together
  });
});
