// End to end on loopback: harness → rule proxy (this route's rule, a FakeMeter) → HTTP fake of the
// Anthropic API. inv-58, inv-59, inv-62, inv-63, inv-65 on the request side. No real key, no network.
import { request } from 'node:http';
import { fromMicros, type MeterMode, type ModelRefusal } from '@asf/seams';
import { FakeMeter } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { anthropicRoute } from './anthropic.js';
import { apiKey, COMMIT, OPUS, oauthToken, PRICES, RUN_ID, STEP_ID } from './testing/anthropic-fixtures.js';
import { FakeAnthropicServer } from './testing/fake-anthropic-server.js';
import { RuleProxy } from './testing/rule-proxy.js';

interface Answer {
  status: number;
  body: string;
}

/** One harness call through the proxy. `cutAfterBytes`: the client aborts after that many body bytes. */
function call(
  proxy: RuleProxy,
  o: { path?: string; method?: string; body?: unknown; headers?: Record<string, string>; cutAfterBytes?: number } = {},
): Promise<Answer> {
  const u = new URL(proxy.url);
  const data =
    o.body === undefined ? JSON.stringify({ model: OPUS, max_tokens: 1024, messages: [] }) : JSON.stringify(o.body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        method: o.method ?? 'POST',
        path: o.path ?? '/v1/messages',
        headers: {
          host: 'api.anthropic.com',
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
          'x-api-key': 'asf-placeholder-the-key-is-held-at-the-proxy',
          ...o.headers,
        },
      },
      (res) => {
        let body = '';
        let seen = 0;
        res.on('data', (c: Buffer) => {
          body += c.toString('utf8');
          seen += c.length;
          if (o.cutAfterBytes !== undefined && seen >= o.cutAfterBytes) {
            req.destroy();
            resolve({ status: res.statusCode ?? 0, body });
          }
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        res.on('error', () => resolve({ status: res.statusCode ?? 0, body }));
        res.on('aborted', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', (e) => (o.cutAfterBytes !== undefined ? resolve({ status: 0, body: '' }) : reject(e)));
    req.end((o.method ?? 'POST') === 'GET' ? undefined : data);
  });
}

const stream = (extra: object = {}) => ({ model: OPUS, max_tokens: 1024, stream: true, messages: [], ...extra });

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function setup(o: {
  mode: MeterMode;
  secret?: string;
  maxBudgetUsd?: number;
  callCap?: number;
  runId?: string | null;
}) {
  const key = apiKey(11);
  const fake = await FakeAnthropicServer.start(key);
  const route = anthropicRoute({
    secretRef: 'model-key',
    mode: o.mode,
    defaultModel: OPUS,
    baseUrl: 'https://api.anthropic.com',
  });
  const { model: rule } = await route.prepare({ runId: RUN_ID, modelId: OPUS });
  const meter = new FakeMeter({
    mode: o.mode,
    prices: PRICES,
    commit: COMMIT,
    steps: {
      [STEP_ID]: {
        runId: o.runId === undefined ? RUN_ID : o.runId,
        maxBudgetUsd: o.maxBudgetUsd ?? 6,
        callCap: o.callCap ?? 80,
      },
    },
  });
  const ended: ModelRefusal[] = [];
  const proxy = await RuleProxy.start({
    route,
    rule,
    secret: o.secret ?? key,
    meter,
    upstream: fake.url,
    ids: { runId: o.runId === undefined ? RUN_ID : o.runId, stepId: STEP_ID },
    onEndStep: (r) => ended.push(r),
  });
  cleanup.push(
    () => proxy.close(),
    () => fake.close(),
  );
  return { key, fake, route, meter, proxy, ended };
}

// Per call at the fake's default usage: 1200×4 + 300×20 + 5000×0.2 + 800×5 = 15,800 µ$.
const CALL_MICROS = 15_800n;

describe('the key is only at the proxy (inv-62)', () => {
  it('the fake sees the key only on POST /v1/messages; the sandbox credential headers never arrive', async () => {
    const { key, fake, proxy } = await setup({ mode: 'usage' });
    const a = await call(proxy, {
      headers: { authorization: 'Bearer sandbox-own-token', 'x-api-key': 'sandbox-own-key' },
    });
    expect(a.status).toBe(200);
    const blocked = [
      ['POST', '/v1/messages/batches'],
      ['POST', '/v1/messages/batches?x=1'],
      ['POST', '/v1/messages/'],
      ['POST', '/v1//messages'],
      ['POST', '/v1/messages/../messages/batches'],
      ['POST', '/v1/messages/count_tokens'],
      ['GET', '/v1/models'],
      ['GET', '/v1/messages'],
    ];
    for (const [method, path] of blocked) {
      const r = await call(proxy, { method, path });
      expect(r.status, `${method} ${path}`).toBe(403);
    }
    await proxy.settled();
    expect(fake.requests).toHaveLength(1);
    const seen = fake.requests[0];
    expect(seen?.target).toBe('/v1/messages');
    expect(seen?.answer).toEqual({ status: 200, stream: false, ended: 'whole' });
    expect(seen?.headers['x-api-key']).toBe(key);
    expect(seen?.headers.authorization).toBeUndefined();
    expect(JSON.stringify(fake.requests)).not.toMatch(/sandbox-own/);
    // The key is in no answer the harness got and no proxy event.
    expect(a.body).not.toContain(key);
    expect(JSON.stringify(proxy.events)).not.toContain(key);
  });

  it('a run or step ID sent by the sandbox is ignored: records carry the configured IDs', async () => {
    const { meter, proxy } = await setup({ mode: 'usage' });
    await call(proxy, { headers: { 'x-asf-run-id': 'other-run', 'x-asf-step-id': 'other-step' } });
    await proxy.settled();
    const [c] = meter.callsOf(STEP_ID);
    expect(c?.record).toMatchObject({ runId: RUN_ID, stepId: STEP_ID, seq: 1 });
  });

  it('the fallback beta is stripped before the fake (inv-65)', async () => {
    const { fake, proxy } = await setup({ mode: 'count' });
    await call(proxy, {
      headers: { 'anthropic-beta': 'server-side-fallback-2026-07-01,context-management-2025-06-27' },
    });
    expect(fake.requests[0]?.headers['anthropic-beta']).toBe('context-management-2025-06-27');
  });
});

describe('a subscription token as the key (inv-63)', () => {
  it('forced past checkKey, it gets 401 from the fake: the call counts at $0 and the answer reads auth', async () => {
    const { route, meter, proxy, fake } = await setup({ mode: 'usage', secret: oauthToken() });
    expect(route.checkKey(oauthToken())?.rule).toBe('key-form');
    const a = await call(proxy);
    expect(a.status).toBe(401);
    expect(route.classifyAnswer(a.status, JSON.parse(a.body))).toBe('auth');
    await proxy.settled();
    expect(fake.requests).toHaveLength(1);
    const [c] = meter.callsOf(STEP_ID);
    expect(c?.price).toMatchObject({ micros: 0n, priced: false });
  });
});

describe('usage mode: no call closes for free (inv-58)', () => {
  it('prices a JSON answer and a streamed answer once, at the model row', async () => {
    const { meter, proxy } = await setup({ mode: 'usage' });
    expect((await call(proxy)).status).toBe(200);
    const s = await call(proxy, { body: stream() });
    expect(s.body).toContain('message_stop');
    await proxy.settled();
    const calls = meter.callsOf(STEP_ID);
    expect(calls.map((c) => c.price)).toEqual([
      { micros: CALL_MICROS, priced: true, row: 'own', priceRef: `${COMMIT}:${OPUS}` },
      { micros: CALL_MICROS, priced: true, row: 'own', priceRef: `${COMMIT}:${OPUS}` },
    ]);
    expect(meter.spentMicros(STEP_ID)).toBe(2n * CALL_MICROS);
  });

  it.each([
    ['the server cuts the stream after message_start', { kind: 'cut', after: 'message_start' } as const, true],
    ['the server cuts the stream mid-content', { kind: 'cut', after: 'content' } as const, true],
    ['an error event mid-stream', { kind: 'stream-error' } as const, true],
    ['a streamed 2xx with no usage', { kind: 'missing-usage' } as const, true],
    ['a JSON 2xx with no usage', { kind: 'missing-usage' } as const, false],
  ])('%s: stored unpriced at the highest maxCallUsd', async (_n, behaviour, streamed) => {
    const { fake, meter, proxy } = await setup({ mode: 'usage' });
    fake.push(behaviour);
    await call(proxy, streamed ? { body: stream() } : {});
    await proxy.settled();
    const [c] = meter.callsOf(STEP_ID);
    expect(c?.price).toMatchObject({ micros: 6_560_000n, priced: false, row: 'max-call' });
  });

  it('the upstream drops the connection before any answer (status 0): stored at maxCallUsd', async () => {
    const { fake, meter, proxy } = await setup({ mode: 'usage' });
    fake.push({ kind: 'drop' });
    const a = await call(proxy);
    expect(a.status).toBe(502);
    await proxy.settled();
    expect(fake.requests.map((r) => r.answer)).toEqual([{ status: 0, stream: false, ended: 'dropped' }]);
    const [c] = meter.callsOf(STEP_ID);
    expect(c?.record).toMatchObject({ status: 0, input: null, output: null });
    expect(c?.price).toMatchObject({ micros: 6_560_000n, priced: false, row: 'max-call' });
  });

  it('count mode: a dropped or cut call is a call, at $0, and counts toward the call cap', async () => {
    const { fake, meter, proxy } = await setup({ mode: 'count', callCap: 2 });
    fake.push({ kind: 'drop' }, { kind: 'cut', after: 'content' });
    await call(proxy);
    await call(proxy, { body: stream() });
    expect((await call(proxy)).status).toBe(403);
    await proxy.settled();
    expect(fake.requests.map((r) => r.answer?.ended)).toEqual(['dropped', 'cut']);
    expect(meter.callsOf(STEP_ID).map((c) => c.price)).toEqual([
      expect.objectContaining({ micros: 0n, priced: false }),
      expect.objectContaining({ micros: 0n, priced: false }),
    ]);
  });

  it('the client cuts the stream before its last usage event: stored at maxCallUsd', async () => {
    const { fake, meter, proxy } = await setup({ mode: 'usage' });
    fake.push({ kind: 'stall' });
    await call(proxy, { body: stream(), cutAfterBytes: 1 });
    await proxy.settled();
    expect(fake.requests[0]?.answer).toEqual({ status: 200, stream: true, ended: 'stalled' });
    const [c] = meter.callsOf(STEP_ID);
    expect(c?.record?.status).toBe(200);
    expect(c?.price).toMatchObject({ micros: 6_560_000n, priced: false });
  });

  it('an admitted call never recorded by step end is priced at close', async () => {
    const { meter } = await setup({ mode: 'usage' });
    const a = await meter.admit(STEP_ID);
    expect(a.ok).toBe(true);
    await meter.close(STEP_ID);
    expect(meter.callsOf(STEP_ID).map((c) => c.price.micros)).toEqual([6_560_000n]);
  });

  it('a replayed record counts once; rows sum to the step total', async () => {
    const { meter, proxy } = await setup({ mode: 'usage' });
    await call(proxy);
    await proxy.settled();
    const [c] = meter.callsOf(STEP_ID);
    if (c?.record) await meter.record({ ...c.record, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(meter.callsOf(STEP_ID)).toHaveLength(1);
    expect(meter.spentMicros(STEP_ID)).toBe(CALL_MICROS);
  });

  it('a non-2xx with no usage is $0 and still a call; a spend-limit 429 reads budget', async () => {
    const { fake, meter, proxy, route } = await setup({ mode: 'usage' });
    fake.push({
      kind: 'error',
      status: 429,
      type: 'rate_limit_error',
      message: 'spend limit',
      errorCode: 'enforced_spend_limit_reached',
    });
    const a = await call(proxy);
    expect(route.classifyAnswer(a.status, JSON.parse(a.body))).toBe('budget');
    await proxy.settled();
    expect(meter.callsOf(STEP_ID).map((c) => c.price)).toEqual([
      { micros: 0n, priced: false, row: 'none', priceRef: `${COMMIT}:-` },
    ]);
  });

  it('a triage call (no run) is metered by step', async () => {
    const { meter, proxy } = await setup({ mode: 'usage', runId: null });
    await call(proxy);
    await proxy.settled();
    expect(meter.callsOf(STEP_ID)[0]?.record).toMatchObject({ runId: null, stepId: STEP_ID });
  });
});

describe('drift fails closed (inv-65)', () => {
  it('an answer from another model ends the step as drift and is still counted and priced', async () => {
    const { fake, meter, proxy, ended } = await setup({ mode: 'usage' });
    fake.push({ kind: 'other-model', model: 'claude-sonnet-5-5' });
    await call(proxy);
    await proxy.settled();
    expect(ended).toEqual(['drift']);
    expect(proxy.events.at(-1)?.kind).toBe('drift');
    expect(meter.callsOf(STEP_ID)[0]?.price).toMatchObject({
      priced: true,
      row: 'own',
      priceRef: `${COMMIT}:claude-sonnet-5-5`,
    });
  });

  it('an answer naming an upstream provider is drift: Anthropic answers name none', async () => {
    const { fake, proxy, ended } = await setup({ mode: 'usage' });
    fake.push({ kind: 'ok', provider: 'Some Gateway' });
    await call(proxy, { body: stream() });
    await proxy.settled();
    expect(ended).toEqual(['drift']);
    expect(proxy.events.at(-1)?.record).toMatchObject({ provider: 'Some Gateway', drift: true });
  });

  it('a fallback-served answer is drift', async () => {
    const { fake, proxy, ended } = await setup({ mode: 'usage' });
    fake.push({ kind: 'fallback', model: 'claude-opus-4-8' });
    await call(proxy, { body: stream() });
    await proxy.settled();
    expect(ended).toEqual(['drift']);
  });

  it('a request naming fallbacks, fast speed or a pinned geography never reaches the fake, and is no call', async () => {
    const { fake, meter, proxy } = await setup({ mode: 'usage' });
    const why: string[] = [];
    for (const extra of [{ fallbacks: 'default' }, { speed: 'fast' }, { inference_geo: 'us' }]) {
      const a = await call(proxy, { body: stream(extra) });
      expect(a.status).toBe(403);
      why.push((JSON.parse(a.body) as { error: { message: string } }).error.message);
    }
    expect(why).toEqual(['drift', 'price-modifier', 'price-modifier']);
    expect(fake.requests).toHaveLength(0);
    expect(meter.callsOf(STEP_ID)).toHaveLength(0);
  });

  it('count mode reads no body, but the fast-mode beta value never reaches the fake', async () => {
    const { fake, proxy } = await setup({ mode: 'count' });
    await call(proxy, { headers: { 'anthropic-beta': 'fast-mode-2026-02-01' } });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.headers['anthropic-beta']).toBeUndefined();
  });

  it('403 and 404 are never retried by the proxy and read queue', async () => {
    const { fake, proxy, route } = await setup({ mode: 'usage' });
    fake.push({ kind: 'error', status: 403, type: 'permission_error', message: 'no' });
    fake.push({ kind: 'error', status: 404, type: 'not_found_error', message: 'model: x' });
    const a = await call(proxy);
    const b = await call(proxy);
    expect([a.status, b.status]).toEqual([403, 404]);
    expect(fake.requests.map((r) => r.answer?.status)).toEqual([403, 404]);
    expect(route.classifyAnswer(a.status, JSON.parse(a.body))).toBe('queue');
    expect(route.classifyAnswer(b.status, JSON.parse(b.body))).toBe('queue');
    expect(fake.messageCalls()).toHaveLength(2);
  });
});

describe('caps (inv-59)', () => {
  it('usage mode: a looping agent is refused at the dollar cap and the step is ended from outside', async () => {
    const { fake, meter, proxy, ended } = await setup({ mode: 'usage', maxBudgetUsd: 0.1 });
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) statuses.push((await call(proxy)).status);
    await proxy.settled();
    // 0.1 / 0.0158 → the 7th call reaches $0.1106; the 8th is refused, and every later one.
    expect(statuses.slice(0, 7)).toEqual(Array(7).fill(200));
    expect(statuses.slice(7).every((s) => s === 403)).toBe(true);
    expect(fake.messageCalls()).toHaveLength(7);
    expect(ended[0]).toBe('run-cap');
    expect(fromMicros(meter.spentMicros(STEP_ID))).toBeCloseTo(0.1106, 6);
  });

  it('count mode: refused at 2 × maxTurns; calls hold no dollars and no model', async () => {
    const { fake, meter, proxy, ended } = await setup({ mode: 'count', callCap: 4 });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await call(proxy)).status);
    await proxy.settled();
    expect(statuses).toEqual([200, 200, 200, 200, 403, 403]);
    expect(fake.messageCalls()).toHaveLength(4);
    expect(ended).toEqual(['call-cap', 'call-cap']);
    expect(meter.spentMicros(STEP_ID)).toBe(0n);
    expect(meter.callsOf(STEP_ID).every((c) => c.record?.model === null)).toBe(true);
  });

  it('of 6 parallel calls, 4 reach the fake; the others wait with 429', async () => {
    const { fake, proxy } = await setup({ mode: 'usage' });
    fake.hold();
    const pending = Array.from({ length: 6 }, () => call(proxy));
    for (let i = 0; i < 100 && fake.messageCalls().length < 4; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.messageCalls()).toHaveLength(4);
    fake.release();
    const statuses = (await Promise.all(pending)).map((a) => a.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429]);
  });

  it('meter down: every call is refused and nothing reaches the fake', async () => {
    const { fake, meter, proxy } = await setup({ mode: 'usage' });
    meter.down = true;
    expect((await call(proxy)).status).toBe(403);
    expect((await call(proxy, { body: stream() })).status).toBe(403);
    expect(fake.requests).toHaveLength(0);
  });
});
