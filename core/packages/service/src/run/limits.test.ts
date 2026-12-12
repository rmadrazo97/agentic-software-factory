// GH-104 spec 2: verify's turn budget grows with the diff, from 30 up to a fixed 60, bounded by the
// Policy ceiling but never below 30.
import type { EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { verifyTurnsFor } from './limits.js';

const KIB = 1024;
const config = (maxTurns = 80) => ({ policy: { ceilings: { maxTurns } } }) as unknown as EffectiveConfig;

describe('verifyTurnsFor', () => {
  it.each([
    [0, 30],
    [1 * KIB, 30],
    [32 * KIB, 30],
    [32 * KIB + 1, 35],
    [48 * KIB, 35],
    [48 * KIB + 1, 40],
    [64 * KIB, 40],
    [128 * KIB, 60],
    [200 * KIB, 60],
    [10_000 * KIB, 60],
  ])('a diff of %s bytes gets %s turns', (bytes, turns) => {
    expect(verifyTurnsFor(bytes, config())).toBe(turns);
  });

  it('a large diff gets more turns than a small one, never above the fixed cap', () => {
    expect(verifyTurnsFor(64 * KIB, config())).toBeGreaterThan(verifyTurnsFor(1 * KIB, config()));
    for (let kib = 0; kib <= 400; kib += 7) {
      const t = verifyTurnsFor(kib * KIB, config());
      expect(Number.isInteger(t)).toBe(true);
      expect(t).toBeGreaterThanOrEqual(30);
      expect(t).toBeLessThanOrEqual(60);
    }
  });

  it('the Policy ceiling caps the budget, but never below 30', () => {
    expect(verifyTurnsFor(200 * KIB, config(40))).toBe(40);
    expect(verifyTurnsFor(200 * KIB, config(10))).toBe(30);
    expect(verifyTurnsFor(1 * KIB, config(10))).toBe(30);
  });
});
