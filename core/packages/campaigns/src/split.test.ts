import { describe, expect, it } from 'vitest';
import { parseCodeowners } from './codeowners.js';
import { type CampaignDefinition, parseCampaignDefinition } from './definition.js';
import { type SplitInput, splitCampaign, type Target } from './split.js';
import type { SizeCap } from './switch.js';
import { deadCodeFixture } from './testing/fixtures.js';

function definition(): CampaignDefinition {
  const r = parseCampaignDefinition(deadCodeFixture().campaign);
  if (!r.ok) throw new Error(r.problems.join('; '));
  return r.value;
}

const cap: SizeCap = { maxLines: 40, maxFiles: null, approveMergeMaxLines: 40 };

function fixtureInput(): SplitInput {
  const f = deadCodeFixture();
  return {
    definition: definition(),
    targets: f.targets,
    cap,
    codeowners: parseCodeowners(f.codeowners),
    ignores: f.ignores,
    deny: [],
  };
}

const t = (id: string, path: string, lines: number, extra: Partial<Target> = {}): Target => ({
  id,
  finding: 'knip:unused-export',
  path,
  lines,
  deletes: false,
  ...extra,
});

describe('splitCampaign on the dead-code fixture', () => {
  const plan = splitCampaign(fixtureInput());

  it('makes three items, one CODEOWNERS area each, under the cap', () => {
    expect(plan.items.map((i) => [i.id, i.area.key, i.paths, i.lines])).toEqual([
      [
        'dead-exports-2026-12-001',
        '@acme/api @acme/backend',
        ['apps/api/src/handlers/v1-helpers.ts', 'apps/api/src/handlers/v1.ts'],
        27,
      ],
      ['dead-exports-2026-12-002', '@acme/platform', ['packages/shared/src/internal/unused.ts'], 30],
      [
        'dead-exports-2026-12-003',
        '@acme/web',
        ['apps/web/src/legacy/banner.ts', 'apps/web/src/legacy/old-modal.ts'],
        32,
      ],
    ]);
    for (const i of plan.items) {
      expect(i.expectedTier).toBe('approve-merge');
      expect(i.lines).toBeLessThanOrEqual(cap.maxLines);
    }
    expect(plan.deferred).toEqual([]);
  });

  it('excludes every target a sweep must not touch, with a reason', () => {
    expect(Object.fromEntries(plan.excluded.map((e) => [e.targetId, e.reason]))).toEqual({
      'shared-entry': 'skip-listed',
      'code-health-config': 'code-health-config',
      'web-used-by-text': 'text-match-veto',
      'api-unchecked': 'text-match-unchecked',
      'web-ignored': 'ignored',
      'agents-md': 'never-auto-merge',
      clone: 'other-finding',
      'web-banner': 'duplicate-target',
      '#13': 'invalid-target',
    });
    const veto = plan.excluded.find((e) => e.targetId === 'web-used-by-text');
    expect(veto?.detail).toBe('scripts/build.sh');
  });

  it('is deterministic whatever the input order', () => {
    const input = fixtureInput();
    const reversed = splitCampaign({ ...input, targets: [...input.targets].reverse() });
    expect(reversed.items.map((i) => [i.id, i.paths, i.targetIds])).toEqual(
      plan.items.map((i) => [i.id, i.paths, i.targetIds]),
    );
  });
});

