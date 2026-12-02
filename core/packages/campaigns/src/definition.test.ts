import { describe, expect, it } from 'vitest';
import { parseCampaignDefinition } from './definition.js';
import { deadCodeFixture } from './testing/fixtures.js';

const rewrite = {
  id: 'unused-imports',
  app: 'orders',
  kind: 'cleanup',
  finding: 'openrewrite:org.openrewrite.java.RemoveUnusedImports',
  source: {
    kind: 'openrewrite',
    recipes: [
      {
        module: 'org.openrewrite:rewrite-java',
        version: '8.120.0',
        recipe: 'org.openrewrite.java.RemoveUnusedImports',
      },
    ],
  },
};

describe('campaign definition schema', () => {
  it('parses the fixture and fills defaults', () => {
    const r = parseCampaignDefinition(deadCodeFixture().campaign);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.finding).toBe('knip:unused-export');
    expect(r.value.limits.maxItems).toBe(10);
    const bare = parseCampaignDefinition(rewrite);
    expect(bare.ok && bare.value.limits).toEqual({});
    expect(bare.ok && bare.value.skip).toEqual([]);
  });

  it.each([
    ['an unknown key', { ...rewrite, autoMerge: true }],
    [
      'an unpinned recipe version',
      {
        ...rewrite,
        source: { kind: 'openrewrite', recipes: [{ ...rewrite.source.recipes[0], version: 'latest.release' }] },
      },
    ],
    ['no recipe', { ...rewrite, source: { kind: 'openrewrite', recipes: [] } }],
    ['an unknown source kind', { ...rewrite, source: { kind: 'shell', command: 'rm -rf /' } }],
    ['a finding without a tool', { ...rewrite, finding: 'unused-export' }],
    ['a bad id', { ...rewrite, id: 'Bad_ID' }],
    ['an absolute skip glob', { ...rewrite, skip: ['/etc/..'] }],
    ['a parent-relative skip glob', { ...rewrite, skip: ['../other'] }],
    ['a zero size cap', { ...rewrite, limits: { maxLinesPerItem: 0 } }],
    ['a third kind', { ...rewrite, kind: 'rewrite-everything' }],
  ])('refuses %s', (_name, input) => {
    const r = parseCampaignDefinition(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.length).toBeGreaterThan(0);
  });

  it('refuses non-objects', () => {
    expect(parseCampaignDefinition(null).ok).toBe(false);
    expect(parseCampaignDefinition('campaign').ok).toBe(false);
  });
});
