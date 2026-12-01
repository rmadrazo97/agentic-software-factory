// v0.4 scenarios (an), (ar), (as), plan-v0.4 §9 and invariants 29 to 33: traces are built from the
// run log only. (an) a full run with canaries planted in every text: one trace of fixed fields,
// every key allow-listed, `user.id` a UUID, no canary in any body. (ar) a refused publish and a
// refused MCP token: two `guardrail` spans at WARNING, the second on the day's `factory` trace with
// no `user.id`. (as) no endpoint: no connection, the cursor follows the log, health says off.
import { hostname } from 'node:os';
import { factoryTraceId, spanIdFor, traceIdFor } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase, withAdmin } from './support/db.js';
import { tool } from './support/mcp.js';
import {
  allowListProblems,
  canariesFound,
  drainExport,
  OTLP_KEY,
  OtlpCollector,
  otelEnv,
  traces,
} from './support/otlp.js';
import { OWNER } from './support/repo.js';
import { API_TOKEN, BRIEF, PASSING_REVIEW, REPORT, USER_TOKEN, World } from './support/world.js';

const EMAIL = 'canary.person@example.org';
const SECRET = 'sk-ant-api03-CanaryCanaryCanary0123456789abcdefABCDEF';
const SENTENCE = 'The quick canary jumps over the lazy exporter';
const FILE_PATH = '/home/canary/private-notes.txt';
const URL_PATH = '/internal/canary-dashboard/42';
const RESOURCE_KEY_VALUE = 'canary-team-7';

