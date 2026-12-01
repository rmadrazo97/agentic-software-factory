// Plan-v0.8 3.4: "pure functions over run rows, forge facts and ItemFacts. No store, no model, no
// network." Shipped code imports `@asf/api`, `@asf/value` (owner call option a: the judgement, which
// itself imports nothing) and its own files only: no node built-in (no fs, net, http,
// child_process), no other workspace package, no npm package; and no clock or randomness.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const srcDir = new URL('.', import.meta.url);
const shipped = readdirSync(srcDir).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));

describe('the heartbeat is pure', () => {
  it('finds the shipped files', () => {
    expect(shipped).toEqual(
      expect.arrayContaining(['week.ts', 'series.ts', 'judge.ts', 'render.ts', 'review-minutes.ts', 'no-owner.ts']),
    );
  });

  it.each(shipped)('%s imports only @asf/api, @asf/value and sibling files', (file) => {
    const text = readFileSync(new URL(file, srcDir), 'utf8');
    const specs = [...text.matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*?from\s+'([^']+)'/g)].map((m) => m[1]);
    const dynamic = [...text.matchAll(/\bimport\s*\(/g)];
    expect(dynamic).toHaveLength(0);
    for (const s of specs) {
      expect(s === '@asf/api' || s === '@asf/value' || /^\.\/[a-z-]+\.js$/.test(s as string)).toBe(true);
    }
  });

  it.each(shipped)('%s reads no clock, randomness or environment', (file) => {
    const text = readFileSync(new URL(file, srcDir), 'utf8');
    expect(text).not.toMatch(/Date\.now\(|new Date\(\)|Math\.random|process\.|globalThis\.|fetch\(/);
  });
});
