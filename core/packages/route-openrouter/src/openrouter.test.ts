import { modelRouteContract } from '@asf/seams/contract';
import { describe, expect, it } from 'vitest';
import {
  createOpenRouterRoute,
  OPENROUTER_BASE_URL,
  OPENROUTER_HOST,
  OPENROUTER_MESSAGES_PATH,
  type OpenRouterRoute,
  RouteRefused,
} from './openrouter.js';
import type { UsageRecord } from './proposed-contract.js';
import {
  BAD_KEYS,
  FORBIDDEN_SLUGS,
  GOOD_KEY,
  goodConfig,
  HELPER,
  MODEL,
  NOW,
  OTHER_CONCRETE,
} from './test/fixtures.js';
import { keyRouteContract } from './test/key-route-contract.js';

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const route = (): OpenRouterRoute => createOpenRouterRoute(goodConfig(), NOW);

// The v0.1 seam's suite (still the one in seams today) and the proposed key-route suite.
modelRouteContract('openrouter', async () => route());
keyRouteContract('openrouter', async () => ({
  route: route(),
  validKey: GOOD_KEY,
  badKeys: BAD_KEYS.map(([, v]) => v),
  forbiddenModels: [...FORBIDDEN_SLUGS, OTHER_CONCRETE],
  upstream: 'Anthropic',
}));

function req(
  body: Record<string, unknown>,
  over: { path?: string; method?: string; headers?: Record<string, string> } = {},
) {
  return {
    method: over.method ?? 'POST',
    path: over.path ?? OPENROUTER_MESSAGES_PATH,
    headers: over.headers ?? { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

describe('prepare', () => {
  it('gives the harness the base URL, a placeholder and the pinned model everywhere, never a key', async () => {
    const p = await route().prepare({ runId: RUN });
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
      header: 'authorization',
      valuePrefix: 'Bearer ',
      secretRef: 'openrouter-key',
      strip: expect.arrayContaining(['authorization', 'x-api-key', 'x-openrouter-cache']),
      models: [MODEL],
      mode: 'usage',
      maxOpenCalls: 4,
    });
  });

  it('pins helper models when configured, and sends the haiku slot there', async () => {
    const r = createOpenRouterRoute(goodConfig({ helperModels: [HELPER] }), NOW);
    const p = await r.prepare({ runId: RUN });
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
    const a = await r.prepare({ runId: RUN });
    a.model.models.push(OTHER_CONCRETE);
    a.model.strip.length = 0;
    const b = await r.prepare({ runId: RUN });
    expect(b.model.models).toEqual([MODEL]);
    expect(b.model.strip.length).toBeGreaterThan(0);
    expect(Object.isFrozen(r.config)).toBe(true);
  });
});

describe('inv-65, request side: filterRequest', () => {
  it('removes every routing field, sets the route pin, and keeps the rest', () => {
    const f = route().filterRequest(
      req({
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
      }),
    );
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    expect(JSON.parse(f.body)).toEqual({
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
    const f = r.filterRequest(req({ model: MODEL, messages: [] }));
    expect(f.ok && JSON.parse(f.body).provider.zdr).toBe(true);
  });

  it('strips every credential, cache and attribution header, whatever its case', () => {
    const f = route().filterRequest(
      req(
        { model: MODEL, messages: [] },
        {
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
        },
      ),
    );
    expect(f.ok).toBe(true);
    if (f.ok) expect(f.headers).toEqual({ 'anthropic-version': '2023-06-01', 'content-type': 'application/json' });
  });

  it.each([...FORBIDDEN_SLUGS, OTHER_CONCRETE])('refuses model %j as drift before any key is added', (m) => {
    expect(route().filterRequest(req({ model: m, messages: [] }))).toEqual({ ok: false, status: 403, reason: 'drift' });
  });

  it('refuses a request with no model or a non-object body', () => {
    expect(route().filterRequest(req({ messages: [] }))).toMatchObject({ ok: false, reason: 'drift' });
    expect(route().filterRequest({ ...req({}), body: '[]' })).toMatchObject({ ok: false, status: 400, reason: 'body' });
    expect(route().filterRequest({ ...req({}), body: '{' })).toMatchObject({ ok: false, status: 400, reason: 'body' });
  });

  it.each([
    '/api/v1/messages/batches',
    '/api/v1/messages/',
    '/api/v1/messages/count_tokens',
    '/api/v1/chat/completions',
    '/api/v1/messagesx',
    '/v1/messages',
    '/api/v1/../v1/messages',
  ])('refuses path %s: exact match only', (path) => {
    expect(route().filterRequest(req({ model: MODEL }, { path }))).toEqual({ ok: false, status: 403, reason: 'path' });
  });

  it('ignores the query and refuses any method but POST', () => {
    expect(route().filterRequest(req({ model: MODEL }, { path: '/api/v1/messages?beta=true' })).ok).toBe(true);
    expect(route().filterRequest(req({ model: MODEL }, { method: 'GET' }))).toMatchObject({ reason: 'method' });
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
    [402, 'budget'],
    [403, 'budget'],
    [401, 'queue'],
    [404, 'queue'],
    [503, 'queue'],
    [429, 'wait'],
    [502, 'wait'],
    [400, 'fail'],
    [500, 'fail'],
  ] as const)('%s → %s', (status, outcome) => {
    expect(route().onError(status)).toEqual({ outcome, retry: false });
  });
});
