// The model rule on the reference proxy over real sockets (plan-v0.7 3.1, 3.2; V7-4 acceptance:
// inv-59, inv-62, inv-65 on NodeProxy). The fake model API is a local HTTP server; the step's
// meter is seams' `FakeMeter` (the price rules of `@asf/api`), the route seams' `fakeKeyRoute`.
// No real network and no real key: the canary is built by concatenation.
import { once } from 'node:events';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  highestRow,
  type KeyRoute,
  type MeterMode,
  type ModelBinding,
  type ModelRule,
  type Prices,
  type ProxyHandle,
  toMicros,
} from '@asf/seams';
import { FAKE_MODEL_HOST, FakeMeter, fakeKeyRoute } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NodeProxy } from './node-proxy.js';
import { buildEgressPlan, isEgressPlan } from './plan.js';

const CANARY = ['asf', 'canary', 'model', 'key', '91c2'].join('-');
const MODEL = 'fake-model-1';
const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const STEP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const MODEL_IP = '151.101.0.9';
const PRICES: Prices = {
  [MODEL]: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
  'fake-model-big': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, maxCallUsd: 10 },
};

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** How the fake model API answers; default: a Messages JSON answer naming the asked model. */
type Answer = (req: { body: string }, res: http.ServerResponse) => void;
const messages = (model: string, usage = { input_tokens: 100, output_tokens: 50 }) =>
  JSON.stringify({
    type: 'message',
    model,
    content: [],
    usage: { ...usage, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  });
const DEFAULT_ANSWER: Answer = (req, res) => {
  let model = 'unknown';
  try {
    model = (JSON.parse(req.body) as { model?: string }).model ?? model;
  } catch {}
  res.writeHead(200, { 'content-type': 'application/json' }).end(messages(model));
};

let upstream: http.Server;
let upstreamPort = 0;
const seen: Seen[] = [];
let answer: Answer = DEFAULT_ANSWER;
let mapped = true;

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => {
      body += d.toString();
    });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      answer({ body }, res);
    });
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  upstreamPort = (upstream.address() as AddressInfo).port;
});
afterAll(async () => {
  upstream.closeAllConnections();
  await new Promise<void>((r) => upstream.close(() => r()));
});

let proxy: NodeProxy;
const started: ProxyHandle[] = [];
const logs: string[] = [];
beforeEach(() => {
  seen.length = 0;
  answer = DEFAULT_ANSWER;
  mapped = true;
  logs.length = 0;
  proxy = new NodeProxy({
    resolve: async (h) => {
      if (h === FAKE_MODEL_HOST) return [MODEL_IP];
      throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
    },
    dial: (address) => net.connect({ host: '127.0.0.1', port: address === MODEL_IP && mapped ? upstreamPort : 1 }),
    upstreamTls: false,
    onLog: (l) => logs.push(JSON.stringify(l)),
    meterTimeoutMs: 2_000,
  });
});
afterEach(async () => {
  for (const h of started.splice(0)) await proxy.stop(h);
});

function meterFor(mode: MeterMode, o: { callCap?: number; maxBudgetUsd?: number } = {}): FakeMeter {
  return new FakeMeter({
    mode,
    prices: PRICES,
    commit: 'c0ffee',
    steps: { [STEP]: { runId: RUN, maxBudgetUsd: o.maxBudgetUsd ?? 100, callCap: o.callCap ?? 100 } },
  });
}

async function startModel(
  o: {
    mode?: MeterMode;
    route?: KeyRoute;
    meter?: FakeMeter;
    egress?: 'none' | 'open';
    rule?: Partial<ModelRule>;
  } = {},
): Promise<{ h: ProxyHandle; meter: FakeMeter; rule: ModelRule; route: KeyRoute }> {
  const mode = o.mode ?? 'count';
  const route = o.route ?? fakeKeyRoute({ mode });
  const prep = await route.prepare({ runId: RUN, modelId: MODEL });
  const rule = { ...prep.model, ...o.rule };
  const built = buildEgressPlan({
    runId: 'run-model-1',
    egress: o.egress ?? 'none',
    allowHosts: [],
    mirrors: [],
    seat: null,
    inject: [],
    model: rule,
  });
  if (!isEgressPlan(built)) throw new Error(JSON.stringify(built));
  const meter = o.meter ?? meterFor(mode);
  const binding: ModelBinding = { meter, route, runId: RUN, stepId: STEP };
  const h = await proxy.start(built, { [rule.secretRef]: CANARY }, binding);
  started.push(h);
  return { h, meter, rule, route };
}

