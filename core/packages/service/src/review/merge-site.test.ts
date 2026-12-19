// inv-43 (plan-v0.5 §7): report-only never merges. Two tiers only, `AUTO_MERGE_MODE` the default
// (`report-only`), and the forge's merge called from exactly one place in the service source:
// `forgeMerge` in review/merge.ts, reached by `tryMerge`, behind the owner's approval of the head or
// (decision 68) the auto-merge switch, which only the Policy's `mergeTiers.autoMerge.mode` turns on,
// read in one place (`gates/auto-merge.ts`); and by `mergeContextPr`, the curator's own context pull
// request under `policy.spec.context.autoMerge` (decided in `context/merge.ts`).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTO_MERGE_MODE, AUTO_MERGE_MODES, type AutoMergeMode, TIERS, type Tier } from '@asf/api';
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
    // Decision 68: two modes; the default is off. Autonomy AU-5 adds `agent-reviewed` (stricter
    // than `low-risk`, so it sits between them in least-permissive-first order).
    expectTypeOf<AutoMergeMode>().toEqualTypeOf<'report-only' | 'agent-reviewed' | 'low-risk'>();
    expect([...AUTO_MERGE_MODES]).toEqual(['report-only', 'agent-reviewed', 'low-risk']);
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
    // Decision 68: the auto path reaches it through `tryMerge` only.
    const auto = readFileSync(join(SRC, 'review/auto-merge.ts'), 'utf8');
    expect(auto).toMatch(/tryMerge\(/);
    // Context auto-merge: the curator's own pull request reaches it through `mergeContextPr` only,
    // called from `context/merge.ts` alone (after its guards).
    const callers = sources(SRC)
      .filter((f) => /mergeContextPr\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
      .sort();
    expect(callers).toEqual(['context/merge.ts', 'review/merge.ts']);
  });

  it('nothing in the service source sets a mode; the Policy switch is read in gates/auto-merge.ts only', () => {
    const hits: string[] = [];
    const reads: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (/AUTO_MERGE_MODE\s*=|autoMergeMode\s*[:=]|['"]auto-merge['"]/.test(text)) hits.push(relative(SRC, file));
      // Code only: comments may name the field.
      const code = text
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      if (/autoMerge\??\.mode\b|\.mode\s*===\s*AUTO_MERGE_ON/.test(code)) reads.push(relative(SRC, file));
    }
    expect(hits).toEqual([]);
    expect(reads).toEqual(['gates/auto-merge.ts']);
  });
});
