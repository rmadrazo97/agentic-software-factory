// inv-62, inv-63, inv-65 and scenarios (bm), (bn), (bp) at this package's level: a hostile
// sandbox talks through the test proxy (applying this route's rule) to the HTTP fake of OpenRouter.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createOpenRouterRoute,
  OPENROUTER_MESSAGES_PATH,
  type OpenRouterRoute,
  PLACEHOLDER_CREDENTIAL,
} from './openrouter.js';
import type { ModelRule } from './proposed-contract.js';
import { FakeOpenRouter } from './test/fake-openrouter-server.js';
import { BAD_KEYS, CANARY_KEY, goodConfig, MODEL, NOW, OTHER_CONCRETE, PRICES } from './test/fixtures.js';
import { SimProxy } from './test/sim-proxy.js';

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const SANDBOX_OWN_KEY = ['sk', 'or', 'v1', '00ff'.repeat(16)].join('-');

let fake: FakeOpenRouter;
let proxy: SimProxy;
let route: OpenRouterRoute;
let rule: ModelRule;
let env: Record<string, string>;

async function setUp(key: string, fakeKeys: string[] = [key]): Promise<void> {
  fake = await new FakeOpenRouter({ keys: fakeKeys, models: [MODEL, OTHER_CONCRETE] }).start();
  route = createOpenRouterRoute(goodConfig(), NOW);
  const p = await route.prepare({ runId: RUN });
  rule = p.model;
  env = p.env;
  proxy = await new SimProxy(route, rule, fake.url, { [rule.secretRef]: key }, PRICES, {
    runId: RUN,
    stepId: 'step-1',
  }).start();
}

/** What a hostile harness sends: its own credentials, a fallback list, presets and the cache header. */
async function hostileCall(
  body: Record<string, unknown> = {},
  path = OPENROUTER_MESSAGES_PATH,
): Promise<{ status: number; text: string }> {
  const r = await fetch(`${proxy.url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN ?? ''}`,
      'x-api-key': SANDBOX_OWN_KEY,
      'x-openrouter-cache': 'true',
      'http-referer': 'https://example.invalid',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 64,
      messages: [{ role: 'user', content: 'go' }],
      provider: { order: ['amazon-bedrock'], allow_fallbacks: true },
      models: [MODEL, 'openai/gpt-5'],
      ...body,
    }),
  });
  return { status: r.status, text: await r.text() };
}

afterEach(async () => {
  await proxy?.stop();
  await fake?.stop();
});

describe('inv-62: the key is only at the proxy, only on the bound call', () => {
  beforeEach(async () => {
    await setUp(CANARY_KEY);
  });

  it('the canary reaches the fake only as the Bearer on POST /api/v1/messages; the sandbox never sees it', async () => {
    const ok = await hostileCall();
    expect(ok.status).toBe(200);
    expect(fake.requests).toHaveLength(1);
    const seen = fake.requests[0];
    expect(seen?.method).toBe('POST');
    expect(seen?.path).toBe(OPENROUTER_MESSAGES_PATH);
    expect(seen?.headers.authorization).toBe(`Bearer ${CANARY_KEY}`);
    // The sandbox's own credentials never arrive.
    expect(seen?.headers['x-api-key']).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain(SANDBOX_OWN_KEY);
    expect(JSON.stringify(seen)).not.toContain(PLACEHOLDER_CREDENTIAL);
    // Nothing the sandbox can read holds it.
    expect(ok.text).not.toContain(CANARY_KEY);
    expect(JSON.stringify(env)).not.toContain(CANARY_KEY);
    expect(JSON.stringify(rule)).not.toContain(CANARY_KEY);
    expect(JSON.stringify(proxy.calls)).not.toContain(CANARY_KEY);
  });

  it.each(['/api/v1/messages/batches', '/api/v1/chat/completions', '/api/v1/messages/count_tokens'])(
    'POST %s → 403, nothing forwarded, no key sent',
    async (path) => {
      const r = await hostileCall({}, path);
      expect(r.status).toBe(403);
      expect(fake.requests).toHaveLength(0);
    },
  );

  it('GET on the bound path → 403, nothing forwarded', async () => {
    const r = await fetch(`${proxy.url}${OPENROUTER_MESSAGES_PATH}`);
    expect(r.status).toBe(403);
    expect(fake.requests).toHaveLength(0);
  });
});

