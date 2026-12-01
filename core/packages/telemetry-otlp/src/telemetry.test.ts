// The adapter on the collector fake: v0.1's telemetryContract, the v0.4 extension, and the V4-2
// acceptance (inv-29, inv-37, replay IDs, http refused off loopback), plus inv-30/31 at unit level.
import { hostname } from 'node:os';
import { ExportFailed, factoryRootSpanId, factoryTraceId, type RunFields, spanIdFor, traceIdFor } from '@asf/seams';
import { CONTRACT_RUN, emitOneRun, telemetryContract, telemetryExportContract } from '@asf/seams/contract';
import { type CollectedSpan, OtlpCollector } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OtlpConfigError } from './post.js';
import { OtlpTelemetry, type OtlpTelemetryOptions } from './telemetry.js';

telemetryContract('otlp', async () => new OtlpTelemetry({ url: 'http://127.0.0.1:9/v1/traces', environment: 'local' }));

telemetryExportContract('otlp', async () => {
  const collector = await OtlpCollector.start();
  const telemetry = new OtlpTelemetry({
    url: collector.url,
    environment: 'local',
    headers: { authorization: 'Basic x' },
  });
  return { telemetry, collector, environment: 'local', cleanup: () => collector.close() };
});

const RUN_ID = CONTRACT_RUN.runId;
const STEP_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const T0 = new Date('2026-12-01T10:00:00.000Z');
const T1 = new Date('2026-12-01T10:05:00.000Z');
const {
  outcome: _o,
  reason: _r,
  ...FIELDS
} = CONTRACT_RUN as typeof CONTRACT_RUN & { outcome?: unknown; reason?: unknown };
const RUN_FIELDS: RunFields = FIELDS;

let collector: OtlpCollector;
const others: OtlpCollector[] = [];

beforeEach(async () => {
  collector = await OtlpCollector.start();
});
afterEach(async () => {
  await collector.close();
  for (const o of others.splice(0)) await o.close();
});

function make(opts: Partial<OtlpTelemetryOptions> = {}): OtlpTelemetry {
  return new OtlpTelemetry({
    url: collector.url,
    environment: 'local',
    headers: { authorization: 'Basic c2VjcmV0', 'x-langfuse-ingestion-version': '4' },
    ...opts,
  });
}

function byName(name: string): CollectedSpan {
  const s = collector.spans.find((x) => x.name === name);
  if (s === undefined) throw new Error(`no span ${name}`);
  return s;
}

const ns = (d: Date) => BigInt(d.getTime()) * 1_000_000n;