describe('invariants', () => {
  const base = { ...fixtureInput(), codeowners: parseCodeowners('* @o\n/a/ @a\n/b/ @b\n') };

  it('CMP-1: no item may auto-merge', () => {
    const plan = splitCampaign({ ...base, targets: [t('1', 'a/x.ts', 3), t('2', 'b/y.ts', 300)] });
    expect(plan.items.length).toBe(2);
    for (const i of plan.items) expect(i.autoMerge).toBe(false);
  });

  it.each([
    '.github/code-health/eslint.config.js',
    '.github/code-health/ignore.json',
    '.github/code-health/baselines/archunit_store/stored.rules',
  ])('CMP-2: never touches %s', (path) => {
    const plan = splitCampaign({ ...base, targets: [t('1', path, 1)] });
    expect(plan.items).toEqual([]);
    expect(plan.excluded).toEqual([{ targetId: '1', path, reason: 'code-health-config' }]);
  });

  it.each([
    ['.github/workflows/ci.yml', 'always-human'],
    ['.factory/factory.yaml', 'always-human'],
    ['CODEOWNERS', 'always-human'],
    ['.claude/settings.json', 'forbidden'],
    ['secrets/prod.env', 'forbidden'],
    ['CLAUDE.md', 'never-auto-merge'],
    ['skills/x/SKILL.md', 'never-auto-merge'],
    ['../escape.ts', 'unsafe-path'],
    ['/etc/passwd', 'unsafe-path'],
    ['a/‮evil.ts', 'unsafe-path'],
  ])('excludes %s as %s', (path, reason) => {
    const plan = splitCampaign({ ...base, deny: ['secrets/**'], targets: [t('1', path, 1)] });
    expect(plan.items).toEqual([]);
    expect(plan.excluded[0]?.reason).toBe(reason);
  });

  it('CMP-3: each item stays in one CODEOWNERS area', () => {
    const plan = splitCampaign({
      ...base,
      targets: [t('1', 'a/1.ts', 1), t('2', 'b/1.ts', 1), t('3', 'a/2.ts', 1), t('4', 'c/1.ts', 1)],
    });
    expect(plan.items.map((i) => [i.area.key, i.paths])).toEqual([
      ['@a', ['a/1.ts', 'a/2.ts']],
      ['@b', ['b/1.ts']],
      ['@o', ['c/1.ts']],
    ]);
  });

  it('CMP-3: a file over the cap is its own item, expected full review; nothing is refused', () => {
    const plan = splitCampaign({
      ...base,
      targets: [t('1', 'a/1.ts', 10), t('2', 'a/2.ts', 41), t('3', 'a/3.ts', 10)],
    });
    expect(plan.items.map((i) => [i.paths, i.expectedTier, i.tierReason])).toEqual([
      [['a/1.ts'], 'approve-merge', 'within-limit'],
      [['a/2.ts'], 'full-review', 'over-max-lines'],
      [['a/3.ts'], 'approve-merge', 'within-limit'],
    ]);
    expect(plan.excluded).toEqual([]);
  });

  it('never splits one file across items, and sums its targets', () => {
    const plan = splitCampaign({
      ...base,
      targets: [t('1', 'a/1.ts', 15), t('2', 'a/1.ts', 15), t('3', 'a/2.ts', 15)],
    });
    expect(plan.items.map((i) => [i.paths, i.lines, i.targetIds])).toEqual([
      [['a/1.ts'], 30, ['1', '2']],
      [['a/2.ts'], 15, ['3']],
    ]);
  });

  it('honours maxFiles and defers items past maxItems to the next scan', () => {
    const def = { ...base.definition, limits: { maxItems: 2 } };
    const plan = splitCampaign({
      ...base,
      definition: def,
      cap: { ...cap, maxFiles: 2 },
      targets: ['1', '2', '3', '4', '5'].map((n) => t(n, `a/${n}.ts`, 1)),
    });
    expect(plan.items.map((i) => i.paths)).toEqual([
      ['a/1.ts', 'a/2.ts'],
      ['a/3.ts', 'a/4.ts'],
    ]);
    expect(plan.deferred).toEqual(['5']);
  });

  it('with no approve-merge tier, every item is expected full review', () => {
    const plan = splitCampaign({
      ...base,
      cap: { maxLines: 40, maxFiles: null, approveMergeMaxLines: null },
      targets: [t('1', 'a/1.ts', 1)],
    });
    expect(plan.items[0]).toMatchObject({ expectedTier: 'full-review', tierReason: 'no-approve-merge-tier' });
  });

  it('an ignore entry can be narrowed to one symbol', () => {
    const plan = splitCampaign({
      ...base,
      ignores: [{ path: 'a/1.ts', finding: '*', symbol: 'Keep', reason: 'used by reflection' }],
      targets: [t('1', 'a/1.ts', 1, { symbol: 'Keep' }), t('2', 'a/1.ts', 1, { symbol: 'Drop' })],
    });
    expect(plan.excluded.map((e) => [e.targetId, e.reason, e.detail])).toEqual([
      ['1', 'ignored', 'used by reflection'],
    ]);
    expect(plan.items[0]?.targetIds).toEqual(['2']);
  });
});
