// inv-43 (plan-v0.5 §7): report-only never merges. Two tiers only, `AUTO_MERGE_MODE` a constant,
// and the forge's merge called from exactly one place in the service source: `tryMerge`, behind
// the owner's approval of the head.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTO_MERGE_MODE, type AutoMergeMode, TIERS, type Tier } from '@asf/api';
import { describe, expect, expectTypeOf, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules' && name !== 'testing') out.push(...sources(path));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) {
      out.push(path);
    }
  }
  return out;
}

describe('inv-43: report-only never merges', () => {
  it('TIERS holds two values and no auto-merge', () => {
    expect([...TIERS]).toEqual(['approve-merge', 'full-review']);
    expectTypeOf<Tier>().toEqualTypeOf<'approve-merge' | 'full-review'>();
    expectTypeOf<AutoMergeMode>().toEqualTypeOf<'report-only'>();
    expect(AUTO_MERGE_MODE).toBe('report-only');
  });

  it('the forge merge is called once in the service source, in review/merge.ts', () => {
    // Any spelling that reaches the method: `forge.merge(`, `forge?.merge(`, `forge['merge']`, a
    // destructured `{ merge }` of a forge.
    const call =
      /forge\s*\??\.\s*merge\s*\(|forge\s*\[\s*['"`]merge['"`]\s*\]|\{[^}]*\bmerge\b[^}]*\}\s*=\s*[\w.]*forge\b/g;
    const hits: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(call)) hits.push(`${relative(SRC, file)}: ${m[0]}`);
    }
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/^review\/merge\.ts: forge\.merge\($/);
  });

  it('nothing in the service source reads or sets an auto-merge mode other than the constant', () => {
    const hits: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (/AUTO_MERGE_MODE\s*=|autoMergeMode\s*[:=]|['"]auto-merge['"]/.test(text)) hits.push(relative(SRC, file));
    }
    expect(hits).toEqual([]);
  });
});
