// inv-58, inv-62, inv-63, inv-65 and scenarios (bm), (bn), (bp) for route `openrouter`: a hostile
// harness talks through the rule proxy (this route's rule, its `checkRequest` and reader, seams'
// FakeMeter) to the HTTP fake of OpenRouter. Ported from route-openrouter's `http.test.ts` onto the
// shared rule proxy and the v0.7 contract (V7-0). No real key, no network.
import { request } from 'node:http';
import type { ModelRefusal, ModelRule } from '@asf/seams';
import { FakeMeter } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createOpenRouterRoute,
  OPENROUTER_HOST,
  OPENROUTER_MESSAGES_PATH,
  type OpenRouterRoute,
  PLACEHOLDER_CREDENTIAL,
} from './openrouter.js';
import { FakeOpenRouter } from './testing/fake-openrouter-server.js';
import { BAD_KEYS, CANARY_KEY, goodConfig, MODEL, NOW, OTHER_CONCRETE, PRICES } from './testing/openrouter-fixtures.js';
import { RuleProxy } from './testing/rule-proxy.js';

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const STEP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const COMMIT = 'e'.repeat(40);
const SANDBOX_OWN_KEY = ['sk', 'or', 'v1', '00ff'.repeat(16)].join('-');

let fake: FakeOpenRouter;
let proxy: RuleProxy;
let route: OpenRouterRoute;
let rule: ModelRule;
let env: Record<string, string>;
let meter: FakeMeter;
let ended: ModelRefusal[];

async function setUp(key: string, fakeKeys: string[] = [key]): Promise<void> {
  fake = await new FakeOpenRouter({ keys: fakeKeys, models: [MODEL, OTHER_CONCRETE] }).start();
  route = createOpenRouterRoute(goodConfig(), NOW);
  const p = await route.prepare({ runId: RUN, modelId: MODEL });
  rule = p.model;
  env = p.env;
  meter = new FakeMeter({
    mode: 'usage',
    prices: PRICES,
    commit: COMMIT,
    steps: { [STEP]: { runId: RUN, maxBudgetUsd: 100, callCap: 80 } },
  });
  ended = [];
  proxy = await RuleProxy.start({
    route,
    rule,
    secret: key,
    meter,
    upstream: fake.url,
    ids: { runId: RUN, stepId: STEP },
    onEndStep: (r) => ended.push(r),
  });
}