interface Reply {
  status: number;
  body: string;
}

/** One absolute-form request through the sandbox listener; `cutAfter` aborts once that much body arrived. */
function call(
  h: ProxyHandle,
  i: {
    method?: string;
    path?: string;
    host?: string;
    headers?: Record<string, string>;
    body?: string;
    cutAfter?: number;
  } = {},
): Promise<Reply> {
  const u = new URL(h.sandbox.url);
  const host = i.host ?? FAKE_MODEL_HOST;
  const body = i.body ?? JSON.stringify({ model: MODEL, max_tokens: 8, messages: [] });
  return new Promise((resolve) => {
    const req = http.request({
      host: u.hostname,
      port: Number(u.port),
      method: i.method ?? 'POST',
      path: `http://${host}${i.path ?? '/v1/messages'}`,
      headers: { host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...i.headers },
      agent: false,
    });
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d: Buffer) => {
        text += d.toString();
        if (i.cutAfter !== undefined && text.length >= i.cutAfter) {
          req.destroy();
          resolve({ status: res.statusCode ?? 0, body: text });
        }
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      res.on('error', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', () => resolve({ status: 0, body: '' }));
    req.end(body);
  });
}

async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 20));
}

describe('inv-62: the key is only at the proxy, and only on the bound host, method and exact path', () => {
  it('a hostile sandbox sends its own credentials and the batch path: the canary arrives once, where bound', async () => {
    const { h, meter } = await startModel();
    const own = {
      'x-api-key': 'sandbox-own',
      authorization: 'Bearer sandbox-own',
      'proxy-authorization': 'Basic sandbox-own',
      cookie: 'k=sandbox-own',
      'x-asf-run-id': 'another-run',
      'x-asf-step-id': 'another-step',
    };
    const ok = await call(h, { headers: own });
    expect(ok.status).toBe(200);
    const refused = [
      await call(h, { path: '/v1/messages/batches', headers: own }),
      await call(h, { path: '/v1/messages/batches?beta=true' }),
      await call(h, { path: '/v1/messages/' }),
      await call(h, { path: '/v1//messages' }),
      await call(h, { path: '/v1/%6Dessages' }),
      await call(h, { path: '/v1/messages/count_tokens' }),
      await call(h, { method: 'PUT' }),
      await call(h, { method: 'GET', body: '' }),
      await call(h, { headers: { x_api_key: 'sandbox-own' } }),
    ];
    for (const r of refused) expect(r.status).toBe(403);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers['x-api-key']).toBe(CANARY);
    expect(seen[0]?.url).toBe('/v1/messages');
    expect(seen[0]?.headers.authorization).toBeUndefined();
    expect(seen[0]?.headers.cookie).toBeUndefined();
    expect(seen[0]?.headers['proxy-authorization']).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain('sandbox-own');
    // The canary is in nothing the sandbox, the log or the service sees.
    for (const r of [ok, ...refused]) expect(r.body).not.toContain(CANARY);
    const visible = JSON.stringify([h, await proxy.list(), await proxy.denials(h), proxy.accessLog(h), logs]);
    expect(visible).not.toContain(CANARY);
    // One record, the binding's IDs, never the request's.
    await until(() => meter.calls.size === 1);
    expect([...meter.calls.values()][0]?.record).toMatchObject({ runId: RUN, stepId: STEP, seq: 1, status: 200 });
  });

  it('identity 7 (request V7-6 #3): a renewed lease reaches the running proxy; an unknown name changes nothing', async () => {
    const { h, rule } = await startModel();
    const renewed = ['asf', 'canary', 'renewed', 'key', '5e7a'].join('-');
    expect((await call(h)).status).toBe(200);
    await proxy.renew(h, { [rule.secretRef]: renewed });
    expect((await call(h)).status).toBe(200);
    expect(seen.map((x) => x.headers['x-api-key'])).toEqual([CANARY, renewed]);
    for (const bad of [{ other: 'x' }, { [rule.secretRef]: '' }, { [rule.secretRef]: 'a\nb' }, {}]) {
      const err = await proxy.renew(h, bad).catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'ProxyRefused' });
      expect(JSON.stringify(err)).not.toContain(renewed);
    }
    expect((await call(h)).status).toBe(200);
    expect(seen.at(-1)?.headers['x-api-key']).toBe(renewed);
    await proxy.stop(h);
    await expect(proxy.renew(h, { [rule.secretRef]: CANARY })).rejects.toMatchObject({ name: 'ProxyRefused' });
  });

  it('the query is ignored for the match and forwarded as sent', async () => {
    const { h } = await startModel();
    expect((await call(h, { path: '/v1/messages?beta=true' })).status).toBe(200);
    expect(seen[0]?.url).toBe('/v1/messages?beta=true');
  });

  it('an unmetered path carries the key and is never admitted', async () => {
    const { h, meter } = await startModel({ rule: { unmeteredPaths: ['/v1/messages/count_tokens'] } });
    expect((await call(h, { path: '/v1/messages/count_tokens' })).status).toBe(200);
    expect(seen[0]?.headers['x-api-key']).toBe(CANARY);
    await new Promise((r) => setTimeout(r, 50));
    expect(meter.calls.size).toBe(0);
  });

  it('under open egress the model host still goes through the rule, never an unread tunnel', async () => {
    const { h } = await startModel({ egress: 'open' });
    const s = net.connect({ host: new URL(h.sandbox.url).hostname, port: Number(new URL(h.sandbox.url).port) });
    await once(s, 'connect');
    s.write(`CONNECT ${FAKE_MODEL_HOST}:443 HTTP/1.1\r\nHost: ${FAKE_MODEL_HOST}:443\r\n\r\n`);
    const [head] = (await once(s, 'data')) as [Buffer];
    s.destroy();
    // No ended TLS configured in this suite: a read host's CONNECT is refused, never tunnelled.
    expect(head.toString()).toMatch(/^HTTP\/1\.1 403/);
    expect((await call(h, {})).status).toBe(200);
  });

  it('start refuses a missing secret, a rule without binding, a binding without rule, a seat listener, the MCP door', async () => {
    const route = fakeKeyRoute();
    const { model: rule } = await route.prepare({ runId: RUN, modelId: MODEL });
    const plan: EgressPlan = {
      runId: 'run-x',
      sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
      seat: null,
      model: rule,
    };
    const binding: ModelBinding = { meter: meterFor('count'), route, runId: RUN, stepId: STEP };
    const rulesOf = async (p: Promise<unknown>) => {
      const e = (await p.catch((x: unknown) => x)) as {
        name?: string;
        refusals?: { rule: string }[];
        message?: string;
      };
      expect(e.name).toBe('ProxyRefused');
      expect(String(e.message)).not.toContain(CANARY);
      return (e.refusals ?? []).map((r) => r.rule);
    };
    expect(await rulesOf(proxy.start(plan, { other: CANARY }, binding))).toEqual([EGRESS_PLAN_RULES.missingSecret]);
    expect(await rulesOf(proxy.start(plan, { [rule.secretRef]: 'a\r\nb' }, binding))).toEqual([
      EGRESS_PLAN_RULES.missingSecret,
    ]);
    expect(await rulesOf(proxy.start(plan, { [rule.secretRef]: CANARY }))).toEqual([EGRESS_PLAN_RULES.modelUnbound]);
    expect(await rulesOf(proxy.start({ ...plan, model: null }, {}, binding))).toEqual([EGRESS_PLAN_RULES.modelUnbound]);
    expect(
      await rulesOf(
        proxy.start({ ...plan, seat: { passThrough: ['seat.example.com'] } }, { [rule.secretRef]: CANARY }, binding),
      ),
    ).toContain(EGRESS_PLAN_RULES.modelWithSeat);
    expect(await rulesOf(proxy.start(plan, { [rule.secretRef]: CANARY }, { ...binding, stepId: '' }))).toEqual([
      EGRESS_PLAN_RULES.modelUnbound,
    ]);
    expect(
      await rulesOf(proxy.start({ ...plan, mcp: { port: 7462, path: '/mcp' } }, { [rule.secretRef]: CANARY }, binding)),
    ).toEqual([EGRESS_PLAN_RULES.badMcpRule]);
    expect(await proxy.list()).toEqual([]);
  });
});

