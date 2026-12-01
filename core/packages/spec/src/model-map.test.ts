import { describe, expect, it } from 'vitest';
import { spec } from './loader.js';
import { checkModelMap, loadModelMap } from './model-map.js';

const bytes = (text: string) => Buffer.from(text, 'utf8');

describe('model-map loader', () => {
  it('loads .factory/models.yaml', () => {
    const r = loadModelMap(bytes('provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: model-a }\n'));
    expect(r).toEqual({
      ok: true,
      models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-a' } },
    });
  });

  it('refuses a missing file, a bad shape and what no route takes', () => {
    const rule = (text: string | null) => {
      const r = loadModelMap(text === null ? null : bytes(text));
      return r.ok ? [] : r.problems.map((p) => `${p.line ?? 0} ${p.rule}`);
    };
    expect(rule(null)).toEqual(['0 required-in-v0.1']);
    expect(rule('provider: anthropic\nplan: seat\ntiers: {}\n')).toEqual(['3 schema.size']);
    expect(rule('provider: anthropic\nplan: seat\ntiers: { coding-mid: a }\n')).toEqual(['3 schema.name']);
    expect(rule('provider: other\nplan: seat\ntiers: { tier/a: m }\n')).toEqual(['1 unsupported-in-v0.1']);
    expect(rule('provider: openrouter\nplan: seat\ntiers: { tier/a: m }\n')).toEqual(['2 unsupported-in-v0.1']);
    expect(rule('provider: anthropic\nplan: api-key\ntiers: { tier/a: m }\n')).toEqual(['2 unsupported-in-v0.1']);
    // v0.7: plan api is a key route; it needs prices and a monthly cap, and a concrete model per tier.
    expect(rule('provider: anthropic\nplan: api\ntiers: { tier/a: m }\n')).toEqual([
      '1 required-in-v0.1',
      '1 required-in-v0.1',
      '3 model-map.model-id',
    ]);
  });
});

describe('tier IDs are write-once', () => {
  const previous = { 'tier/coding-mid': 'model-a', 'tier/small': 'model-s' };

  it('accepts the same map and new tiers', () => {
    expect(checkModelMap(previous, { ...previous, 'tier/high': 'model-h' })).toEqual([]);
    expect(checkModelMap({}, previous)).toEqual([]);
  });

  it('refuses a changed model ID', () => {
    const problems = spec.checkModelMap(previous, { ...previous, 'tier/coding-mid': 'model-b' });
    expect(problems.map((p) => p.rule)).toEqual(['model-map.tier-changed']);
    expect(problems[0]?.file).toBe('.factory/models.yaml');
  });

  it('refuses a dropped tier, so it cannot return with another ID', () => {
    expect(checkModelMap(previous, { 'tier/coding-mid': 'model-a' }).map((p) => p.rule)).toEqual([
      'model-map.tier-removed',
    ]);
  });
});