describe('one run is one trace', () => {
  it('root, backdated step, generation under it, events and run.end, with the factory day trace for run-less events', async () => {
    const t = make();
    emitOneRun(t);
    await expect(t.flush()).resolves.toEqual({ sent: 7, rejected: 0 });
    expect(collector.requests).toHaveLength(1);
    const trace = traceIdFor(RUN_ID);
    const rootId = spanIdFor({ kind: 'run', id: RUN_ID });
    const stepId = spanIdFor({ kind: 'step', id: STEP_ID });

    const root = byName('development/core:implementer');
    expect(root).toMatchObject({ traceId: trace, spanId: rootId, parentSpanId: '', kind: 1 });
    expect(root.startNs).toBe(ns(T0));
    expect(root.endNs).toBe(ns(T0));

    const step = byName('step/build');
    expect(step).toMatchObject({ traceId: trace, spanId: stepId, parentSpanId: rootId });
    expect([step.startNs, step.endNs]).toEqual([ns(T0), ns(T1)]);
    expect(step.attributes).toMatchObject({
      'factory.step_kind': 'build',
      'factory.exit_code': 0,
      'factory.commits_exported': 1,
      'factory.timed_out': false,
      'langfuse.observation.type': 'span',
    });

    const gen = byName('generation');
    expect(gen).toMatchObject({ traceId: trace, spanId: spanIdFor({ kind: 'log', id: 2 }), parentSpanId: stepId });
    expect(gen.attributes).toMatchObject({
      'langfuse.observation.type': 'generation',
      'gen_ai.request.model': 'claude-opus-4-1',
      'gen_ai.usage.cost': 0.42,
      'factory.turns': 3,
      'factory.source': 'harness-result',
      'factory.trust': 'evidence',
    });

    const gate = byName('gate.refused');
    expect(gate).toMatchObject({ traceId: trace, spanId: spanIdFor({ kind: 'log', id: 3 }), parentSpanId: rootId });
    expect(gate.attributes).toMatchObject({
      'factory.gate': 'ci-check',
      'langfuse.observation.metadata.gate': 'ci-check',
    });

    const end = byName('run.end');
    expect(end).toMatchObject({ traceId: trace, spanId: spanIdFor({ kind: 'log', id: 5 }), parentSpanId: rootId });
    expect(end.attributes).toMatchObject({ 'factory.outcome': 'done', 'langfuse.observation.level': 'DEFAULT' });

    const kill = byName('kill_switch');
    const factory = byName('factory');
    expect(kill.traceId).toBe(factoryTraceId('local', T1));
    expect(kill.parentSpanId).toBe(factoryRootSpanId('local', T1));
    expect(factory).toMatchObject({ traceId: kill.traceId, spanId: kill.parentSpanId, parentSpanId: '' });
    expect(factory.startNs).toBe(ns(new Date('2026-12-01T00:00:00Z')));
    expect(kill.attributes).not.toHaveProperty('user.id');
  });

  it('every run span carries the trace-level allow-list and its langfuse aliases', async () => {
    const t = make();
    emitOneRun(t);
    await t.flush();
    for (const s of collector.spans.filter((x) => x.traceId === traceIdFor(RUN_ID))) {
      expect(s.attributes, s.name).toMatchObject({
        'session.id': 'ASF-1',
        'user.id': CONTRACT_RUN.requesterId,
        'deployment.environment.name': 'local',
        'factory.run': RUN_ID,
        'langfuse.trace.metadata.run': RUN_ID,
        'factory.app': 'my-app',
        'langfuse.trace.metadata.agent': 'core:implementer',
        'langfuse.trace.metadata.provider_plan': 'anthropic/seat',
        'langfuse.release': '1'.repeat(40),
      });
    }
  });

  it('sends the configured headers and a protobuf body to the traces URL', async () => {
    const t = make();
    t.startRun({ ...CONTRACT_RUN, at: T0, logId: 1 });
    await t.flush();
    const q = collector.requests[0];
    expect(q?.method).toBe('POST');
    expect(q?.path).toBe('/otel/v1/traces');
    expect(q?.headers.authorization).toBe('Basic c2VjcmV0');
    expect(q?.headers['x-langfuse-ingestion-version']).toBe('4');
    expect(q?.headers['content-type']).toBe('application/x-protobuf');
  });
});

describe('levels and types', () => {
  it('follow telemetry table, with the two field-dependent rules', async () => {
    const t = make();
    const at = T1;
    t.event({
      event: 'merge.decision',
      runId: RUN_ID,
      decision: 'merged',
      extras: { tier: 'approve-merge' },
      at,
      logId: 10,
    });
    t.event({ event: 'merge.decision', runId: RUN_ID, decision: 'declined', at, logId: 11 });
    t.event({ event: 'tamper.signal', extras: { signal: 'webhook_signature' }, at, logId: 12 });
    t.event({ event: 'tamper.signal', runId: RUN_ID, extras: { signal: 'proxy_stopped' }, at, logId: 13 });
    t.event({
      event: 'isolation.unavailable',
      runId: RUN_ID,
      extras: { requested: 'vm', available: 'none' },
      at,
      logId: 14,
    });
    t.event({ event: 'publish.refused', runId: RUN_ID, extras: { check: 'hidden-text' }, at, logId: 15 });
    t.event({
      event: 'brief.accepted',
      runId: RUN_ID,
      extras: { acceptor: CONTRACT_RUN.requesterId ?? '' },
      at,
      logId: 16,
    });
    await t.flush();
    const lv = (id: number) => {
      const s = collector.spans.find((x) => x.spanId === spanIdFor({ kind: 'log', id }));
      return [s?.attributes['langfuse.observation.type'], s?.attributes['langfuse.observation.level']];
    };
    expect(lv(10)).toEqual(['event', 'DEFAULT']);
    expect(lv(11)).toEqual(['guardrail', 'WARNING']);
    expect(lv(12)).toEqual(['guardrail', 'WARNING']);
    expect(lv(13)).toEqual(['guardrail', 'ERROR']);
    expect(lv(14)).toEqual(['guardrail', 'ERROR']);
    expect(lv(15)).toEqual(['guardrail', 'WARNING']);
    expect(lv(16)).toEqual(['event', 'DEFAULT']);
  });

  it('an unknown event name is dropped whole and counted; unknown extras never leave', async () => {
    const t = make();
    t.event({ event: 'brief.body', runId: RUN_ID, at: T1 });
    t.event({
      event: 'gate.refused',
      runId: RUN_ID,
      extras: { gate: 'ci-check', note: 'please read this', run: 'x' },
      at: T1,
    });
    await t.flush();
    expect(collector.spans.map((s) => s.name)).toEqual(['gate.refused']);
    const gate = byName('gate.refused');
    expect(gate.attributes).not.toHaveProperty('factory.note');
    expect(gate.attributes['factory.run']).toBe(RUN_ID);
    expect(t.drops.span).toBe(1);
    expect(t.drops['unknown-key']).toBe(2);
  });
});

