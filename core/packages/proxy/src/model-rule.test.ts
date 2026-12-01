import { EGRESS_PLAN_RULES, type ModelRule } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { decideModel, keptValues, mcpRuleProblems, modelRuleProblems, pathOf, stripped } from './model-rule.js';

// Built by concatenation so no fixture looks like a secret (inv-63's convention).
const KEY = ['canary', 'model', 'key', '7f3a'].join('-');

const RULE: ModelRule = {
  host: 'model.example.com',
  methods: ['POST'],
  paths: ['/v1/messages'],
  unmeteredPaths: [],
  header: 'x-api-key',
  valuePrefix: '',
  secretRef: 'model-key',
  strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
  stripValues: [{ header: 'anthropic-beta', prefixes: ['server-side-fallback-', 'fast-mode-'] }],
  keepValues: [],
  models: ['model-1'],
  mode: 'count',
  maxOpenCalls: 4,
};

const req = (o: Partial<Parameters<typeof decideModel>[1]> = {}) => ({
  method: 'POST',
  host: 'model.example.com',
  target: '/v1/messages',
  headers: {},
  ...o,
});

describe('modelRuleProblems', () => {
  it('accepts the route-shaped rule, and the Bearer form', () => {
    expect(modelRuleProblems(RULE)).toEqual([]);
    expect(modelRuleProblems({ ...RULE, header: 'authorization', valuePrefix: 'Bearer ' })).toEqual([]);
    expect(modelRuleProblems({ ...RULE, strip: [...RULE.strip, 'x-openrouter-*'] })).toEqual([]);
    expect(modelRuleProblems({ ...RULE, unmeteredPaths: ['/v1/messages/count_tokens'] })).toEqual([]);
  });

  const bad: [string, Partial<ModelRule> | Record<string, unknown>][] = [
    ['a wildcard host', { host: '*.example.com' }],
    ['an IP host', { host: '10.0.0.1' }],
    ['an upper-case host', { host: 'Model.example.com' }],
    ['a GET method', { methods: ['GET'] }],
    ['two methods', { methods: ['POST', 'GET'] }],
    ['no path', { paths: [] }],
    ['a prefix-looking path', { paths: ['/v1/'] }],
    ['a dot segment', { paths: ['/v1/../messages'] }],
    ['a double slash', { paths: ['/v1//messages'] }],
    ['a query in the path', { paths: ['/v1/messages?x=1'] }],
    ['an escape', { paths: ['/v1/%2e%2e/messages'] }],
    ['a path twice', { unmeteredPaths: ['/v1/messages'] }],
    ['x-api-key with Bearer', { valuePrefix: 'Bearer ' }],
    ['authorization without Bearer', { header: 'authorization', valuePrefix: '' }],
    ['another header', { header: 'x-token' }],
    ['a secretRef with a slash', { secretRef: '../key' }],
    ['strip keeps authorization', { strip: ['x-api-key', 'proxy-authorization', 'cookie'] }],
    ['strip keeps cookie', { strip: ['x-api-key', 'authorization', 'proxy-authorization'] }],
    ['an upper-case strip entry', { strip: [...RULE.strip, 'X-Title'] }],
    ['a bare * strip entry', { strip: [...RULE.strip, '*'] }],
    ['stripValues on the key header', { stripValues: [{ header: 'x-api-key', prefixes: ['a'] }] }],
    ['stripValues with no prefix', { stripValues: [{ header: 'anthropic-beta', prefixes: [] }] }],
    ['no model', { models: [] }],
    ['a routing model', { models: ['~anthropic/claude'] }],
    ['an unknown mode', { mode: 'replay' }],
    ['more open calls', { maxOpenCalls: 8 }],
  ];
  it.each(bad)('refuses %s, naming no value', (_why, over) => {
    const out = modelRuleProblems({ ...RULE, ...over } as ModelRule);
    expect(out.length).toBeGreaterThan(0);
    for (const r of out) {
      expect([EGRESS_PLAN_RULES.badModelRule, EGRESS_PLAN_RULES.badHost]).toContain(r.rule);
      expect(r.message).not.toContain('example.com');
    }
  });
});

