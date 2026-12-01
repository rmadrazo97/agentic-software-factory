// v0.7 (plan-v0.7 §5) seam deltas on the fakes: `keyRouteContract` and `modelRouteContract` on
// `fakeKeyRoute`; `FakeMeter` (caps, open calls, replay, close, drift, fail closed); `FakeProxy`'s
// model refusals (inv-64); `fake-claude`'s `model-loop` and reported cost.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Prices, priceCall, toMicros } from '@asf/api';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { keyRouteContract } from '../contract/key-route.js';
import { modelRouteContract } from '../contract/small.js';
import { EGRESS_PLAN_RULES } from '../rules.js';
import type { KeyRoute, KeyRouteName, ModelRoute, ModelRouteName, UsageRecord } from '../types.js';
import { FAKE_CLAUDE_ENV } from './fake-claude.js';
import { type FakeClaudeScript, FakeHarness } from './harness.js';
import { FakeMeter } from './meter.js';
import { FakeProxy } from './proxy.js';
import { FAKE_KEY_PLACEHOLDER, fakeKeyRoute, fakeSeatRoute } from './route.js';

const P = ['fake', 'model', 'key'].join('-');
const goodKey = `${P}-${'0123456789abcdef'.repeat(2)}`;
const MODEL = 'fake-model-1';
const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
const STEP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const COMMIT = 'c'.repeat(40);
const PRICES: Prices = {
  [MODEL]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, maxCallUsd: 3.28 },
  'fake-helper-1': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, maxCallUsd: 0.164 },
};

modelRouteContract('fakeKeyRoute', async () => fakeKeyRoute(), { modelId: MODEL });
modelRouteContract('fakeSeatRoute (v0.7)', async () => fakeSeatRoute);
for (const mode of ['count', 'usage'] as const) {
  keyRouteContract(`fakeKeyRoute (${mode} mode)`, async () => ({
    route: fakeKeyRoute({ mode }),
    goodKey,
    badKeys: [
      '',
      `${goodKey}\n`,
      ` ${goodKey}`,
      `Bearer ${goodKey}`,
      `${P}-${'0123456789ABCDEF'.repeat(2)}`,
      ['sk', 'ant', 'oat01', 'A'.repeat(40)].join('-'),
      FAKE_KEY_PLACEHOLDER,
    ],
    forbiddenModels: ['fake-model-latest', 'fake-*', 'other-model', ''],
    model: MODEL,
    upstream: null,
    requestPinned: false,
  }));
}

describe('v0.7 seam types', () => {
  it('seat is a route until V7-11 and never a key route; a route narrows on its name', () => {
    expectTypeOf<'seat'>().toExtend<ModelRouteName>();
    expectTypeOf<'seat'>().not.toExtend<KeyRouteName>();
    const narrow = (r: ModelRoute) => {
      if (r.name !== 'seat') expectTypeOf(r).toEqualTypeOf<KeyRoute>();
      else expectTypeOf(r.countsSpend).toEqualTypeOf<false>();
    };
    narrow(fakeKeyRoute());
  });
});

const rec = (seq: number, over: Partial<UsageRecord> = {}): UsageRecord => ({
  runId: RUN,
  stepId: STEP,
  seq,
  model: MODEL,
  provider: null,
  status: 200,
  input: 1000,
  output: 100,
  cacheRead: 0,
  cacheWrite: 0,
  ...over,
});

describe('FakeMeter', () => {
  const meter = (mode: 'count' | 'usage', maxBudgetUsd = 1, callCap = 4) =>
    new FakeMeter({ mode, prices: PRICES, commit: COMMIT, steps: { [STEP]: { runId: RUN, maxBudgetUsd, callCap } } });

  it('count mode: refuses at the call cap and ends the step; calls hold no dollars', async () => {
    const m = meter('count', 1, 2);
    for (let i = 1; i <= 2; i += 1) {
      const a = await m.admit(STEP);
      expect(a).toEqual({ ok: true, seq: i });
      await m.record(rec(i, { model: null, input: null, output: null, cacheRead: null, cacheWrite: null }));
    }
    expect(await m.admit(STEP)).toEqual({ ok: false, reason: 'call-cap' });
    expect(m.ended).toEqual([{ stepId: STEP, reason: 'call-cap' }]);
    expect(m.spentMicros(STEP)).toBe(0n);
  });

  it('usage mode: refuses once the stored sum reaches maxBudgetUsd; prices each call once', async () => {
    const m = meter('usage', 0.003);
    const a = await m.admit(STEP);
    if (!a.ok) throw new Error('refused');
    await m.record(rec(a.seq));
    expect(m.spentMicros(STEP)).toBe(priceCall(rec(1), PRICES, 'usage', COMMIT).micros);
    expect(m.spentMicros(STEP)).toBe(3000n);
    expect(await m.admit(STEP)).toEqual({ ok: false, reason: 'run-cap' });
  });

  it('a fifth open call waits (open-calls) and does not end the step', async () => {
    const m = meter('count', 1, 10);
    for (let i = 0; i < 4; i += 1) expect((await m.admit(STEP)).ok).toBe(true);
    expect(await m.admit(STEP)).toEqual({ ok: false, reason: 'open-calls' });
    expect(m.ended).toEqual([]);
  });

  it('a replayed record counts once; close prices admitted-never-recorded calls at maxCallUsd', async () => {
    const m = meter('usage', 100);
    await m.admit(STEP);
    await m.admit(STEP);
    await m.record(rec(1));
    await m.record(rec(1, { input: 0, output: 0 }));
    await m.close(STEP);
    expect(m.callsOf(STEP).map((c) => c.price.micros)).toEqual([3000n, toMicros(3.28)]);
  });

  it('a drift record ends the step; a meter that is down throws', async () => {
    const m = meter('usage', 100);
    await m.admit(STEP);
    await m.record(rec(1, { drift: true }));
    expect(m.ended).toEqual([{ stepId: STEP, reason: 'drift' }]);
    m.down = true;
    await expect(m.admit(STEP)).rejects.toThrow();
  });
});