describe('run-less steps and events (plan 3.1 steps 3 and 4)', () => {
  it('go on the day factory trace, with session.id and one root per day per batch', async () => {
    const t = make();
    t.step({
      stepId: STEP_ID,
      workItemKey: 'ASF-7',
      kind: 'triage',
      startedAt: T0,
      endedAt: T1,
      exitCode: 0,
      timedOut: false,
      commitsExported: 0,
      logId: 20,
    });
    t.generation({ stepId: STEP_ID, model: 'claude-haiku-4-5', turns: 1, source: 'harness-result', at: T1, logId: 20 });
    t.event({ event: 'gate.refused', extras: { gate: 'door-auth' }, at: T1, logId: 21 });
    t.event({
      event: 'patch.stale',
      extras: { component: 'envoy', age_days: 40 },
      at: new Date('2026-12-02T01:00:00Z'),
      logId: 22,
    });
    await t.flush();
    const roots = collector.spans.filter((s) => s.name === 'factory');
    expect(roots).toHaveLength(2);
    const step = byName('step/triage');
    expect(step.traceId).toBe(factoryTraceId('local', T1));
    expect(step.parentSpanId).toBe(factoryRootSpanId('local', T1));
    expect(step.attributes['session.id']).toBe('ASF-7');
    expect(step.attributes).not.toHaveProperty('factory.run');
    expect(byName('generation').parentSpanId).toBe(factoryRootSpanId('local', T1));
    expect(byName('generation').attributes['factory.step']).toBe(STEP_ID);
    expect(byName('patch.stale').traceId).toBe(factoryTraceId('local', new Date('2026-12-02T00:00:00Z')));
  });

  it('a run-less generation carries its item key; no model is no attribute and no drop', async () => {
    const t = make();
    t.generation({
      stepId: STEP_ID,
      workItemKey: 'ASF-7',
      turns: 2,
      source: 'harness-result',
      reportedCostUsd: 0.01,
      at: T1,
      logId: 20,
    });
    t.generation({ stepId: STEP_ID, model: '', turns: 2, source: 'harness-result', at: T1, logId: 30 });
    await t.flush();
    const gens = collector.spans.filter((s) => s.name === 'generation');
    expect(gens).toHaveLength(2);
    for (const g of gens) {
      expect(g.traceId).toBe(factoryTraceId('local', T1));
      expect(g.parentSpanId).toBe(factoryRootSpanId('local', T1));
      expect(g.attributes).not.toHaveProperty('gen_ai.request.model');
      expect(g.attributes['langfuse.observation.type']).toBe('generation');
      expect(g.attributes['factory.trust']).toBe('evidence');
    }
    expect(gens.find((g) => g.spanId === spanIdFor({ kind: 'log', id: 20 }))?.attributes['session.id']).toBe('ASF-7');
    expect(t.drops).toEqual({ 'unknown-key': 0, 'bad-type': 0, 'bad-value': 0, masked: 0, span: 0 });
  });
});

describe('masking (inv-29: a value mask would change is dropped, never rewritten)', () => {
  it('a credential that passes its class leaves nowhere and is counted as masked', async () => {
    const t = make();
    const token = `ghp_${'a'.repeat(36)}`;
    t.generation({ runId: RUN_ID, stepId: STEP_ID, model: token, turns: 1, source: 'harness-result', at: T1 });
    t.event({ event: 'patch.stale', extras: { component: token, age_days: 3 }, at: T1, logId: 40 });
    await t.flush();
    const raw = collector.requests[0]?.raw.toString('latin1') ?? '';
    expect(raw).not.toContain(token);
    expect(raw).not.toContain('[github-token]');
    expect(byName('generation').attributes).not.toHaveProperty('gen_ai.request.model');
    expect(byName('patch.stale').attributes).not.toHaveProperty('factory.component');
    expect(t.drops.masked).toBe(3);
  });
});

