import type { UsageRecord } from '@asf/seams';
import { keyRouteContract, modelRouteContract } from '@asf/seams/contract';
import { describe, expect, it } from 'vitest';
import {
  createOpenRouterRoute,
  OPENROUTER_BASE_URL,
  OPENROUTER_HOST,
  OPENROUTER_MESSAGES_PATH,
  type OpenRouterRoute,
  RouteRefused,
} from './openrouter.js';
import { decide, METERED_BETA_PREFIXES } from './rules.js';
import {
  BAD_KEYS,
  FORBIDDEN_SLUGS,
  GOOD_KEY,
  goodConfig,
  HELPER,
  MODEL,
  NOW,
  OTHER_CONCRETE,
} from './testing/openrouter-fixtures.js';

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const route = (): OpenRouterRoute => createOpenRouterRoute(goodConfig(), NOW);

// The seam's suites (v0.7: `modelRouteContract` for key routes and `keyRouteContract`).
modelRouteContract('openrouter', async () => route(), { modelId: MODEL });
keyRouteContract('openrouter', async () => ({
  route: route(),
  goodKey: GOOD_KEY,
  badKeys: BAD_KEYS.map(([, v]) => v),
  forbiddenModels: [...FORBIDDEN_SLUGS, OTHER_CONCRETE],
  model: MODEL,
  upstream: 'Anthropic',
  requestPinned: true,
}));

/** The proxy's decision for one request under the route's rule (headers and the exact path). */
async function bound(over: { path?: string; method?: string; headers?: Record<string, string> } = {}) {
  const { model: rule } = await route().prepare({ runId: RUN, modelId: MODEL });
  return decide(
    rule,
    {
      method: over.method ?? 'POST',
      host: OPENROUTER_HOST,
      target: over.path ?? OPENROUTER_MESSAGES_PATH,
      headers: over.headers ?? { 'content-type': 'application/json' },
    },
    GOOD_KEY,
  );
}