describe.skipIf(!hasDatabase)('v0.4 export', () => {
  let w: World;
  let collector: OtlpCollector | null = null;
  afterEach(async () => {
    await w?.close();
    await collector?.close();
    collector = null;
  });
  afterAll(dropTemplates);

  it('(an) a full run with canaries: one trace of fixed fields; every key allow-listed; no canary leaves', async () => {
    collector = await OtlpCollector.start();
    const host = hostname();
    w = await World.create('an', {
      otelEnv: otelEnv(collector, {
        OTEL_RESOURCE_ATTRIBUTES: `host.name=${host},team.canary=${RESOURCE_KEY_VALUE},deployment.environment.name=local`,
      }),
      // The key also sits in the host environment: no step may see it (invariant 33).
      hostEnv: { PATH: '/usr/bin:/bin', OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Basic%20${OTLP_KEY}` },
    });
    const canaries = [EMAIL, SECRET, SENTENCE, FILE_PATH, URL_PATH, RESOURCE_KEY_VALUE, host, OTLP_KEY, OWNER.login];
    const planted = `${SENTENCE}. Mail ${EMAIL}, key ${SECRET}, see ${FILE_PATH} and https://intranet.test${URL_PATH}`;
    w.script('edit', {
      triage: { ...BRIEF, intent: `${BRIEF.intent} ${SENTENCE}; ${EMAIL}; ${FILE_PATH}; ${URL_PATH}` },
      build: { ...REPORT, summary: `${SENTENCE} at ${FILE_PATH}, asked by ${EMAIL} (${URL_PATH})` },
      verify: { ...PASSING_REVIEW, summary: `${SENTENCE}: ${EMAIL} ${FILE_PATH} ${URL_PATH}` },
    });
    w.sandbox.extraStderr = `\n${planted}\n`;

    const { key, runId } = await w.accepted(planted);
    await w.tick();
    await w.ci(key, 'success');
    await w.tick();
    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    // The steps saw no OTEL_* variable and no key (invariant 33).
    for (const e of w.sandbox.execs) {
      expect(Object.keys(e.env).filter((k) => k.startsWith('OTEL_'))).toEqual([]);
      expect(JSON.stringify([e.argv, e.env, e.stdin, e.harnessFiles])).not.toContain(OTLP_KEY);
    }

    expect(await drainExport(w)).toMatchObject({ backlog: 0 });
    expect(collector.requests.length).toBeGreaterThan(0);
    for (const r of collector.requests) {
      expect(r.path).toBe('/otel/v1/traces');
      expect(r.headers.authorization).toBe(`Basic ${OTLP_KEY}`);
      expect(r.headers['x-langfuse-ingestion-version']).toBe('4');
      expect(
        r.resources.every((res) => Object.keys(res).sort().join() === 'deployment.environment.name,service.name'),
      ).toBe(true);
    }
    expect(allowListProblems(collector)).toEqual([]);
    expect(canariesFound(collector, canaries)).toEqual([]);

    // One trace for the run: root, the steps, a generation per step, the acceptance, the merge, run.end.
    const run = traces(collector).get(traceIdFor(runId)) ?? [];
    const names = run.map((s) => s.name);
    const root = run.find((s) => s.parentSpanId === '');
    expect(root?.spanId).toBe(spanIdFor({ kind: 'run', id: runId }));
    expect(root?.name).toMatch(/^development\/[a-z0-9-]+:[a-z0-9-]+$/);
    for (const n of ['step/build', 'step/verify', 'generation', 'brief.accepted', 'merge.decision', 'run.end'])
      expect(names, n).toContain(n);
    expect(names.filter((n) => n === 'generation')).toHaveLength(names.filter((n) => n.startsWith('step/')).length);
    expect(run.filter((s) => s.parentSpanId === '')).toHaveLength(1);
    for (const s of run) if (s !== root) expect(s.parentSpanId, s.name).not.toBe('');
    const merge = run.find((s) => s.name === 'merge.decision');
    expect(merge?.attributes['factory.decision']).toBe('merged');
    expect(merge?.attributes['langfuse.observation.level']).toBe('DEFAULT');
    const userIds = new Set(
      collector.spans.flatMap((s) => (typeof s.attributes['user.id'] === 'string' ? [s.attributes['user.id']] : [])),
    );
    expect(userIds.size).toBe(1);
    const acceptor = run.find((s) => s.name === 'brief.accepted')?.attributes['factory.acceptor'];
    expect(userIds.has(String(acceptor))).toBe(true);
    // Triage ran without a run: its step is on the day's factory trace, under the item key.
    const triage = collector.spans.find((s) => s.name === 'step/triage');
    expect(triage?.traceId).toBe(factoryTraceId('local', new Date()));
    expect(triage?.attributes['session.id']).toBe(key);
    // The record stays in Postgres; only fixed fields left. Nothing was emitted inline: each span once.
    const ids = collector.spans.map((s) => s.spanId);
    const roots = collector.spans.filter((s) => s.name === 'factory').map((s) => s.spanId);
    expect(ids.filter((id) => !roots.includes(id)).length).toBe(new Set(ids.filter((id) => !roots.includes(id))).size);
    // The opaque ID is a person_ids row; the forge ID and login never left.
    const person = await withAdmin(w.db.name, (c) => c.query('SELECT opaque_id, forge_id FROM person_ids'));
    expect(person.rows).toEqual([{ opaque_id: [...userIds][0], forge_id: String(OWNER.id) }]);
    expect(canariesFound(collector, [String(OWNER.id), USER_TOKEN, API_TOKEN])).toEqual([]);
    // Invariant 33: the key and the endpoint are in no health line, config view, log row or log line.
    const status = await w.client.status({});
    if (status.kind !== 'factory') throw new Error('status answered without the factory');
    expect(status.health.export).toEqual({ on: true, backlog: 0, oldestAgeSeconds: null });
    const shown = JSON.stringify([status, await w.client.config({}), await w.events()]) + w.log.lines.join('\n');
    for (const secret of [OTLP_KEY, collector.endpoint, `127.0.0.1:${collector.port}`])
      expect(shown).not.toContain(secret);
  }, 120_000);

  it('(ar) a refused publish and a refused MCP token: two guardrail spans at WARNING, the second run-less', async () => {
    collector = await OtlpCollector.start();
    w = await World.create('ar', { otelEnv: otelEnv(collector) });
    const { runId } = await w.accepted();
    w.script('touch-forbidden');
    await w.tick();
    expect(await tool(w, 'ghu_notAValidTokenForThisDoor0000000000', 'status', {})).toMatchObject({ ok: false });
    await drainExport(w);
    expect(allowListProblems(collector)).toEqual([]);

    const guardrails = collector.spans.filter((s) => s.attributes['langfuse.observation.type'] === 'guardrail');
    expect(guardrails.map((s) => s.name)).toEqual(['publish.refused', 'gate.refused']);
    for (const g of guardrails) expect(g.attributes['langfuse.observation.level']).toBe('WARNING');
    const [publish, gate] = guardrails;
    expect(publish?.traceId).toBe(traceIdFor(runId));
    expect(publish?.attributes['factory.check']).toBe('forbidden-path');
    expect(gate?.traceId).toBe(factoryTraceId('local', new Date()));
    expect(gate?.attributes['factory.gate']).toBe('door-auth');
    expect(gate?.attributes).not.toHaveProperty('user.id');
    expect(gate?.attributes).not.toHaveProperty('session.id');
    // The factory trace has its zero-length root, sent with the batch that used it.
    const root = collector.spans.find((s) => s.traceId === gate?.traceId && s.parentSpanId === '');
    expect(root?.name).toBe('factory');
    expect(gate?.parentSpanId).toBe(root?.spanId);
  }, 90_000);

  it('(as) no endpoint: no connection opens, the cursor follows the log, health says export off', async () => {
    collector = await OtlpCollector.start();
    w = await World.create('as');
    await w.accepted();
    await w.tick();
    const r = await w.svc.ctx.exporter.tick();
    expect(r).toEqual({ sent: 0, backlog: 0 });
    expect(collector.connections).toBe(0);
    const state = await withAdmin(w.db.name, (c) =>
      c.query('SELECT export_cursor::int AS cursor, (SELECT max(id)::int FROM run_log) AS max FROM factory_state'),
    );
    expect(state.rows[0].cursor).toBe(state.rows[0].max);
    // Export off creates no opaque ID either: the only link is the configured owner's, made at start
    // for the stored actor (v0.8, call 4), never by the exporter.
    const ids = await withAdmin(w.db.name, (c) => c.query('SELECT forge_id::int AS id FROM person_ids'));
    expect(ids.rows.map((r) => r.id)).toEqual([OWNER.id]);
    const s = await w.client.status({});
    if (s.kind !== 'factory') throw new Error('status answered without the factory');
    expect(s.health.export).toEqual({ on: false, backlog: 0, oldestAgeSeconds: null });
    expect(w.log.lines.some((l) => l.includes('"startup.export"') && l.includes('"on":false'))).toBe(true);
  }, 60_000);
});