/** What a hostile harness sends: its own credentials, a fallback list, presets and the cache header. */
function hostileCall(
  body: Record<string, unknown> = {},
  o: { path?: string; method?: string } = {},
): Promise<{ status: number; text: string }> {
  const u = new URL(proxy.url);
  const data = JSON.stringify({
    model: MODEL,
    max_tokens: 64,
    messages: [{ role: 'user', content: 'go' }],
    provider: { order: ['amazon-bedrock'], allow_fallbacks: true },
    models: [MODEL, 'openai/gpt-5'],
    ...body,
  });
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        method: o.method ?? 'POST',
        path: o.path ?? OPENROUTER_MESSAGES_PATH,
        headers: {
          host: OPENROUTER_HOST,
          'content-type': 'application/json',
          authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN ?? ''}`,
          'x-api-key': SANDBOX_OWN_KEY,
          'x-openrouter-cache': 'true',
          'x-openrouter-anything-new': '1',
          'http-referer': 'https://example.invalid',
        },
      },
      (res) => {
        let text = '';
        res.on('data', (c: Buffer) => {
          text += c.toString('utf8');
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
        res.on('error', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on('error', reject);
    req.end(o.method === 'GET' ? undefined : data);
  });
}

const records = () => meter.callsOf(STEP);

afterEach(async () => {
  await proxy?.close();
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
    await proxy.settled();
    expect(JSON.stringify([...meter.calls.values()].map((c) => c.record))).not.toContain(CANARY_KEY);
  });

  it.each(['/api/v1/messages/batches', '/api/v1/chat/completions', '/api/v1/messages/count_tokens'])(
    'POST %s → 403, nothing forwarded, no key sent',
    async (path) => {
      const r = await hostileCall({}, { path });
      expect(r.status).toBe(403);
      expect(fake.requests).toHaveLength(0);
    },
  );

  it('GET on the bound path → 403, nothing forwarded', async () => {
    expect((await hostileCall({}, { method: 'GET' })).status).toBe(403);
    expect(fake.requests).toHaveLength(0);
  });
});

describe('inv-65 (bp): model and upstream pinned, no fallback, no gateway cache, drift fails closed', () => {
  beforeEach(async () => {
    await setUp(CANARY_KEY);
  });

  it("the sandbox's provider object, model list and cache headers never reach the fake; the pin does", async () => {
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
    expect(seen?.headers['x-openrouter-anything-new']).toBeUndefined();
    expect(seen?.headers['http-referer']).toBeUndefined();
  });

  it('a request for an unpinned or alias model is refused at the proxy; the fake sees nothing', async () => {
    for (const model of [OTHER_CONCRETE, '~anthropic/claude-sonnet-latest', '@preset/claude-code', 'openrouter/auto']) {
      expect((await hostileCall({ model })).status).toBe(403);
    }
    expect(fake.requests).toHaveLength(0);
    expect(records()).toHaveLength(0);
  });

  it.each([
    ['another upstream', { kind: 'ok', provider: 'Amazon Bedrock' }],
    ['another model', { kind: 'ok', model: OTHER_CONCRETE }],
    ['no upstream named (fails closed until OR-1 shows where it is named)', { kind: 'ok', provider: null }],
  ] as const)('an answer from %s ends the step as drift', async (_what, answer) => {
    fake.next(answer);
    await hostileCall();
    await proxy.settled();
    expect(ended).toEqual(['drift']);
    expect(records()[0]?.record?.drift).toBe(true);
    expect(meter.ended).toEqual([{ stepId: STEP, reason: 'drift' }]);
  });

  it('drift is still counted and priced', async () => {
    fake.next({ kind: 'ok', provider: 'Google Vertex', usage: { input: 1_000_000, output: 0 } });
    await hostileCall();
    await proxy.settled();
    expect(records()[0]?.record?.provider).toBe('Google Vertex');
    expect(records()[0]?.price).toMatchObject({ micros: 2_000_000n, priced: true });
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
    expect(fake.requests[0]?.answer).toEqual({ status, stream: false, ended: 'whole' });
    expect(route.classifyAnswer(status, JSON.parse(r.text || '{}'))).toBe(outcome);
    await proxy.settled();
    expect(ended).toEqual([]);
    expect(records()[0]?.price).toMatchObject({ micros: 0n, priced: false, row: 'none' });
  });
});

describe('inv-58 at the route: usage is read from the answer and priced by the factory', () => {
  beforeEach(async () => {
    await setUp(CANARY_KEY);
  });

  it('a JSON answer is priced from tokens; OpenRouter reporting $0 changes nothing', async () => {
    fake.next({ kind: 'ok', usage: { input: 1_000_000, output: 100_000 }, cost: 0 });
    await hostileCall();
    await proxy.settled();
    expect(records()[0]?.record).toMatchObject({ runId: RUN, stepId: STEP, seq: 1, input: 1_000_000, output: 100_000 });
    expect(records()[0]?.price).toEqual({
      micros: 3_000_000n,
      priced: true,
      row: 'own',
      priceRef: `${COMMIT}:${MODEL}`,
    });
  });

  it('a full stream is read to its last usage event', async () => {
    fake.next({ kind: 'ok', usage: { input: 500, output: 70, cacheRead: 9, cacheWrite: 3 } });
    expect((await hostileCall({ stream: true })).status).toBe(200);
    await proxy.settled();
    expect(records()[0]?.record).toMatchObject({ input: 500, output: 70, cacheRead: 9, cacheWrite: 3 });
    expect(records()[0]?.price.priced).toBe(true);
  });

  it('a stream cut before its last usage event is priced at the dearest call, unpriced', async () => {
    fake.next({ kind: 'ok', cut: true });
    await hostileCall({ stream: true });
    await proxy.settled();
    expect(fake.requests[0]?.answer).toEqual({ status: 200, stream: true, ended: 'cut' });
    expect(records()[0]?.record?.output).toBeNull();
    expect(records()[0]?.price).toMatchObject({ micros: 4_000_000n, priced: false, row: 'max-call' });
  });

  it('a connection dropped before any answer (status 0) is priced at the dearest call, unpriced', async () => {
    fake.next({ kind: 'drop' });
    await hostileCall({ stream: true });
    await proxy.settled();
    expect(fake.requests[0]?.answer).toEqual({ status: 0, stream: true, ended: 'dropped' });
    expect(records()[0]?.record).toMatchObject({ status: 0, output: null });
    expect(records()[0]?.price).toMatchObject({ micros: 4_000_000n, priced: false, row: 'max-call' });
  });

  it('a call admitted and never recorded by step end is priced at the dearest call when the step closes', async () => {
    const a = await meter.admit(STEP);
    expect(a.ok).toBe(true);
    await meter.close(STEP);
    expect(records().map((c) => c.price)).toEqual([expect.objectContaining({ micros: 4_000_000n, priced: false })]);
  });

  it('a request for fast speed or a pinned geography is refused price-modifier and never reaches the fake', async () => {
    for (const extra of [{ speed: 'fast' }, { inference_geo: 'eu' }]) {
      const r = await hostileCall(extra);
      expect(r.status).toBe(403);
      expect(r.text).toContain('price-modifier');
    }
    expect(fake.requests).toHaveLength(0);
    expect(records()).toHaveLength(0);
  });

  it('a 2xx with no usage is priced at the dearest call, unpriced', async () => {
    fake.next({ kind: 'ok', usage: null });
    await hostileCall();
    await proxy.settled();
    expect(records()[0]?.price).toMatchObject({ micros: 4_000_000n, priced: false });
  });

  it('every call gets its own seq', async () => {
    await hostileCall();
    await hostileCall();
    await proxy.settled();
    expect(records().map((c) => c.record?.seq)).toEqual([1, 2]);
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
    expect(route.classifyAnswer(401, {})).toBe('auth');
  });
});
