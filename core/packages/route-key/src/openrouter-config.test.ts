import { describe, expect, it } from 'vitest';
import { createOpenRouterRoute, openRouterRoute, RouteRefused } from './openrouter.js';
import { loadOpenRouterConfig } from './openrouter-config.js';
import { GOOD_KEY, goodConfig, NOW } from './testing/openrouter-fixtures.js';

function rules(raw: unknown): string[] {
  const l = loadOpenRouterConfig(raw, NOW);
  return l.on ? [] : l.refusals.map((r) => r.rule);
}

describe('off unless configured', () => {
  it('is off with no config', () => {
    expect(rules(undefined)).toEqual(['route-off']);
    expect(rules(null)).toEqual(['route-off']);
    const r = openRouterRoute(undefined, NOW);
    expect(r.on).toBe(false);
  });

  it('is off when not enabled', () => {
    expect(rules({ ...goodConfig(), enabled: false })).toContain('route-off');
  });

  it.each([
    ['or1', 'open', 'spike-or1'],
    ['or1', 'failed', 'spike-or1'],
    ['t1', 'open', 'spike-t1'],
    ['t1', 'failed', 'spike-t1'],
  ] as const)('is off while spike %s is %s', (spike, state, rule) => {
    const c = goodConfig();
    expect(rules({ ...c, spikes: { ...c.spikes, [spike]: state } })).toContain(rule);
  });

  it('is on with every safe setting stated', () => {
    const r = openRouterRoute(goodConfig(), NOW);
    expect(r.on).toBe(true);
    if (r.on) expect(r.needsYou).toEqual([]);
  });

  it('cannot be built around the check', () => {
    expect(() => createOpenRouterRoute({ ...goodConfig(), spikes: { or1: 'open', t1: 'passed' } }, NOW)).toThrow(
      RouteRefused,
    );
    expect(createOpenRouterRoute(goodConfig(), NOW).name).toBe('openrouter');
  });
});

describe('BYOK, training and logging are explicit', () => {
  it.each([
    ['exclusive', 'byok-not-exclusive'],
    ['includeInKeyLimit', 'byok-key-limit'],
    ['includeInWorkspaceBudget', 'byok-budget'],
  ] as const)('refuses byok.%s off', (field, rule) => {
    const c = goodConfig();
    expect(rules({ ...c, byok: { ...c.byok, [field]: false } })).toEqual([rule]);
  });

  it.each([
    ['training', 'training'],
    ['promptLogging', 'logging'],
    ['responseCache', 'response-cache'],
  ] as const)('refuses account.%s on', (field, rule) => {
    const c = goodConfig();
    expect(rules({ ...c, account: { ...c.account, [field]: 'on' } })).toEqual([rule]);
  });

  it.each(['enabled', 'spikes', 'model', 'helperModels', 'upstream', 'secretRef', 'byok', 'account'])(
    'has no default for %s',
    (field) => {
      const c: Record<string, unknown> = { ...goodConfig() };
      delete c[field];
      expect(rules(c)).toContain('config-missing');
    },
  );

  it.each(['exclusive', 'includeInKeyLimit', 'includeInWorkspaceBudget'])('has no default for byok.%s', (field) => {
    const c = goodConfig();
    const byok: Record<string, unknown> = { ...c.byok };
    delete byok[field];
    expect(rules({ ...c, byok })).toEqual(['config-missing']);
  });

  it.each(['training', 'promptLogging', 'responseCache', 'zdr', 'checkedOn'])('has no default for account.%s', (f) => {
    const c = goodConfig();
    const account: Record<string, unknown> = { ...c.account };
    delete account[f];
    expect(rules({ ...c, account })).toEqual(['config-missing']);
  });

  it.each(['markupPct', 'feeUsd', 'fallbacks', 'allowFallbacks', 'preset'])('refuses an unknown field %s', (k) => {
    expect(rules({ ...goodConfig(), [k]: 1 })).toContain('config-unknown-key');
  });

  it('refuses a fallback list inside upstream', () => {
    const c = goodConfig();
    expect(rules({ ...c, upstream: { ...c.upstream, fallback: 'amazon-bedrock' } })).toContain('config-unknown-key');
  });

  it('refuses a key where the secret name goes, and never echoes it', () => {
    const l = loadOpenRouterConfig({ ...goodConfig(), secretRef: GOOD_KEY }, NOW);
    expect(l.on).toBe(false);
    if (!l.on) {
      expect(l.refusals.map((r) => r.rule)).toEqual(['secret-ref']);
      expect(JSON.stringify(l.refusals)).not.toContain(GOOD_KEY.slice(9, 25));
    }
  });

  it('refuses forbidden or repeated models', () => {
    expect(rules({ ...goodConfig(), model: 'openrouter/auto' })).toContain('slug-forbidden');
    expect(rules({ ...goodConfig(), helperModels: ['~anthropic/claude-haiku-latest'] })).toContain('slug-forbidden');
    expect(rules({ ...goodConfig(), helperModels: [goodConfig().model] })).toContain('config-shape');
  });

  it('dates the console check: bad or future dates refuse, old ones need a person', () => {
    const c = goodConfig();
    expect(rules({ ...c, account: { ...c.account, checkedOn: '2026-02-30' } })).toEqual(['checked-on']);
    expect(rules({ ...c, account: { ...c.account, checkedOn: '2026-12-02' } })).toEqual(['checked-on']);
    const stale = loadOpenRouterConfig({ ...c, account: { ...c.account, checkedOn: '2026-10-26' } }, NOW);
    expect(stale.on).toBe(true);
    if (stale.on) expect(stale.needsYou.map((r) => r.rule)).toEqual(['account-check-stale']);
    const fresh = loadOpenRouterConfig({ ...c, account: { ...c.account, checkedOn: '2026-10-28' } }, NOW);
    expect(fresh.on && fresh.needsYou).toEqual([]);
  });
});
