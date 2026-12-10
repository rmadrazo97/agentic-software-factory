// Issue #64 review: the merged-head cache behind the session-branch rows.
import { describe, expect, it } from 'vitest';
import { MergedHeads, NOT_MERGED_TTL_MS } from './session-rows.js';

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
