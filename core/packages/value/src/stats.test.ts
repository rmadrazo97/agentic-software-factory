import { describe, expect, it } from 'vitest';
import { DEFAULT_SEED, mulberry32, rngFor, streamSeed } from './rng.js';
import { blockLength, circularBlockIndices, mean, median, olsLine, quantileSorted, sampleSd } from './stats.js';

describe('rng', () => {
  it('matches the reference mulberry32 (bryc) for seed 1', () => {
    const r = mulberry32(1);
    expect([r(), r(), r()]).toEqual([0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
  });

  it('is reproducible and stays in [0, 1)', () => {
    const a = rngFor(DEFAULT_SEED, 'x');
    const b = rngFor(DEFAULT_SEED, 'x');
    for (let i = 0; i < 10_000; i += 1) {
      const v = a();
      expect(v).toBe(b());
      expect(v >= 0 && v < 1).toBe(true);
    }
  });

  it('gives each label and seed its own stream', () => {
    expect(streamSeed(1, 'a')).not.toBe(streamSeed(1, 'b'));
    expect(streamSeed(1, 'a')).not.toBe(streamSeed(2, 'a'));
    expect(rngFor(1, 'a')()).not.toBe(rngFor(1, 'b')());
  });
});

describe('statistics primitives, against NumPy', () => {
  it('quantile is type 7 (numpy.percentile default)', () => {
    expect(quantileSorted([1, 2, 3, 4], 0.25)).toBe(1.75);
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(quantileSorted(ten, 0.025)).toBeCloseTo(1.225, 12);
    expect(quantileSorted(ten, 0.975)).toBeCloseTo(9.775, 12);
    expect(quantileSorted([5], 0.3)).toBe(5);
    expect(() => quantileSorted([], 0.5)).toThrow(RangeError);
    expect(() => quantileSorted([1], 1.5)).toThrow(RangeError);
  });

  it('least squares line (numpy.polyfit degree 1)', () => {
    const l = olsLine([1, 2, 3, 4, 5], [2, 4, 5, 4, 5]);
    expect(l.slope).toBeCloseTo(0.6, 12);
    expect(l.intercept).toBeCloseTo(2.2, 12);
    const exact = olsLine([-3, -2, -1], [-7, -4, -1]);
    expect(exact).toEqual({ intercept: 2, slope: 3 });
    expect(() => olsLine([1, 1], [1, 2])).toThrow(RangeError);
    expect(() => olsLine([1], [1])).toThrow(RangeError);
  });

  it('mean, median and sample standard deviation', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(sampleSd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138089935299395, 12);
  });
});

describe('circular block bootstrap', () => {
  it('block length is n^(1/3), rounded, at least 1', () => {
    expect(blockLength(1)).toBe(1);
    expect(blockLength(27)).toBe(3);
    expect(blockLength(32)).toBe(3);
    expect(blockLength(64)).toBe(4);
  });

  it('draws whole blocks of consecutive positions, wrapping at the end', () => {
    const idx = circularBlockIndices(10, 30, 3, rngFor(7, 'blocks'));
    expect(idx).toHaveLength(30);
    for (let b = 0; b < 30; b += 3) {
      expect(idx[b + 1]).toBe(((idx[b] ?? 0) + 1) % 10);
      expect(idx[b + 2]).toBe(((idx[b] ?? 0) + 2) % 10);
    }
    expect(idx.every((i) => i >= 0 && i < 10)).toBe(true);
  });

  it('truncates the last block to the asked length and is reproducible', () => {
    expect(circularBlockIndices(5, 7, 3, rngFor(1, 'a'))).toHaveLength(7);
    expect(circularBlockIndices(5, 7, 3, rngFor(1, 'a'))).toEqual(circularBlockIndices(5, 7, 3, rngFor(1, 'a')));
  });
});