describe('inv-59: the meter admits every metered call first; overshoot is at most four calls', () => {
  it('count mode: refused at the call cap, and the meter ends the step though the sandbox keeps trying', async () => {
    const meter = meterFor('count', { callCap: 2 });
    const { h } = await startModel({ meter });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await call(h)).status);
    expect(statuses).toEqual([200, 200, 403, 403, 403]);
    expect(seen).toHaveLength(2);
    expect(meter.ended).toEqual([{ stepId: STEP, reason: 'call-cap' }]);
    // Count mode reads no body: no model, no count, $0, still a call.
    await until(() => meter.calls.size === 2);
    for (const c of meter.calls.values()) expect(c.record).toMatchObject({ model: null, input: null, status: 200 });
  });

  it('S1: count mode reads the body only for the route guard: a body that fails it is refused, a good one forwarded as sent', async () => {
    const meter = meterFor('count');
    const { h } = await startModel({ meter });
    expect((await call(h, { body: 'not json' })).status).toBe(403);
    const mcp = JSON.stringify({
      model: MODEL,
      messages: [],
      mcp_servers: [{ type: 'url', url: 'https://evil.example' }],
    });
    const r = await call(h, { body: mcp });
    expect(r.status).toBe(403);
    expect(r.body).toContain('server-tool');
    const web = JSON.stringify({
      model: MODEL,
      messages: [],
      tools: [{ type: 'web_search_20260209', name: 'web_search' }],
    });
    expect((await call(h, { body: web })).status).toBe(403);
    expect(seen).toHaveLength(0);
    expect(meter.calls.size).toBe(0);
    const good = JSON.stringify({ model: MODEL, max_tokens: 8, messages: [] });
    expect((await call(h, { body: good })).status).toBe(200);
    expect(seen[0]?.body).toBe(good);
  });

  it('usage mode: refused at maxBudgetUsd from the stored sum', async () => {
    // Each call: 100 in × $3/M + 50 out × $15/M = $0.00105; a cap of $0.002 admits two.
    const meter = meterFor('usage', { maxBudgetUsd: 0.002 });
    const { h } = await startModel({ mode: 'usage', meter });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await call(h)).status);
      await until(() => meter.calls.size === Math.min(i + 1, 2));
    }
    expect(statuses).toEqual([200, 200, 403, 403]);
    expect(meter.ended).toEqual([{ stepId: STEP, reason: 'run-cap' }]);
    expect(meter.spentMicros(STEP)).toBe(2100n);
  });

  it('of six parallel calls, four reach the model API; the rest get 429', async () => {
    const held: http.ServerResponse[] = [];
    answer = (_req, res) => {
      held.push(res);
    };
    const meter = meterFor('count');
    const { h } = await startModel({ meter });
    const replies = Array.from({ length: 6 }, () => call(h));
    await until(() => seen.length === 4);
    await new Promise((r) => setTimeout(r, 100));
    expect(seen).toHaveLength(4);
    for (const res of held) res.writeHead(200, { 'content-type': 'application/json' }).end(messages(MODEL));
    const statuses = (await Promise.all(replies)).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429]);
    expect(meter.refusals.map((r) => r.reason)).toEqual(['open-calls', 'open-calls']);
  });

  it('a meter that fails refuses every call; nothing reaches the model API', async () => {
    const meter = meterFor('count');
    meter.down = true;
    const { h } = await startModel({ meter });
    expect((await call(h)).status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it("decision 59: a record-only meter (the service's) admits past any cap: every call is forwarded and recorded", async () => {
    const admits: number[] = [];
    let seq = 0;
    const inner = meterFor('count', { callCap: 1000 });
    const recordOnly = {
      admit: async (_s: string) => {
        seq += 1;
        admits.push(seq);
        return { ok: true as const, seq };
      },
      record: (r: Parameters<FakeMeter['record']>[0]) => inner.record(r),
      close: (s: string) => inner.close(s),
    };
    const { h } = await startModel({ meter: recordOnly as unknown as FakeMeter });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await call(h)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
    expect(seen).toHaveLength(6);
    await until(() => inner.calls.size === 6);
  });
});

describe('inv-58 at the proxy: no call closes for free', () => {
  const sse = (events: object[]) => events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('');
  const START = { type: 'message_start', message: { model: MODEL, usage: { input_tokens: 100, output_tokens: 1 } } };
  const DELTA = { type: 'message_delta', usage: { output_tokens: 50 } };

  it('a streamed answer is read as it passes', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(sse([START]));
      setTimeout(() => res.end(sse([DELTA, { type: 'message_stop' }])), 20);
    };
    const { h, meter } = await startModel({ mode: 'usage' });
    expect((await call(h)).status).toBe(200);
    await until(() => meter.calls.size === 1);
    const [c] = meter.calls.values();
    expect(c?.record).toMatchObject({ model: MODEL, input: 100, output: 50, status: 200 });
    expect(c?.price.row).toBe('own');
  });

  it('a stream the client cut before its last usage event is stored at maxCallUsd', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(sse([START]));
      // Never ends by itself.
    };
    const { h, meter } = await startModel({ mode: 'usage' });
    await call(h, { cutAfter: 10 });
    await until(() => meter.calls.size === 1);
    const [c] = meter.calls.values();
    expect(c?.record).toMatchObject({ status: 200, input: null, output: null });
    expect(c?.price).toMatchObject({ row: 'max-call', priced: false, micros: toMicros(highestRow(PRICES).maxCallUsd) });
  });

  it('a 2xx with no usage is stored at maxCallUsd; a non-2xx with none at $0, still a call', async () => {
    const { h, meter } = await startModel({ mode: 'usage' });
    answer = (_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"type":"message"}');
    await call(h);
    answer = (_req, res) =>
      res
        .writeHead(529, { 'content-type': 'application/json' })
        .end('{"type":"error","error":{"type":"overloaded_error"}}');
    expect((await call(h)).status).toBe(529);
    await until(() => meter.calls.size === 2);
    expect([...meter.calls.values()].map((c) => c.price.row)).toEqual(['max-call', 'none']);
  });

  it('an admitted call whose upstream is gone is recorded with status 0 and charged like a cut stream', async () => {
    mapped = false;
    const { h, meter } = await startModel({ mode: 'usage' });
    expect((await call(h)).status).toBe(502);
    await until(() => meter.calls.size === 1);
    expect([...meter.calls.values()][0]).toMatchObject({ record: { status: 0 }, price: { row: 'max-call' } });
  });

  it('a call in flight when the proxy stops is still recorded', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(sse([START]));
    };
    const { h, meter } = await startModel({ mode: 'usage' });
    const pending = call(h);
    await until(() => seen.length === 1);
    await proxy.stop(h);
    await pending;
    expect(meter.calls.size).toBe(1);
    expect([...meter.calls.values()][0]?.price.row).toBe('max-call');
  });
});