describe('decideModel: the key goes on the bound host, POST and the exact path only (inv-59, inv-62)', () => {
  it('admits POST on the bound path, any query, and writes the key over any the sandbox sent', () => {
    for (const target of ['/v1/messages', '/v1/messages?beta=true']) {
      const d = decideModel(
        RULE,
        req({ target, headers: { 'x-api-key': 'sandbox-own', authorization: 'Bearer own', cookie: 'a=b' } }),
        KEY,
      );
      expect(d).toEqual({ ok: true, metered: true, headers: { 'x-api-key': KEY } });
    }
    expect(decideModel(RULE, req({ host: 'model.example.com:443' }), KEY).ok).toBe(true);
    expect(decideModel(RULE, req({ host: 'MODEL.example.com' }), KEY).ok).toBe(true);
  });

  it.each([
    ['/v1/messages/batches'],
    ['/v1/messages/'],
    ['/v1//messages'],
    ['/V1/messages'],
    ['/v1/messages/../messages/batches'],
    ['/v1/%6dessages'],
    ['/v1/messages/count_tokens'],
    ['/v1/complete'],
    ['v1/messages'],
    ['http://model.example.com/v1/messages'],
  ])('refuses the path %s', (target) => {
    expect(decideModel(RULE, req({ target }), KEY)).toEqual({ ok: false, why: 'path' });
  });

  it('refuses another method or host', () => {
    for (const method of ['GET', 'PUT', 'post', 'CONNECT'])
      expect(decideModel(RULE, req({ method }), KEY).ok).toBe(false);
    for (const host of ['other.example.com', 'model.example.com:8443', 'model.example.com.evil.test'])
      expect(decideModel(RULE, req({ host }), KEY)).toEqual({ ok: false, why: 'host' });
  });

  it('an unmetered path carries the key and is not admitted', () => {
    const r = { ...RULE, unmeteredPaths: ['/v1/messages/count_tokens'] };
    expect(decideModel(r, req({ target: '/v1/messages/count_tokens' }), KEY)).toMatchObject({
      ok: true,
      metered: false,
    });
  });

  it('strips prefix entries, credential headers whatever the list says, and stripped values', () => {
    const r: ModelRule = {
      ...RULE,
      header: 'authorization',
      valuePrefix: 'Bearer ',
      strip: [...RULE.strip, 'x-openrouter-*'],
    };
    const d = decideModel(
      r,
      req({
        headers: {
          'x-openrouter-cache': '1',
          'X-OpenRouter-Anything': 'y',
          'anthropic-beta': 'prompt-caching-2024-07-31, Server-Side-Fallback-2026, fast-mode-x',
          'content-type': 'application/json',
          'x-asf-step-id': 'another-step',
        },
      }),
      KEY,
    );
    expect(d).toEqual({
      ok: true,
      metered: true,
      headers: {
        'anthropic-beta': 'prompt-caching-2024-07-31',
        'content-type': 'application/json',
        'x-asf-step-id': 'another-step',
        authorization: `Bearer ${KEY}`,
      },
    });
    const onlyStripped = decideModel(RULE, req({ headers: { 'anthropic-beta': 'fast-mode-1' } }), KEY);
    expect(onlyStripped).toEqual({ ok: true, metered: true, headers: { 'x-api-key': KEY } });
  });

  it('helpers', () => {
    expect(pathOf('/a?b#c')).toBe('/a');
    expect(pathOf('/a#c')).toBe('/a');
    expect(stripped(['x-a*'], 'x-ab')).toBe(true);
    expect(stripped(['x-a'], 'x-ab')).toBe(false);
    expect(keptValues(['a, b', 'c'], ['B'])).toBe('a,c');
    expect(keptValues('b', ['b'])).toBeNull();
  });
});

describe('mcpRuleProblems (inv-69)', () => {
  it('a port and one plain path, else bad-mcp-rule', () => {
    expect(mcpRuleProblems({ port: 7462, path: '/mcp' })).toEqual([]);
    for (const bad of [
      { port: 0, path: '/mcp' },
      { port: 70000, path: '/mcp' },
      { port: 7462, path: '/' },
      { port: 7462, path: '/mcp/../x' },
      { port: 7462, path: 'mcp' },
    ])
      expect(mcpRuleProblems(bad).map((r) => r.rule)).toEqual([EGRESS_PLAN_RULES.badMcpRule]);
  });
});

describe('v0.7 review fixes: decideModel', () => {
  it('S1: keepValues forwards only the listed values of a list header (default deny), after stripValues', () => {
    const r: ModelRule = {
      ...RULE,
      keepValues: [{ header: 'anthropic-beta', prefixes: ['claude-code-', 'Interleaved-'] }],
    };
    const d = decideModel(
      r,
      req({ headers: { 'anthropic-beta': ['claude-code-1, mcp-client-2', 'interleaved-thinking-3,fast-mode-x'] } }),
      KEY,
    );
    expect(d.ok && d.headers['anthropic-beta']).toBe('claude-code-1,interleaved-thinking-3');
    const none = decideModel(r, req({ headers: { 'anthropic-beta': 'web-fetch-1' } }), KEY);
    expect(none.ok && 'anthropic-beta' in none.headers).toBe(false);
  });

  it('S1: a keepValues entry must name a plain non-reserved header with plain prefixes', () => {
    expect(modelRuleProblems({ ...RULE, keepValues: [{ header: 'x-api-key', prefixes: ['a'] }] })).not.toEqual([]);
    expect(modelRuleProblems({ ...RULE, keepValues: [{ header: 'anthropic-beta', prefixes: [] }] })).not.toEqual([]);
    expect(modelRuleProblems({ ...RULE, keepValues: 'x' as unknown as ModelRule['keepValues'] })).not.toEqual([]);
  });

  it('S8: a target with a fragment is refused (never cut at the #)', () => {
    expect(decideModel(RULE, req({ target: '/v1/messages#/batches' }), KEY)).toEqual({ ok: false, why: 'fragment' });
  });
});
