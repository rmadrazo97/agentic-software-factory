// V7-9 acceptance (plan-v0.7 §8): one `generation` per priced call, from the proxy's ledger rows,
// with model, token counts and stored dollars only; count mode one per model and step, marked
// evidence; an export failure blocks no call. On the collector fake, as v0.4's tests.
import {
  ATTRIBUTE_ALLOW_LIST,
  ExportFailed,
  factoryRootSpanId,
  factoryTraceId,
  type RunFields,
  spanIdFor,
  traceIdFor,
} from '@asf/seams';
import { CONTRACT_RUN } from '@asf/seams/contract';
import { type CollectedSpan, OtlpCollector } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenerationInput } from './spans.js';
import { OtlpTelemetry, type OtlpTelemetryOptions } from './telemetry.js';

const RUN_ID = CONTRACT_RUN.runId;
const STEP_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const STEP_2 = '9b2d3c4e-1f0a-4b6c-8d7e-0a1b2c3d4e5f';
const T1 = new Date('2026-12-01T10:05:00.000Z');
const T2 = new Date('2026-12-01T10:06:00.000Z');
const {
  outcome: _o,
  reason: _r,
  ...FIELDS
} = CONTRACT_RUN as typeof CONTRACT_RUN & { outcome?: unknown; reason?: unknown };
const RUN: RunFields = FIELDS;
const MODEL = 'claude-sonnet-4-5';
const HELPER = 'claude-haiku-4-5';

let collector: OtlpCollector;
beforeEach(async () => {
  collector = await OtlpCollector.start();
});
afterEach(async () => {
  await collector.close();
});

function make(opts: Partial<OtlpTelemetryOptions> = {}): OtlpTelemetry {
  return new OtlpTelemetry({ url: collector.url, environment: 'local', ...opts });
}

/** One `model_calls` row as the service would pass it (request V7-9): `turns` is the seam's required field. */
function call(seq: number, over: Partial<GenerationInput> = {}): GenerationInput {
  return {
    runId: RUN_ID,
    run: RUN,
    stepId: STEP_ID,
    seq,
    model: MODEL,
    turns: 1,
    source: 'proxy',
    priced: true,
    inputTokens: 1200 + seq,
    outputTokens: 300,
    cacheReadTokens: 50,
    cacheWriteTokens: 0,
    costUsd: 0.0081,
    at: T1,
    ...over,
  };
}

const gens = (): CollectedSpan[] => collector.spans.filter((s) => s.name === 'generation');
const callSpan = (stepId: string, seq: number) => spanIdFor({ kind: 'anon', id: `call:${stepId}:${seq}` });