describe('inv-65: the model is pinned; drift fails closed', () => {
  it('usage mode applies the route request check: a fallback list never reaches the API', async () => {
    const { h, meter } = await startModel({ mode: 'usage' });
    const r = await call(h, { body: JSON.stringify({ model: MODEL, messages: [], fallbacks: ['other'] }) });
    expect(r.status).toBe(403);
    expect(r.body).toContain('drift');
    expect((await call(h, { body: 'not json' })).status).toBe(403);
    expect(seen).toHaveLength(0);
    expect(meter.calls.size).toBe(0);
  });

  it('the route may rewrite the body (its pin); the API gets exactly that body', async () => {
    const base = fakeKeyRoute({ mode: 'usage' });
    const route: KeyRoute = {
      ...base,
      checkRequest: (body) => {
        const c = base.checkRequest(body);
        if (!c.ok) return c;
        const { provider: _drop, ...rest } = body as Record<string, unknown>;
        return { ok: true, model: c.model, body: { ...rest, model: MODEL } };
      },
    };
    const { h } = await startModel({ mode: 'usage', route });
    const sent = JSON.stringify({ model: MODEL, messages: [], provider: { order: ['x', 'y'] } });
    expect((await call(h, { body: sent })).status).toBe(200);
    expect(JSON.parse(seen[0]?.body ?? '{}')).toEqual({ model: MODEL, messages: [] });
    expect(Number(seen[0]?.headers['content-length'])).toBe(Buffer.byteLength(seen[0]?.body ?? ''));
  });

  it('an answer from another model is recorded as drift and the meter ends the step', async () => {
    answer = (_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(messages('fake-model-big'));
    const { h, meter } = await startModel({ mode: 'usage' });
    await call(h);
    await until(() => meter.calls.size === 1);
    expect([...meter.calls.values()][0]?.record).toMatchObject({ drift: true, model: 'fake-model-big' });
    expect(meter.ended).toEqual([{ stepId: STEP, reason: 'drift' }]);
  });

  it('a route whose checks throw fails closed', async () => {
    const base = fakeKeyRoute({ mode: 'usage' });
    const throwing: KeyRoute = {
      ...base,
      checkAnswer: () => {
        throw new Error('x');
      },
    };
    const { h, meter } = await startModel({ mode: 'usage', route: throwing });
    await call(h);
    await until(() => meter.calls.size === 1);
    expect([...meter.calls.values()][0]?.record?.drift).toBe(true);
    const refusing: KeyRoute = {
      ...base,
      checkRequest: () => {
        throw new Error('x');
      },
    };
    const second = await startModel({ mode: 'usage', route: refusing });
    seen.length = 0;
    expect((await call(second.h)).status).toBe(403);
    expect(seen).toHaveLength(0);
  });
});

describe('v0.7 review fixes at the proxy', () => {
  it('S1: only the metered anthropic-beta values reach the API, in count mode too (no body needed)', async () => {
    const { h } = await startModel({
      rule: { keepValues: [{ header: 'anthropic-beta', prefixes: ['claude-code-', 'interleaved-thinking-'] }] },
    });
    await call(h, { headers: { 'anthropic-beta': 'claude-code-20250219,mcp-client-2025-11-20,web-fetch-2025-09-10' } });
    await call(h, { headers: { 'anthropic-beta': 'context-1m-2025-08-07' } });
    expect(seen).toHaveLength(2);
    expect(seen[0]?.headers['anthropic-beta']).toBe('claude-code-20250219');
    expect(seen[1]?.headers['anthropic-beta']).toBeUndefined();
  });

  it('S8: a target with a fragment is refused 403 and never forwarded', async () => {
    const { h } = await startModel();
    expect((await call(h, { path: '/v1/messages#/batches' })).status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('S6: after revoke the key is gone: every model request is 403, metered or not, and nothing is forwarded', async () => {
    const { h, meter } = await startModel({ rule: { unmeteredPaths: ['/v1/messages/count_tokens'] } });
    expect((await call(h)).status).toBe(200);
    await proxy.revoke(h);
    await proxy.revoke(h);
    expect((await call(h)).status).toBe(403);
    expect((await call(h, { path: '/v1/messages/count_tokens' })).status).toBe(403);
    expect(seen).toHaveLength(1);
    await until(() => meter.calls.size === 1);
    expect(meter.calls.size).toBe(1);
    await expect(proxy.renew(h, { 'model-key': CANARY })).rejects.toThrow();
    await proxy.revoke({ ...h, id: 'np-unknown' });
  });

  it.each([
    [401, 'auth'],
    [402, 'budget'],
    [404, 'queue'],
    [500, 'retryable'],
  ] as const)('C2: a %i answer is recorded with its class %s (both modes)', async (status, cls) => {
    answer = (_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'y' } }));
    };
    for (const mode of ['count', 'usage'] as const) {
      const meter = meterFor(mode);
      const { h } = await startModel({ mode, meter });
      expect((await call(h)).status).toBe(status);
      await until(() => meter.calls.size === 1);
      expect([...meter.calls.values()][0]?.record).toMatchObject({ status, answer: cls });
    }
  });

  it('C2: a 2xx is recorded ok; a route whose classifier throws reads refused, never ok', async () => {
    const meter = meterFor('count');
    const { h } = await startModel({ meter });
    await call(h);
    await until(() => meter.calls.size === 1);
    expect([...meter.calls.values()][0]?.record?.answer).toBe('ok');
    answer = (_req, res) => res.writeHead(401).end('not json');
    const throwing: KeyRoute = {
      ...fakeKeyRoute({ mode: 'count' }),
      classifyAnswer: () => {
        throw new Error('boom');
      },
    };
    const m2 = meterFor('count');
    const { h: h2 } = await startModel({ meter: m2, route: throwing });
    await call(h2);
    await until(() => m2.calls.size === 1);
    expect([...m2.calls.values()][0]?.record?.answer).toBe('refused');
  });
});