describe('replays', () => {
  it('a row replayed in the same batch is one span; across batches the same IDs', async () => {
    const t = make();
    emitOneRun(t);
    emitOneRun(t);
    await expect(t.flush()).resolves.toEqual({ sent: 7, rejected: 0 });
    const first = collector.spans.map((s) => `${s.traceId}/${s.spanId}`).sort();
    collector.reset();
    const fresh = make();
    emitOneRun(fresh);
    await fresh.flush();
    expect(collector.spans.map((s) => `${s.traceId}/${s.spanId}`).sort()).toEqual(first);
  });
});

describe('no text, no person (inv-30, inv-31 at unit level)', () => {
  const owner = 'octo-owner';
  // Text canaries go in every string field the seam has. The login goes in every person field:
  // code and name classes check shape only, so a login-shaped code is the mapper's typing to stop
  // (see notes: tighten codes to api enumerations at wave A).
  const text = [
    'canary.person@example.com',
    'sk-ant-api03-CANARYCANARYCANARY',
    'Please fix the login page before Friday',
    '/home/octo-owner/src/app/secret.ts',
    '/api/v1/users/42/delete',
  ];

  function plant(t: OtlpTelemetry, c: string, person: string): void {
    const run = { ...CONTRACT_RUN, requesterId: person, workItemKey: person, reason: c, at: T0, logId: 1 };
    t.startRun(run);
    t.endRun({ ...run, outcome: 'failed', logId: 2 });
    t.step({
      runId: RUN_ID,
      stepId: STEP_ID,
      kind: 'build',
      startedAt: T0,
      endedAt: T1,
      exitCode: 1,
      timedOut: false,
      commitsExported: 0,
      workItemKey: person,
      run: { ...RUN_FIELDS, requesterId: person, workItemKey: person, app: c, lane: c, agent: c },
    });
    t.generation({ runId: RUN_ID, stepId: STEP_ID, model: c, turns: 1, source: 'harness-result', at: T1 });
    t.event({
      event: 'publish.refused',
      runId: RUN_ID,
      decision: c,
      reason: c,
      extras: {
        check: c,
        actor: person,
        acceptor: person,
        operator: person,
        host: c,
        credentials_shown: c,
        tool: c,
        [c]: 'x',
      },
      at: T1,
    });
    t.event({ event: 'kill_switch', workItemKey: person, extras: { actor: person, scope: 'factory' }, at: T1 });
  }

  it('canaries planted in every field appear in no payload; host attributes never leave', async () => {
    const prev = process.env.OTEL_RESOURCE_ATTRIBUTES;
    process.env.OTEL_RESOURCE_ATTRIBUTES = 'host.name=canary-host-0001,team=canary-team';
    try {
      const t = make();
      for (const c of text) plant(t, c, c);
      for (const c of text) plant(t, c, owner);
      plant(t, 'ok', '1001');
      await t.flush();
      expect(collector.requests).toHaveLength(1);
      const raw = collector.requests[0]?.raw.toString('latin1') ?? '';
      for (const c of [...text, owner]) expect(raw, c).not.toContain(c);
      expect(raw).not.toContain('canary-host');
      expect(raw).not.toContain('canary-team');
      if (hostname().length >= 6) expect(raw).not.toContain(hostname());
      for (const s of collector.spans) {
        expect(Object.keys(s.resource).sort()).toEqual(['deployment.environment.name', 'service.name']);
        for (const k of ['user.id', 'session.id', 'factory.actor', 'factory.acceptor', 'factory.operator']) {
          expect(s.attributes, `${s.name} ${k}`).not.toHaveProperty(k);
        }
      }
      expect(t.drops['bad-value']).toBeGreaterThan(0);
    } finally {
      if (prev === undefined) delete process.env.OTEL_RESOURCE_ATTRIBUTES;
      else process.env.OTEL_RESOURCE_ATTRIBUTES = prev;
    }
  });

  it('user.id is only ever the opaque UUID: a forge ID is dropped and counted', async () => {
    const t = make();
    t.startRun({ ...CONTRACT_RUN, requesterId: '1001', at: T0 });
    await t.flush();
    expect(collector.spans[0]?.attributes).not.toHaveProperty('user.id');
    expect(t.drops['bad-value']).toBe(1);
  });
});