describe('prepare', () => {
  it('gives the harness the base URL, a placeholder and the pinned model everywhere, never a key', async () => {
    const p = await route().prepare({ runId: RUN, modelId: MODEL });
    expect(p.harnessHost).toBe('sandbox');
    expect(p.passThroughHosts).toEqual([]);
    expect(p.env.ANTHROPIC_BASE_URL).toBe(OPENROUTER_BASE_URL);
    expect(new URL(OPENROUTER_BASE_URL).host).toBe(OPENROUTER_HOST);
    for (const k of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL']) {
      expect(p.env[k]).toBe(MODEL);
    }
    expect(p.env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe(MODEL);
    expect(p.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(p.env).not.toHaveProperty('OPENROUTER_API_KEY');
    expect(p.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
  });

  it('returns one rule: one host, POST, the messages path exactly, Bearer from the secret name, usage mode', async () => {
    const { model } = await route().prepare({ runId: RUN, modelId: MODEL });
    expect(model).toEqual({
      host: 'openrouter.ai',
      methods: ['POST'],
      paths: ['/api/v1/messages'],
      unmeteredPaths: [],
      header: 'authorization',
      valuePrefix: 'Bearer ',
      secretRef: 'openrouter-key',
      strip: expect.arrayContaining(['authorization', 'x-api-key', 'x-openrouter-cache', 'x-openrouter-*']),
      stripValues: [
        { header: 'anthropic-beta', prefixes: ['server-side-fallback-', 'fallback-credit-', 'fast-mode-'] },
      ],
      keepValues: [{ header: 'anthropic-beta', prefixes: [...METERED_BETA_PREFIXES] }],
      models: [MODEL],
      mode: 'usage',
      maxOpenCalls: 4,
    });
  });

  it('pins helper models when configured, and sends the haiku slot there', async () => {
    const r = createOpenRouterRoute(goodConfig({ helperModels: [HELPER] }), NOW);
    const p = await r.prepare({ runId: RUN, modelId: MODEL });
    expect(p.model.models).toEqual([MODEL, HELPER]);
    expect(p.env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe(HELPER);
  });

  it('refuses a model the route does not pin', async () => {
    await expect(route().prepare({ runId: RUN, modelId: OTHER_CONCRETE })).rejects.toBeInstanceOf(RouteRefused);
    await expect(route().prepare({ runId: RUN, modelId: '~anthropic/claude-sonnet-latest' })).rejects.toThrow(
      /slug-forbidden/,
    );
  });

  it('hands out a fresh rule each time: a caller cannot change the route', async () => {
    const r = route();
    const a = await r.prepare({ runId: RUN, modelId: MODEL });
    a.model.models.push(OTHER_CONCRETE);
    a.model.strip.length = 0;
    const b = await r.prepare({ runId: RUN, modelId: MODEL });
    expect(b.model.models).toEqual([MODEL]);
    expect(b.model.strip.length).toBeGreaterThan(0);
    expect(Object.isFrozen(r.config)).toBe(true);
  });
});

describe('inv-65, request side: checkRequest (the body) and the rule (headers, path)', () => {
  it('removes every routing field, sets the route pin, and keeps the rest', () => {
    const f = route().checkRequest({
      model: MODEL,
      max_tokens: 10,
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      provider: { order: ['amazon-bedrock', 'google-vertex'], allow_fallbacks: true, data_collection: 'allow' },
      models: [MODEL, 'openai/gpt-5'],
      fallbacks: ['openai/gpt-5'],
      preset: 'claude-code',
      route: 'fallback',
      plugins: [{ id: 'web' }],
      transforms: ['middle-out'],
    });
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    expect(f.model).toBe(MODEL);
    expect(f.body).toEqual({
      model: MODEL,
      max_tokens: 10,
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      provider: {
        only: ['anthropic'],
        order: ['anthropic'],
        allow_fallbacks: false,
        data_collection: 'deny',
        zdr: false,
      },
    });
  });

  it('states zdr as configured', () => {
    const r = createOpenRouterRoute(goodConfig({ account: { ...goodConfig().account, zdr: true } }), NOW);
    const f = r.checkRequest({ model: MODEL, messages: [] });
    expect(f.ok && (f.body?.provider as { zdr: boolean } | undefined)?.zdr).toBe(true);
  });

  it('strips every credential, cache and attribution header, whatever its case', async () => {
    const f = await bound({
      headers: {
        Authorization: 'Bearer sandbox-own',
        'X-Api-Key': 'sandbox-own',
        Cookie: 'a=b',
        'X-OpenRouter-Cache': 'true',
        'x-openrouter-anything-new': '1',
        'HTTP-Referer': 'https://example.invalid',
        'X-Title': 'app',
        'Content-Length': '999',
        Host: 'evil.invalid',
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
    });
    expect(f.ok).toBe(true);
    // Content-Length and Host are the forwarder's to recompute (the body may be rewritten).
    if (f.ok)
      expect(f.headers).toEqual({
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'content-length': '999',
        host: 'evil.invalid',
        authorization: `Bearer ${GOOD_KEY}`,
      });
  });

  it.each([...FORBIDDEN_SLUGS, OTHER_CONCRETE])('refuses model %j as drift before any key is added', (m) => {
    expect(route().checkRequest({ model: m, messages: [] })).toMatchObject({ ok: false, reason: 'drift' });
  });

  it.each([
    [{ speed: 'fast' }, 'speed other than standard'],
    [{ speed: null }, 'speed other than standard'],
    [{ inference_geo: 'us' }, 'inference_geo other than global'],
  ])('refuses a billed premium %j as price-modifier before any key is added', (extra, detail) => {
    expect(route().checkRequest({ model: MODEL, messages: [], ...extra })).toEqual({
      ok: false,
      reason: 'price-modifier',
      detail,
    });
    const plain = route().checkRequest({ model: MODEL, messages: [], speed: 'standard', inference_geo: 'global' });
    expect(plain.ok).toBe(true);
  });

  it('removes the fallback and fast-mode beta values from anthropic-beta, keeps only the metered ones (S1)', async () => {
    const f = await bound({
      headers: {
        'anthropic-beta':
          'fast-mode-2026-02-01, Server-Side-Fallback-2026-07-01,context-1m-2025-08-07,interleaved-thinking-2025-05-14',
      },
    });
    expect(f.ok && f.headers['anthropic-beta']).toBe('interleaved-thinking-2025-05-14');
    const none = await bound({ headers: { 'anthropic-beta': 'fallback-credit-2026-07-01' } });
    expect(none.ok && 'anthropic-beta' in none.headers).toBe(false);
  });

  it('refuses a request with no model or a non-object body', () => {
    expect(route().checkRequest({ messages: [] })).toMatchObject({ ok: false, reason: 'drift' });
    expect(route().checkRequest([])).toMatchObject({ ok: false, reason: 'drift' });
    expect(route().checkRequest(null)).toMatchObject({ ok: false, reason: 'drift' });
  });

  it.each([
    '/api/v1/messages/batches',
    '/api/v1/messages/',
    '/api/v1/messages/count_tokens',
    '/api/v1/chat/completions',
    '/api/v1/messagesx',
    '/v1/messages',
    '/api/v1/../v1/messages',
  ])('refuses path %s: exact match only', async (path) => {
    expect(await bound({ path })).toEqual({ ok: false, status: 403, why: 'path' });
  });

  it('ignores the query and refuses any method but POST', async () => {
    expect((await bound({ path: '/api/v1/messages?beta=true' })).ok).toBe(true);
    expect(await bound({ method: 'GET' })).toMatchObject({ ok: false, why: 'method' });
  });
});

describe('inv-65, answer side: checkAnswer', () => {
  const rec = (over: Partial<UsageRecord>): UsageRecord => ({
    runId: RUN,
    stepId: RUN,
    seq: 1,
    model: MODEL,
    provider: 'Anthropic',
    status: 200,
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  });

  it.each([
    ['the pinned model from the pinned upstream', {}, true],
    ['another upstream', { provider: 'Amazon Bedrock' }, false],
    ['no upstream named (fails closed until OR-1)', { provider: null }, false],
    ['another model', { model: OTHER_CONCRETE }, false],
    ['a dated permaslug (exact match only)', { model: `${MODEL}-20260921` }, false],
    ['no model named', { model: null }, false],
    ['an error naming nothing', { status: 403, model: null, provider: null }, true],
    ['an error naming another upstream', { status: 404, provider: 'Google Vertex' }, false],
  ] as const)('%s → %s', (_what, over, ok) => {
    expect(route().checkAnswer(MODEL, rec(over))).toBe(ok);
  });

  it('refuses an answer to a model it never pinned', () => {
    expect(route().checkAnswer(OTHER_CONCRETE, rec({ model: OTHER_CONCRETE }))).toBe(false);
  });
});

describe('errors queue, never retry elsewhere', () => {
  it.each([
    [200, 'ok'],
    [402, 'budget'],
    [403, 'budget'],
    [401, 'auth'],
    [404, 'queue'],
    [503, 'queue'],
    [429, 'retryable'],
    [502, 'retryable'],
    [500, 'retryable'],
    [400, 'refused'],
  ] as const)('%s → %s', (status, outcome) => {
    expect(route().classifyAnswer(status, {})).toBe(outcome);
  });
});