describe('usage mode: one generation per priced call', () => {
  it('each call is its own span under its step, with model, the four counts and the stored dollars', async () => {
    const t = make();
    for (const seq of [0, 1, 2]) t.generation(call(seq));
    t.generation(call(3, { model: HELPER, costUsd: 0.0004, inputTokens: 90, outputTokens: 12 }));
    await expect(t.flush()).resolves.toEqual({ sent: 4, rejected: 0 });
    const out = gens();
    expect(out).toHaveLength(4);
    expect(new Set(out.map((g) => g.spanId))).toEqual(new Set([0, 1, 2, 3].map((n) => callSpan(STEP_ID, n))));
    for (const g of out) {
      expect(g.traceId).toBe(traceIdFor(RUN_ID));
      expect(g.parentSpanId).toBe(spanIdFor({ kind: 'step', id: STEP_ID }));
      expect([g.startNs, g.endNs]).toEqual([BigInt(T1.getTime()) * 1_000_000n, BigInt(T1.getTime()) * 1_000_000n]);
    }
    const first = out.find((g) => g.spanId === callSpan(STEP_ID, 1));
    expect(first?.attributes).toMatchObject({
      'langfuse.observation.type': 'generation',
      'gen_ai.request.model': MODEL,
      'gen_ai.usage.input_tokens': 1201,
      'gen_ai.usage.output_tokens': 300,
      'gen_ai.usage.cache_read_input_tokens': 50,
      'gen_ai.usage.cache_creation_input_tokens': 0,
      'gen_ai.usage.cost': 0.0081,
      'factory.source': 'proxy',
      'factory.priced': true,
      'factory.trust': 'truth',
      'factory.step': STEP_ID,
      'langfuse.observation.metadata.priced': true,
      'factory.run': RUN_ID,
    });
    expect(out.find((g) => g.spanId === callSpan(STEP_ID, 3))?.attributes['gen_ai.request.model']).toBe(HELPER);
    expect(t.drops).toEqual({ 'unknown-key': 0, 'bad-type': 0, 'bad-value': 0, masked: 0, span: 0 });
  });

  it('every attribute is on the allow-list; no turns and no harness figure ride on a proxy span', async () => {
    const t = make();
    t.generation(call(0, { reportedCostUsd: 0, turns: 40 }));
    await t.flush();
    const [g] = gens();
    for (const k of Object.keys(g?.attributes ?? {})) expect(Object.hasOwn(ATTRIBUTE_ALLOW_LIST, k), k).toBe(true);
    expect(g?.attributes).not.toHaveProperty('factory.turns');
    // The ledger's dollars, never the sandbox's $0 claim (inv-58's export side).
    expect(g?.attributes['gen_ai.usage.cost']).toBe(0.0081);
  });

  it('a replayed row is the same span: once per batch, and the same IDs across batches', async () => {
    const t = make();
    t.generation(call(0));
    t.generation(call(0));
    t.generation(call(1));
    await expect(t.flush()).resolves.toEqual({ sent: 2, rejected: 0 });
    const first = gens().map((g) => g.spanId);
    t.generation(call(0));
    t.generation(call(1));
    await t.flush();
    expect(gens().map((g) => g.spanId)).toEqual([...first, ...first]);
  });

  it('the same seq in another step is another call', async () => {
    const t = make();
    t.generation(call(0));
    t.generation(call(0, { stepId: STEP_2 }));
    await t.flush();
    expect(gens().map((g) => g.parentSpanId)).toEqual([
      spanIdFor({ kind: 'step', id: STEP_ID }),
      spanIdFor({ kind: 'step', id: STEP_2 }),
    ]);
    expect(new Set(gens().map((g) => g.spanId)).size).toBe(2);
  });

  it('a lost count leaves as priced false and evidence, at the charge the ledger stored, with no counts', async () => {
    const t = make();
    t.generation({
      runId: RUN_ID,
      run: RUN,
      stepId: STEP_ID,
      seq: 4,
      model: MODEL,
      turns: 1,
      source: 'proxy',
      priced: false,
      costUsd: 2.5,
      at: T1,
    });
    await t.flush();
    const [g] = gens();
    expect(g?.attributes).toMatchObject({
      'factory.priced': false,
      'factory.trust': 'evidence',
      'gen_ai.usage.cost': 2.5,
    });
    for (const k of ['input', 'output', 'cache_read_input', 'cache_creation_input']) {
      expect(g?.attributes).not.toHaveProperty(`gen_ai.usage.${k}_tokens`);
    }
  });

  it('priced absent is not priced: truth is never assumed', async () => {
    const t = make();
    const { priced: _p, ...rest } = call(0);
    t.generation(rest);
    await t.flush();
    expect(gens()[0]?.attributes).toMatchObject({ 'factory.priced': false, 'factory.trust': 'evidence' });
  });

  it('a proxy generation without its seq is dropped whole and counted', async () => {
    const t = make();
    const { seq: _s, ...noSeq } = call(0);
    t.generation(noSeq);
    t.generation(call(-1));
    t.generation(call(1.5));
    expect(t.buffered).toBe(0);
    expect(t.drops.span).toBe(3);
  });

  it('a triage call (no run) goes on the day factory trace with its item key, and counts in the export', async () => {
    const t = make();
    t.generation({
      stepId: STEP_ID,
      workItemKey: 'ASF-9',
      seq: 0,
      model: MODEL,
      turns: 1,
      source: 'proxy',
      priced: true,
      inputTokens: 10,
      outputTokens: 2,
      costUsd: 0.0001,
      at: T2,
    });
    await t.flush();
    const [g] = gens();
    expect(g?.traceId).toBe(factoryTraceId('local', T2));
    expect(g?.parentSpanId).toBe(factoryRootSpanId('local', T2));
    expect(g?.attributes).toMatchObject({ 'session.id': 'ASF-9', 'factory.priced': true });
    expect(g?.attributes).not.toHaveProperty('factory.run');
  });

  it('a model outside the model class is dropped and counted, never sent (an OpenRouter slug today)', async () => {
    const t = make();
    t.generation(call(0, { model: 'anthropic/claude-sonnet-4.5' }));
    t.generation(call(1, { model: null as unknown as string }));
    await t.flush();
    for (const g of gens()) expect(g.attributes).not.toHaveProperty('gen_ai.request.model');
    expect(t.drops['bad-value']).toBe(1);
  });
});