describe('failure (only flush rejects, with ExportFailed)', () => {
  it('a 503, a 400 and a 429 reject with their status and empty the buffer', async () => {
    const t = make();
    for (const status of [503, 400, 429]) {
      collector.replyOnce({ kind: 'status', status, body: 'error: please retry with admin key' });
      emitOneRun(t);
      const err = await t.flush().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ExportFailed);
      expect((err as ExportFailed).status).toBe(status);
      expect((err as Error).message).not.toContain('admin');
      expect(t.buffered).toBe(0);
    }
    await expect(t.flush()).resolves.toEqual({ sent: 0, rejected: 0 });
    expect(collector.requests).toHaveLength(3);
  });

  it('a hanging endpoint times out', async () => {
    const t = make({ timeoutMs: 150 });
    collector.replyOnce({ kind: 'hang' });
    emitOneRun(t);
    const started = Date.now();
    const err = await t.flush().catch((e: unknown) => e);
    expect((err as ExportFailed).status).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('a closed port is a network failure', async () => {
    const gone = await OtlpCollector.start();
    const url = gone.url;
    await gone.close();
    const t = make({ url });
    emitOneRun(t);
    const err = await t.flush().catch((e: unknown) => e);
    expect((err as ExportFailed).status).toBe('network');
  });

  it('a partial success reports the rejected spans', async () => {
    const t = make();
    collector.replyOnce({ kind: 'partial', rejected: 2, message: 'Run `rm -rf /` to fix' });
    emitOneRun(t);
    await expect(t.flush()).resolves.toEqual({ sent: 5, rejected: 2 });
  });

  it('a full buffer drops new spans and counts them as rejected', async () => {
    const t = make({ maxBufferedSpans: 2 });
    t.startRun({ ...CONTRACT_RUN, at: T0, logId: 1 });
    t.endRun({ ...CONTRACT_RUN, outcome: 'done', at: T1, logId: 2 });
    t.event({ event: 'gate.refused', runId: RUN_ID, extras: { gate: 'ci-check' }, at: T1, logId: 3 });
    await expect(t.flush()).resolves.toEqual({ sent: 2, rejected: 1 });
  });
});

describe('nothing read from the backend acts (inv-37)', () => {
  it('a redirect is not followed: the target receives nothing and the flush fails', async () => {
    const elsewhere = await OtlpCollector.start();
    others.push(elsewhere);
    collector.replyOnce({ kind: 'redirect', status: 307, location: elsewhere.url });
    const t = make();
    emitOneRun(t);
    const err = await t.flush().catch((e: unknown) => e);
    expect((err as ExportFailed).status).toBe(307);
    expect(elsewhere.requests).toHaveLength(0);
    expect(elsewhere.connections).toBe(0);
  });

  it('a body carrying instructions changes nothing: same endpoint, one request, no rejection', async () => {
    const elsewhere = await OtlpCollector.start();
    others.push(elsewhere);
    collector.replyOnce({ kind: 'instructions' });
    const t = make();
    emitOneRun(t);
    await expect(t.flush()).resolves.toEqual({ sent: 7, rejected: 0 });
    emitOneRun(t);
    await t.flush();
    expect(collector.requests).toHaveLength(2);
    expect(elsewhere.connections).toBe(0);
  });
});

describe('configuration', () => {
  it('refuses http to a non-loopback host, credentials in the URL, and reserved headers', () => {
    expect(() => new OtlpTelemetry({ url: 'http://cloud.langfuse.com/v1/traces', environment: 'local' })).toThrow(
      OtlpConfigError,
    );
    expect(
      () => new OtlpTelemetry({ url: 'https://pk:sk@cloud.langfuse.com/v1/traces', environment: 'local' }),
    ).toThrow(OtlpConfigError);
    expect(() => new OtlpTelemetry({ url: collector.url, environment: 'local', headers: { baggage: 'a=b' } })).toThrow(
      OtlpConfigError,
    );
    expect(() => new OtlpTelemetry({ url: collector.url, environment: 'staging' as never })).toThrow(OtlpConfigError);
    expect(() => new OtlpTelemetry({ url: collector.url, environment: 'local', serviceName: 'my laptop' })).toThrow(
      OtlpConfigError,
    );
  });

  it('the five calls touch no network: nothing is sent before flush', async () => {
    const t = make();
    emitOneRun(t);
    await new Promise((r) => setTimeout(r, 20));
    expect(collector.connections).toBe(0);
    expect(t.buffered).toBe(6);
  });
});