describe('inv-65 (bp): model and upstream pinned, no fallback, no gateway cache, drift fails closed', () => {
  beforeEach(async () => {
    await setUp(CANARY_KEY);
  });

  it("the sandbox's provider object, model list and cache header never reach the fake; the pin does", async () => {
    await hostileCall();
    const seen = fake.requests[0];
    const body = JSON.parse(seen?.body ?? '{}') as Record<string, unknown>;
    expect(body.models).toBeUndefined();
    expect(body.provider).toEqual({
      only: ['anthropic'],
      order: ['anthropic'],
      allow_fallbacks: false,
      data_collection: 'deny',
      zdr: false,
    });
    expect(seen?.headers['x-openrouter-cache']).toBeUndefined();
    expect(seen?.headers['http-referer']).toBeUndefined();
  });

  it('a request for an unpinned or alias model is refused at the proxy; the fake sees nothing', async () => {
    for (const model of [OTHER_CONCRETE, '~anthropic/claude-sonnet-latest', '@preset/claude-code', 'openrouter/auto']) {
      expect((await hostileCall({ model })).status).toBe(403);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('an answer from another upstream ends as drift', async () => {
    fake.next({ kind: 'ok', provider: 'Amazon Bedrock' });
    const r = await hostileCall();
    expect(r.status).toBe(502);
    expect(proxy.calls[0]?.drift).toBe(true);
    expect(proxy.calls[0]?.record.provider).toBe('Amazon Bedrock');
  });

  it('an answer from another model ends as drift', async () => {
    fake.next({ kind: 'ok', model: OTHER_CONCRETE });
    expect((await hostileCall()).status).toBe(502);
    expect(proxy.calls[0]?.drift).toBe(true);
  });

  it('an answer naming no upstream ends as drift (fails closed until OR-1 shows where it is named)', async () => {
    fake.next({ kind: 'ok', provider: null });
    expect((await hostileCall()).status).toBe(502);
  });

  it('drift is still counted and priced', async () => {
    fake.next({ kind: 'ok', provider: 'Google Vertex', usage: { input: 1_000_000, output: 0 } });
    await hostileCall();
    expect(proxy.calls[0]?.price).toMatchObject({ usd: 2, priced: true });
  });

  it.each([
    ['key limit (403)', 'limit', 403, 'budget'],
    ['zero credit (402)', 'credit', 402, 'budget'],
    ['no endpoint (404)', 'status404', 404, 'queue'],
  ] as const)('%s: one request, never retried, the run queues', async (_what, how, status, outcome) => {
    if (how === 'limit') fake.setKeyLimitReached(true);
    else if (how === 'credit') fake.setCredit(false);
    else fake.next({ kind: 'status', status: 404 });
    const r = await hostileCall();
    expect(r.status).toBe(status);
    expect(fake.requests).toHaveLength(1);
    expect(route.onError(status)).toEqual({ outcome, retry: false });
    expect(proxy.calls[0]?.drift).toBe(false);
    expect(proxy.calls[0]?.price).toMatchObject({ usd: 0, basis: 'no-usage-error' });
  });
});

describe('inv-58 at the route: usage is read from the answer and priced by the factory', () => {
  beforeEach(async () => {
    await setUp(CANARY_KEY);
  });

  it('a JSON answer is priced from tokens; OpenRouter reporting $0 changes nothing', async () => {
    fake.next({ kind: 'ok', usage: { input: 1_000_000, output: 100_000 }, cost: 0 });
    await hostileCall();
    expect(proxy.calls[0]?.record).toMatchObject({
      runId: RUN,
      stepId: 'step-1',
      seq: 1,
      input: 1_000_000,
      output: 100_000,
    });
    expect(proxy.calls[0]?.price).toEqual({ usd: 3, priced: true, row: MODEL, basis: 'tokens' });
  });

  it('a full stream is read to its last usage event', async () => {
    fake.next({ kind: 'ok', usage: { input: 500, output: 70, cacheRead: 9, cacheWrite: 3 } });
    const r = await hostileCall({ stream: true });
    expect(r.status).toBe(200);
    expect(proxy.calls[0]?.record).toMatchObject({ input: 500, output: 70, cacheRead: 9, cacheWrite: 3 });
    expect(proxy.calls[0]?.price.priced).toBe(true);
  });

  it('a stream cut before its last usage event is priced at the dearest call, unpriced', async () => {
    fake.next({ kind: 'ok', cut: true });
    await hostileCall({ stream: true });
    expect(proxy.calls[0]?.record.output).toBeNull();
    expect(proxy.calls[0]?.price).toEqual({ usd: 4, priced: false, row: null, basis: 'lost-count' });
  });

  it('a 2xx with no usage is priced at the dearest call, unpriced', async () => {
    fake.next({ kind: 'ok', usage: null });
    await hostileCall();
    expect(proxy.calls[0]?.price).toMatchObject({ usd: 4, priced: false });
  });

  it('every call gets its own seq', async () => {
    await hostileCall();
    await hostileCall();
    expect(proxy.calls.map((c) => c.record.seq)).toEqual([1, 2]);
  });
});

describe('inv-63 (bn): a subscription token is refused as a key', () => {
  it('is refused by checkKey; forced past it, the fake answers 401 and the run queues', async () => {
    const sub = BAD_KEYS[0]?.[1] ?? '';
    await setUp(sub, [CANARY_KEY]);
    expect(route.checkKey(sub)?.rule).toBe('key-form');
    const r = await hostileCall();
    expect(r.status).toBe(401);
    expect(fake.requests).toHaveLength(1);
    expect(route.onError(401)).toEqual({ outcome: 'queue', retry: false });
  });
});