describe('count mode: one per model and step, marked evidence', () => {
  it('the harness-result generation is per step, never priced, never truth, with the reported figure', async () => {
    const t = make();
    const step = (stepId: string, logId: number) =>
      t.generation({
        runId: RUN_ID,
        run: RUN,
        stepId,
        model: MODEL,
        turns: 6,
        source: 'harness-result',
        reportedCostUsd: 0.37,
        at: T1,
        logId,
      });
    step(STEP_ID, 11);
    step(STEP_ID, 11); // the step.ended row replayed: the same span
    step(STEP_2, 12);
    await expect(t.flush()).resolves.toEqual({ sent: 2, rejected: 0 });
    expect(gens().map((g) => g.parentSpanId)).toEqual([
      spanIdFor({ kind: 'step', id: STEP_ID }),
      spanIdFor({ kind: 'step', id: STEP_2 }),
    ]);
    for (const g of gens()) {
      expect(g.attributes).toMatchObject({
        'gen_ai.request.model': MODEL,
        'gen_ai.usage.cost': 0.37,
        'factory.turns': 6,
        'factory.source': 'harness-result',
        'factory.priced': false,
        'factory.trust': 'evidence',
      });
    }
  });

  it('a harness result can never mark itself priced or present per-call fields', async () => {
    const t = make();
    t.generation({
      runId: RUN_ID,
      stepId: STEP_ID,
      model: MODEL,
      turns: 2,
      source: 'harness-result',
      priced: true,
      seq: 3,
      costUsd: 9,
      reportedCostUsd: 0.1,
      at: T1,
      logId: 13,
    });
    await t.flush();
    const [g] = gens();
    expect(g?.spanId).toBe(spanIdFor({ kind: 'log', id: 13 }));
    expect(g?.attributes).toMatchObject({
      'factory.priced': false,
      'factory.trust': 'evidence',
      'gen_ai.usage.cost': 0.1,
    });
  });
});

describe('no prompt or answer text leaves (inv-29, inv-30)', () => {
  it('text planted beside and inside a call reaches no payload', async () => {
    const canaries = [
      'CANARY-PROMPT Please refactor the billing module',
      'CANARY-ANSWER Here is the diff you asked for',
      'sk-ant-api03-CANARYKEYCANARYKEY',
    ];
    const t = make();
    canaries.forEach((c, i) => {
      const planted = {
        ...call(i, { model: c }),
        prompt: c,
        answer: c,
        messages: [{ role: 'user', content: c }],
        body: c,
        provider: c,
      };
      t.generation(planted as GenerationInput);
    });
    await t.flush();
    const raw = collector.requests[0]?.raw.toString('latin1') ?? '';
    expect(raw.length).toBeGreaterThan(0);
    for (const c of canaries) expect(raw, c).not.toContain(c);
    expect(raw).not.toContain('CANARY');
    expect(gens()).toHaveLength(3);
  });
});

describe('an export failure blocks no call', () => {
  it('generation never throws or waits, before, during and after a failing flush; later calls still leave', async () => {
    const gone = await OtlpCollector.start();
    const url = gone.url;
    await gone.close();
    let fetches = 0;
    const failing: typeof fetch = async (...args) => {
      fetches += 1;
      return fetch(...args);
    };
    const t = make({ url, fetch: failing });
    for (let i = 0; i < 50; i++) expect(t.generation(call(i))).toBeUndefined();
    expect(fetches).toBe(0); // recording a call opens no connection
    const pending = t.flush();
    // While the export is in flight and failing, calls are still taken at once.
    for (let i = 50; i < 60; i++) expect(t.generation(call(i))).toBeUndefined();
    const err = await pending.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExportFailed);
    expect(t.buffered).toBe(10);
    // A malformed call is a counted drop, never a throw.
    const hostile = {
      get stepId(): string {
        throw new Error('boom');
      },
      source: 'proxy',
    };
    expect(() => t.generation(hostile as unknown as GenerationInput)).not.toThrow();
    expect(t.drops.span).toBe(1);
  });

  it('after a failed flush the next one sends the calls recorded since', async () => {
    const t = make();
    collector.replyOnce({ kind: 'status', status: 503, body: 'down' });
    t.generation(call(0));
    await expect(t.flush()).rejects.toBeInstanceOf(ExportFailed);
    t.generation(call(1));
    await expect(t.flush()).resolves.toEqual({ sent: 1, rejected: 0 });
    const last = collector.requests.at(-1)?.spans.filter((s) => s.name === 'generation') ?? [];
    expect(last.map((g) => g.spanId)).toEqual([callSpan(STEP_ID, 1)]);
  });
});
