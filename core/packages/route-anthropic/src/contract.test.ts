// The existing seam's contract suite (v0.1 `modelRouteContract`) and the proposed key-route suite.
import { modelRouteContract } from '@asf/seams/contract';
import { describe, expect, it } from 'vitest';
import { anthropicRoute, RouteConfigError } from './anthropic.js';
import { KEY_PLACEHOLDER } from './key-form.js';
import { apiKey, badKeys, OPUS, RUN_ID } from './testing/fixtures.js';
import { keyRouteContract } from './testing/key-route-contract.js';

const make = (mode: 'count' | 'usage') => anthropicRoute({ secretRef: 'model-key', mode, defaultModel: OPUS });

modelRouteContract('anthropicRoute (count mode)', async () => make('count'));
modelRouteContract('anthropicRoute (usage mode)', async () => make('usage'));

for (const mode of ['count', 'usage'] as const) {
  keyRouteContract(`anthropicRoute (${mode} mode)`, async () => ({
    route: make(mode),
    goodKey: apiKey(),
    badKeys: badKeys(),
    forbiddenModels: ['claude-opus-latest', 'claude-*', 'gpt-5', 'anthropic/claude-opus-5-5', '', 'Claude-Opus-5-5'],
    model: OPUS,
  }));
}

describe('anthropicRoute', () => {
  it('prepare gives the harness the base URL and the placeholder, and the proxy the rule', async () => {
    const p = await make('usage').prepare({ runId: RUN_ID });
    expect(p.env).toEqual({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com', ANTHROPIC_API_KEY: KEY_PLACEHOLDER });
    expect(p.model).toEqual({
      host: 'api.anthropic.com',
      methods: ['POST'],
      paths: ['/v1/messages'],
      unmeteredPaths: [],
      header: 'x-api-key',
      valuePrefix: '',
      secretRef: 'model-key',
      strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
      models: [OPUS],
      mode: 'usage',
      maxOpenCalls: 4,
    });
  });

  it('the rule is fixed at prepare: a later call with another model gives a new rule, not a changed one', async () => {
    const r = make('usage');
    const a = await r.prepare({ runId: RUN_ID, modelId: OPUS });
    const b = await r.prepare({ runId: RUN_ID, modelId: 'claude-sonnet-5-5' });
    expect(a.model.models).toEqual([OPUS]);
    expect(b.model.models).toEqual(['claude-sonnet-5-5']);
    expect(a.model).not.toBe(b.model);
  });

  it.each([
    [{ secretRef: 'Model Key' }],
    [{ secretRef: '' }],
    [{ defaultModel: 'claude-opus-latest' }],
    [{ mode: 'free' }],
    [{ baseUrl: 'https://api.anthropic.com/v1' }],
    [{ baseUrl: 'https://user:pw@api.anthropic.com' }],
    [{ baseUrl: 'not a url' }],
  ])('refuses a bad configuration %j', (over) => {
    expect(() =>
      anthropicRoute({ secretRef: 'model-key', mode: 'usage', defaultModel: OPUS, ...(over as object) }),
    ).toThrow(RouteConfigError);
  });

  it('count mode answers carry no model, so they are never drift', () => {
    const rec = {
      runId: null,
      stepId: 's',
      seq: 1,
      model: null,
      provider: null,
      status: 200,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    };
    expect(make('count').checkAnswer(OPUS, rec)).toBe(true);
  });
});