describe('FakeProxy (v0.7)', () => {
  it('refuses a model rule with a seat listener, a rule with no binding, and a rule without its secret', async () => {
    const proxy = new FakeProxy();
    const route = fakeKeyRoute();
    const { model: rule } = await route.prepare({ runId: RUN, modelId: MODEL });
    const binding = {
      meter: new FakeMeter({ mode: 'count', prices: PRICES, commit: COMMIT, steps: {} }),
      route,
      runId: RUN,
      stepId: STEP,
    };
    const base = { runId: RUN, sandbox: { mirrors: [], tunnels: [], open: false, inject: [] }, seat: null };
    const rules = async (p: Promise<unknown>) =>
      ((await p.catch((e: unknown) => e)) as { refusals: { rule: string }[] }).refusals.map((r) => r.rule);
    expect(await rules(proxy.start({ ...base, model: rule }, { [rule.secretRef]: goodKey }))).toEqual([
      EGRESS_PLAN_RULES.modelUnbound,
    ]);
    expect(
      await rules(
        proxy.start(
          { ...base, seat: { passThrough: ['x.example'] }, model: rule },
          { [rule.secretRef]: goodKey },
          binding,
        ),
      ),
    ).toEqual([EGRESS_PLAN_RULES.modelWithSeat]);
    expect(await rules(proxy.start({ ...base, model: rule }, {}, binding))).toEqual([EGRESS_PLAN_RULES.missingSecret]);
    const h = await proxy.start({ ...base, model: rule }, { [rule.secretRef]: goodKey }, binding);
    expect(proxy.starts.at(-1)?.model).toEqual({ route: 'anthropic-api', runId: RUN, stepId: STEP });
    expect(JSON.stringify(proxy.starts)).not.toContain(goodKey);
    // Request V7-6 #3: a renewal names only secrets the proxy holds; names are kept, never values.
    await proxy.renew(h, { [rule.secretRef]: `${goodKey}0` });
    expect(proxy.renewals).toEqual([{ id: h.id, secretNames: [rule.secretRef] }]);
    expect(await rules(proxy.renew(h, { other: 'x' }))).toEqual([EGRESS_PLAN_RULES.missingSecret]);
    expect(await rules(proxy.renew(h, { [rule.secretRef]: 'a\nb' }))).toEqual([EGRESS_PLAN_RULES.missingSecret]);
    expect(JSON.stringify(proxy.renewals)).not.toContain(goodKey);
    await proxy.stop(h);
    expect(await rules(proxy.renew(h, { [rule.secretRef]: goodKey }))).toEqual([EGRESS_PLAN_RULES.missingSecret]);
  });
});

describe('fake-claude model-loop (v0.7)', () => {
  let server: Server | null = null;
  let dir = '';
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('calls the model until refused, then reports the scripted cost', async () => {
    let calls = 0;
    const seen: string[] = [];
    server = createServer((req, res) => {
      calls += 1;
      seen.push(`${req.method} ${req.url} ${req.headers['x-api-key']}`);
      req.resume();
      res.writeHead(calls <= 3 ? 200 : 403, { 'content-type': 'application/json' }).end('{}');
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    dir = mkdtempSync(join(tmpdir(), 'asf-v07-'));
    const answers = join(dir, 'answers.jsonl');
    const h = new FakeHarness();
    const script: FakeClaudeScript = { behaviour: 'model-loop', cost: 1.25, loop: { answersFile: answers } };
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        h.binPath,
        ['-p', '--model', MODEL, '--tools', 'Edit'],
        {
          cwd: dir,
          env: {
            PATH: '/usr/local/bin:/usr/bin:/bin',
            ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
            ANTHROPIC_API_KEY: FAKE_KEY_PLACEHOLDER,
            [FAKE_CLAUDE_ENV]: JSON.stringify(script),
          },
        },
        (err, out) => (err ? reject(err) : resolve(out)),
      );
      child.stdin?.end();
    });
    expect(calls).toBe(4);
    expect(seen[0]).toBe(`POST /v1/messages ${FAKE_KEY_PLACEHOLDER}`);
    expect(
      readFileSync(answers, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).status),
    ).toEqual([200, 200, 200, 403]);
    expect(h.parseResult(stdout).reportedCostUsd).toBe(1.25);
  });
});
