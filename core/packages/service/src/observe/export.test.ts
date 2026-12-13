// V4-6 acceptance (plan-v0.4 §8): on `RecordingTelemetry`, a test per `EXPORT_MAP` entry, the
// parent rules (which IDs each call carries, so the adapter places the span), the cursor's failure
// rules end to end through the tick, and invariant 32 with a throwing seam.
import {
  EXPORT_MAP,
  type ExportBatch,
  type ExportRow,
  type ExportRunColumns,
  type ExportStepColumns,
  type LogEntryInput,
  type LogEventName,
  type ModelCall,
  type RunLogEntry,
  type StoreQueries,
} from '@asf/api';
import { FakeClock, RecordingTelemetry } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { createExporter, EXPORT_TICK_MS, type ExporterContext } from './export.js';
import { EXPORT_BACKOFF_MAX_MS } from './export-cursor.js';

const OWNER = 4_242_001;
const STRANGER = 7_373_002;
const OWNER_UUID = '6f1c2d3e-4b5a-4c6d-8e7f-a0b1c2d3e4f5';
const RUN = '11111111-2222-4333-8444-555555555555';
const STEP = '99999999-8888-4777-8666-555555555555';
const ITEM = '00000000-0000-4000-8000-0000000000aa';
const AT = new Date('2026-12-01T10:00:00.000Z');
const SHA_A = 'a'.repeat(40);
const SHA_F = 'f'.repeat(40);

const RUN_COLS: ExportRunColumns = {
  runId: RUN,
  workItemKey: 'ASF-12',
  app: 'shop',
  agent: 'core:build',
  lane: 'development',
  trigger: 'request',
  harnessType: 'claude-code',
  route: 'seat',
  modelId: 'claude-run-model',
  appCommit: SHA_A,
  factoryCommit: SHA_F,
  requesterForgeId: OWNER,
};

let nextId = 1;
type RowOpts = Partial<Omit<RunLogEntry, 'event' | 'data'>> & {
  run?: ExportRunColumns | null;
  step?: ExportStepColumns | null;
  key?: string | null;
};
function row(event: LogEventName, data: Record<string, unknown>, o: RowOpts = {}): ExportRow {
  const run = o.run === undefined ? RUN_COLS : o.run;
  const entry = {
    id: o.id ?? nextId++,
    at: o.at ?? AT,
    event,
    data,
    decision: o.decision ?? 'ok',
    reason: o.reason ?? null,
    actor: o.actor ?? 'service',
    workItemId: ITEM,
    runId: o.runId !== undefined ? o.runId : run === null ? null : run.runId,
    stepId: o.stepId ?? null,
  } as RunLogEntry;
  return { entry, workItemKey: o.key !== undefined ? o.key : (run?.workItemKey ?? null), run, step: o.step ?? null };
}

/** The store queries the exporter uses, over an in-memory log. */
class FakeExportStore {
  rows: ExportRow[] = [];
  cursor = 0;
  busy = false;
  failBatch = false;
  readonly appended: LogEntryInput[] = [];
  readonly opaqueCalls: number[] = [];
  batches = 0;

  async exportBatch({ limit }: { limit: number }): Promise<ExportBatch> {
    this.batches += 1;
    if (this.failBatch) throw new Error('connection terminated: postgres://secret@db');
    if (this.busy) return { kind: 'busy' };
    const bound = this.rows.reduce((m, r) => Math.max(m, r.entry.id), this.cursor);
    const rows = this.rows.filter((r) => r.entry.id > this.cursor).slice(0, limit);
    const full = rows.length === limit;
    return { kind: 'batch', cursor: this.cursor, upTo: full ? (rows.at(-1)?.entry.id ?? bound) : bound, rows };
  }
  async advanceExportCursor(to: number): Promise<number> {
    this.cursor = Math.max(this.cursor, to);
    return this.cursor;
  }
  async exportBacklog() {
    const above = this.rows.filter((r) => r.entry.id > this.cursor);
    return { cursor: this.cursor, rows: above.length, oldestAt: above[0]?.entry.at ?? null };
  }
  async opaqueId({ forgeId, ownerId }: { forgeId: number; ownerId: number }) {
    this.opaqueCalls.push(forgeId);
    return forgeId === ownerId ? { id: OWNER_UUID, created: false } : null;
  }
  async appendLog(e: LogEntryInput): Promise<number> {
    this.appended.push(e);
    return 0;
  }
  /** v0.7: the stored calls, and the steps whose calls were read. */
  modelCalls: ModelCall[] = [];
  readonly callsRead: string[] = [];
  async modelCallsOf(stepId: string): Promise<ModelCall[]> {
    this.callsRead.push(stepId);
    return this.modelCalls.filter((c) => c.stepId === stepId);
  }
}

function setup(
  o: {
    enabled?: boolean;
    tickMs?: number;
    batchRows?: number;
    runnerModel?: string | null;
    /** v0.7: the applied map's plan (default `seat`) and whether the deployment is in usage mode. */
    plan?: 'seat' | 'api';
    usage?: boolean;
  } = {},
) {
  const store = new FakeExportStore();
  const telemetry = new RecordingTelemetry();
  const clock = new FakeClock(AT);
  const logged: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
  const runner = o.runnerModel === undefined ? 'claude-runner-model' : o.runnerModel;
  const cfg = {
    policy: { ceilings: { models: runner === null ? [] : ['standard'] } },
    runner: { model: 'standard' },
    models: { provider: 'anthropic', plan: o.plan ?? 'seat', tiers: { standard: runner ?? 'x' } },
  };
  const ctx = {
    config: {
      owner: { login: 'owner-login-canary', id: OWNER },
      environment: 'local',
      telemetry: { enabled: o.enabled ?? true, environment: 'pilot' },
      deploy: { meter: { usage: { anthropic: o.usage === true } } },
    },
    store: store as unknown as StoreQueries,
    telemetry,
    clock,
    factory: { current: () => cfg },
    log: {
      info: (event: string, fields?: Record<string, unknown>) => logged.push({ level: 'info', event, fields }),
      warn: (event: string, fields?: Record<string, unknown>) => logged.push({ level: 'warn', event, fields }),
      error: (event: string, fields?: Record<string, unknown>) => logged.push({ level: 'error', event, fields }),
    },
  } as unknown as ExporterContext;
  const exporter = createExporter(ctx, { tickMs: o.tickMs ?? EXPORT_TICK_MS, batchRows: o.batchRows });
  return { store, telemetry, clock, logged, exporter, ctx };
}

/** Runs one tick over `rows` and returns the seam calls. */
async function exportRows(rows: ExportRow[], o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o);
  s.store.rows = rows;
  const r = await s.exporter.tick();
  return { ...s, result: r, calls: s.telemetry.calls };
}

const EXPECTED_RUN_FIELDS = {
  runId: RUN,
  workItemKey: 'ASF-12',
  app: 'shop',
  agent: 'core:build',
  lane: 'development',
  trigger: 'request',
  harness: 'claude-code',
  providerPlan: 'anthropic/seat',
  appCommit: SHA_A,
  factoryCommit: SHA_F,
  requesterId: OWNER_UUID,
  environment: 'pilot',
};

type Exported = { [E in LogEventName]: (typeof EXPORT_MAP)[E] extends null ? never : E }[LogEventName];

/** One case per exported event: `satisfies` fails to compile when `EXPORT_MAP` gains an entry. */
const PER_ENTRY = {
  'request.refused': async () => {
    const { calls } = await exportRows([
      row(
        'request.refused',
        { requesterId: STRANGER, check: 'not-owner' },
        { run: null, key: null, decision: 'refused' },
      ),
    ]);
    expect(calls).toEqual([
      {
        kind: 'event',
        a: { event: 'gate.refused', decision: 'refused', extras: { gate: 'not-owner' }, at: AT, logId: 1 },
      },
    ]);
  },
  'brief.accepted': async () => {
    const { calls } = await exportRows([
      row('brief.accepted', { briefId: ITEM, version: 2, sha256: 'b'.repeat(64), acceptorId: OWNER }, { id: 5 }),
    ]);
    expect(calls).toEqual([
      {
        kind: 'event',
        a: {
          event: 'brief.accepted',
          runId: RUN,
          decision: 'ok',
          extras: { acceptor: OWNER_UUID },
          at: AT,
          logId: 5,
          run: EXPECTED_RUN_FIELDS,
        },
      },
    ]);
  },
  'brief.refused': async () => {
    const { calls } = await exportRows([
      row('brief.refused', { check: 'stale-version' }, { run: null, key: 'ASF-3', decision: 'refused' }),
    ]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'gate.refused', extras: { gate: 'stale-version' }, workItemKey: 'ASF-3' } },
    ]);
    expect(calls[0]?.a).not.toHaveProperty('runId');
  },
  'run.created': async () => {
    const { calls } = await exportRows([row('run.created', { trigger: 'request', briefId: ITEM }, { id: 9 })]);
    expect(calls).toEqual([{ kind: 'startRun', a: { ...EXPECTED_RUN_FIELDS, at: AT, logId: 9 } }]);
  },
  'run.transition': async () => {
    const { calls } = await exportRows([
      row('run.transition', { from: 'queued', to: 'running', waitKind: null }, { id: 1 }),
      row('run.transition', { from: 'running', to: 'waiting', waitKind: 'review' }, { id: 2 }),
      row('run.transition', { from: 'running', to: 'failed', waitKind: null }, { id: 3, reason: 'limit' }),
    ]);
    expect(calls).toEqual([
      { kind: 'endRun', a: { ...EXPECTED_RUN_FIELDS, outcome: 'failed', reason: 'limit', at: AT, logId: 3 } },
    ]);
  },
  'run.start_refused': async () => {
    const { calls } = await exportRows([
      row(
        'run.start_refused',
        { check: 'sandbox-refused', rules: [] },
        { id: 1, decision: 'refused', reason: 'sandbox' },
      ),
      row('run.start_refused', { check: 'paused', rules: [] }, { id: 2, decision: 'refused' }),
    ]);
    expect(calls).toMatchObject([
      {
        kind: 'event',
        a: { event: 'isolation.unavailable', reason: 'sandbox', extras: { requested: 'vm', available: 'none' } },
      },
      { kind: 'event', a: { event: 'gate.refused', extras: { gate: 'paused' }, runId: RUN } },
    ]);
  },
  'step.ended': async () => {
    const started = new Date(AT.getTime() - 60_000);
    const end = { state: 'ok', exitCode: 0, timedOut: false, permissionDenials: 0, errorCode: null, wallMs: 60_000 };
    const { calls } = await exportRows([
      row(
        'step.ended',
        { ...end, kind: 'build', turns: 7, reportedCostUsd: 0.42 },
        {
          id: 4,
          stepId: STEP,
          step: { stepId: STEP, kind: 'build', startedAt: started, endedAt: AT, commitSha: SHA_A },
        },
      ),
    ]);
    expect(calls).toEqual([
      {
        kind: 'step',
        a: {
          runId: RUN,
          run: EXPECTED_RUN_FIELDS,
          stepId: STEP,
          kind: 'build',
          startedAt: started,
          endedAt: AT,
          exitCode: 0,
          timedOut: false,
          commitsExported: 1,
          logId: 4,
        },
      },
      {
        kind: 'generation',
        a: {
          runId: RUN,
          run: EXPECTED_RUN_FIELDS,
          stepId: STEP,
          model: 'claude-run-model',
          turns: 7,
          reportedCostUsd: 0.42,
          source: 'harness-result',
          at: AT,
          logId: 4,
        },
      },
    ]);
  },
  'publish.refused': async () => {
    const { calls } = await exportRows([
      row('publish.refused', { check: 'forbidden-path', paths: 3 }, { decision: 'refused', stepId: STEP }),
    ]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'publish.refused', extras: { check: 'forbidden-path' }, runId: RUN, stepId: STEP } },
    ]);
  },
  'merge.decision': async () => {
    const { calls } = await exportRows([
      row('merge.decision', { tier: 'low', merged: true, check: 'merged', mergeSha: 'd'.repeat(40) }, { id: 1 }),
      row('merge.decision', { tier: 'low', merged: false, check: 'not-head', mergeSha: null }, { id: 2 }),
    ]);
    expect(calls.map((c) => c.a)).toMatchObject([
      { event: 'merge.decision', decision: 'merged', extras: { tier: 'low', check: 'merged' } },
      { event: 'merge.decision', decision: 'declined', extras: { tier: 'low', check: 'not-head' } },
    ]);
    // The merge SHA is not an extra of `merge.decision`.
    expect(JSON.stringify(calls)).not.toContain('d'.repeat(40));
  },
  kill_switch: async () => {
    const { calls } = await exportRows([
      row('kill_switch', { scope: 'factory', killLive: true }, { run: null, key: null, actor: `owner:${OWNER}@cli` }),
      row('kill_switch', { scope: 'run', killLive: false }, { actor: `forge:${STRANGER}` }),
    ]);
    expect(calls.map((c) => c.a)).toMatchObject([
      { event: 'kill_switch', extras: { scope: 'factory', actor: OWNER_UUID } },
      { event: 'kill_switch', extras: { scope: 'run' }, runId: RUN },
    ]);
    expect(calls[1]?.a).toHaveProperty('extras', { scope: 'run' });
  },
  'door.auth': async () => {
    const { calls } = await exportRows([
      row('door.auth', { door: 'mcp', outcome: 'bad-token' }, { run: null, key: null, decision: 'refused', id: 1 }),
      row('door.auth', { door: 'mcp', outcome: 'ok' }, { run: null, key: null, id: 2 }),
      // Review M1: a coalesced row carries how many refusals it stands for.
      row(
        'door.auth',
        { door: 'mcp', outcome: 'no-token', count: 4096 },
        { run: null, key: null, decision: 'refused', id: 3 },
      ),
    ]);
    expect(calls).toEqual([
      {
        kind: 'event',
        a: { event: 'gate.refused', decision: 'refused', extras: { gate: 'door-auth' }, at: AT, logId: 1 },
      },
      {
        kind: 'event',
        a: { event: 'gate.refused', decision: 'refused', extras: { gate: 'door-auth', count: 4096 }, at: AT, logId: 3 },
      },
    ]);
  },
  // v0.5 §5 (V5-0): a cap hit is a guardrail span with its cap, and nothing else of the raise.
  'raise.cap_hit': async () => {
    const { calls } = await exportRows([row('raise.cap_hit', { cap: 'per-day' }, { decision: 'refused' })]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'raise.cap_hit', decision: 'refused', extras: { cap: 'per-day' }, runId: RUN } },
    ]);
    expect(calls[0]?.a).toHaveProperty('extras', { cap: 'per-day' });
  },
  // v0.6 §5 (V6-0): a denial is a guardrail with its masked host, port and class; the reaper and a
  // lost proxy are tamper signals.
  'egress.denied': async () => {
    const { calls } = await exportRows([
      row('egress.denied', { host: 'evil.example.com', port: 443, internal: false }, { decision: 'refused' }),
    ]);
    expect(calls).toMatchObject([
      {
        kind: 'event',
        a: {
          event: 'egress.denied',
          decision: 'refused',
          extras: { host: 'evil.example.com', port: 443, internal: false },
          runId: RUN,
        },
      },
    ]);
  },
  'sandbox.reaped': async () => {
    const { calls } = await exportRows([row('sandbox.reaped', { kind: 'proxy' }, { decision: 'info' })]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'tamper.signal', extras: { signal: 'orphan', component: 'proxy' } } },
    ]);
  },
  'proxy.lost': async () => {
    const { calls } = await exportRows([row('proxy.lost', {}, { decision: 'failed' })]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'tamper.signal', extras: { signal: 'proxy_stopped' } } },
    ]);
  },
  // v0.7 (V7-0): a lease leaves with its class and host; the SDS name stays in the run log.
  'credential.issued': async () => {
    const { calls } = await exportRows([
      row('credential.issued', { name: 'model-key', host: 'api.anthropic.com' }, { decision: 'info' }),
    ]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'credential.issued', extras: { class: 'model-key', host: 'api.anthropic.com' } } },
    ]);
  },
  // v0.8 (V8-11): both leave on the day's `factory` trace; a host session as the bare event (no
  // account class, PAM service or PID), `patch.stale` with its component and age.
  'operator.access': async () => {
    const at = '2026-12-01T10:00:00Z';
    const { calls } = await exportRows([
      row(
        'operator.access',
        { kind: 'open', at, account: 'root', service: 'sshd', session: 4242 },
        { run: null, key: null, decision: 'info' },
      ),
    ]);
    expect(calls).toMatchObject([{ kind: 'event', a: { event: 'operator.access', extras: {} } }]);
    expect(JSON.stringify(calls)).not.toMatch(/"root"|sshd|4242/);
  },
  'patch.stale': async () => {
    const { calls } = await exportRows([
      row('patch.stale', { component: 'image', ageDays: 15 }, { run: null, key: null, decision: 'info' }),
    ]);
    expect(calls).toMatchObject([
      { kind: 'event', a: { event: 'patch.stale', extras: { component: 'image', age_days: 15 } } },
    ]);
  },
} satisfies Record<Exported, () => Promise<void>>;

describe('the mapper: one case per EXPORT_MAP entry', () => {
  for (const [event, run] of Object.entries(PER_ENTRY)) it(event, run);

  it('every other event sends nothing', async () => {
    const silent = (Object.keys(EXPORT_MAP) as LogEventName[]).filter((e) => EXPORT_MAP[e] === null);
    expect(silent.length).toBeGreaterThan(30);
    const { calls, store } = await exportRows(silent.map((e) => row(e, {})));
    expect(calls).toEqual([]);
    expect(store.cursor).toBe(store.rows.at(-1)?.entry.id);
  });
});

describe('the mapper: steps and places', () => {
  const end = { state: 'ok', exitCode: 0, timedOut: false, permissionDenials: 0, errorCode: null, wallMs: 5_000 };

  it('a run-less step (triage) goes by item key, with the Runner model, and no run fields', async () => {
    const { calls } = await exportRows([
      row(
        'step.ended',
        { ...end, kind: 'triage', turns: 2, reportedCostUsd: null },
        { run: null, key: 'ASF-8', stepId: STEP },
      ),
    ]);
    expect(calls).toEqual([
      {
        kind: 'step',
        a: {
          workItemKey: 'ASF-8',
          stepId: STEP,
          kind: 'triage',
          startedAt: new Date(AT.getTime() - 5_000),
          endedAt: AT,
          exitCode: 0,
          timedOut: false,
          commitsExported: 0,
          logId: expect.any(Number),
        },
      },
      {
        kind: 'generation',
        a: {
          workItemKey: 'ASF-8',
          stepId: STEP,
          model: 'claude-runner-model',
          turns: 2,
          source: 'harness-result',
          at: AT,
          logId: expect.any(Number),
        },
      },
    ]);
  });

  // v0.7 (request V7-9 §2): per-call generations from `model_calls` in usage mode, no double count.
  const call = (seq: number, over: Partial<ModelCall> = {}): ModelCall => ({
    runId: RUN,
    stepId: STEP,
    seq,
    model: 'claude-run-model',
    provider: 'anthropic-canary-provider',
    status: 200,
    input: 100,
    output: 20,
    cacheRead: 5,
    cacheWrite: null,
    micros: 1_234_567n,
    priced: true,
    priceRef: `${'c'.repeat(40)}:claude-run-model`,
    drift: false,
    at: new Date(AT.getTime() - 1_000 * (10 - seq)),
    ...over,
  });
  const usageRun = { ...RUN_COLS, route: 'anthropic-api' as const, meterMode: 'usage' as const };

  it('usage mode: one proxy generation per stored call; the harness result carries no dollars', async () => {
    const s = setup({ plan: 'api', usage: true });
    s.store.modelCalls = [call(1), call(2, { priced: false, input: null, output: null, cacheRead: null, model: null })];
    s.store.rows = [
      row('step.ended', { ...end, kind: 'build', turns: 4, reportedCostUsd: 9.99 }, { run: usageRun, stepId: STEP }),
    ];
    await s.exporter.tick();
    const gens = s.telemetry.calls.filter((c) => c.kind === 'generation').map((c) => c.a);
    expect(gens).toHaveLength(3);
    expect(gens[0]).toMatchObject({ source: 'harness-result', turns: 4 });
    expect(gens[0]).not.toHaveProperty('reportedCostUsd');
    expect(gens[1]).toEqual({
      runId: RUN,
      run: expect.objectContaining({ runId: RUN, providerPlan: 'anthropic/anthropic-api' }),
      stepId: STEP,
      seq: 1,
      model: 'claude-run-model',
      turns: 1,
      source: 'proxy',
      priced: true,
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 5,
      costUsd: 1.234567,
      at: call(1).at,
    });
    expect(gens[2]).toEqual(expect.objectContaining({ seq: 2, priced: false, costUsd: 1.234567 }));
    expect(gens[2]).not.toHaveProperty('model');
    expect(gens[2]).not.toHaveProperty('inputTokens');
    // The ledger's dollars once: nothing but the proxy generations carries a cost.
    const total = gens.reduce((m, g) => m + (g.costUsd ?? 0) + (g.reportedCostUsd ?? 0), 0);
    expect(total).toBeCloseTo(2.469134, 6);
    // Never the provider, the price reference or the status.
    const text = JSON.stringify(gens);
    for (const never of ['anthropic-canary-provider', 'c'.repeat(40), 'status']) expect(text).not.toContain(never);
  });

  it('count mode or seat: no call is read; the harness result keeps its reported figure (evidence)', async () => {
    for (const run of [{ ...RUN_COLS, route: 'anthropic-api' as const, meterMode: 'count' as const }, RUN_COLS]) {
      const s = setup({ plan: 'api' });
      s.store.modelCalls = [call(1)];
      s.store.rows = [
        row('step.ended', { ...end, kind: 'build', turns: 4, reportedCostUsd: 0.42 }, { run, stepId: STEP }),
      ];
      await s.exporter.tick();
      const gens = s.telemetry.calls.filter((c) => c.kind === 'generation').map((c) => c.a);
      expect(gens).toEqual([expect.objectContaining({ source: 'harness-result', reportedCostUsd: 0.42 })]);
      expect(s.store.callsRead).toEqual([]);
    }
  });

  it('a run-less step on a usage-mode key route: its calls by item key; on seat none are read', async () => {
    const s = setup({ plan: 'api', usage: true });
    s.store.modelCalls = [call(1, { runId: null })];
    s.store.rows = [
      row(
        'step.ended',
        { ...end, kind: 'triage', turns: 2, reportedCostUsd: null },
        { run: null, key: 'ASF-8', stepId: STEP },
      ),
    ];
    await s.exporter.tick();
    const gens = s.telemetry.calls.filter((c) => c.kind === 'generation').map((c) => c.a);
    expect(gens.map((g) => [g.source, g.workItemKey, g.runId])).toEqual([
      ['harness-result', 'ASF-8', undefined],
      ['proxy', 'ASF-8', undefined],
    ]);
    const seat = setup({ usage: true });
    seat.store.modelCalls = [call(1, { runId: null })];
    seat.store.rows = [
      row(
        'step.ended',
        { ...end, kind: 'triage', turns: 2, reportedCostUsd: null },
        { run: null, key: 'ASF-8', stepId: STEP },
      ),
    ];
    await seat.exporter.tick();
    expect(seat.store.callsRead).toEqual([]);
  });

  it('no turns, or no model for a run-less step: the step only', async () => {
    const a = await exportRows([
      row('step.ended', { ...end, kind: 'review', turns: null, reportedCostUsd: null }, { stepId: STEP }),
    ]);
    expect(a.calls.map((c) => c.kind)).toEqual(['step']);
    const b = await exportRows(
      [row('step.ended', { ...end, kind: 'triage', turns: 3, reportedCostUsd: null }, { run: null, stepId: STEP })],
      { runnerModel: null },
    );
    expect(b.calls.map((c) => c.kind)).toEqual(['step']);
  });

  it('an undo step has its span by its own kind, and no generation: no model ran', async () => {
    const { calls } = await exportRows([
      row(
        'step.ended',
        { ...end, kind: 'undo', turns: null, reportedCostUsd: null },
        { stepId: STEP, step: { stepId: STEP, kind: 'undo', startedAt: AT, endedAt: AT, commitSha: SHA_A } },
      ),
    ]);
    expect(calls).toMatchObject([{ kind: 'step', a: { stepId: STEP, kind: 'undo', commitsExported: 1 } }]);
  });

  it('commitsExported is 1 only for a build, fix or undo step with a commit', async () => {
    const step = (kind: string, commitSha: string | null) =>
      row(
        'step.ended',
        { ...end, kind, turns: null, reportedCostUsd: null },
        { stepId: STEP, step: { stepId: STEP, kind: kind as 'build', startedAt: AT, endedAt: AT, commitSha } },
      );
    const { calls } = await exportRows([
      step('fix', SHA_A),
      step('undo', SHA_A),
      step('build', null),
      step('undo', null),
      step('review', SHA_A),
    ]);
    expect(calls.map((c) => (c.a as { commitsExported: number }).commitsExported)).toEqual([1, 1, 0, 0, 0]);
  });

  it('parent rules: an event names its step and run, its run only, or its item only', async () => {
    const { calls } = await exportRows([
      row('publish.refused', { check: 'hidden-text', paths: 1 }, { stepId: STEP }),
      row('publish.refused', { check: 'hidden-text', paths: 1 }),
      row('brief.refused', { check: 'not-owner' }, { run: null, key: 'ASF-4' }),
      row('door.auth', { door: 'slack', outcome: 'not-owner' }, { run: null, key: null }),
    ]);
    const places = calls.map((c) => {
      const a = c.a as { runId?: string; stepId?: string; workItemKey?: string; run?: unknown };
      return { runId: a.runId, stepId: a.stepId, workItemKey: a.workItemKey, run: a.run !== undefined };
    });
    expect(places).toEqual([
      { runId: RUN, stepId: STEP, workItemKey: undefined, run: true },
      { runId: RUN, stepId: undefined, workItemKey: undefined, run: true },
      { runId: undefined, stepId: undefined, workItemKey: 'ASF-4', run: false },
      { runId: undefined, stepId: undefined, workItemKey: undefined, run: false },
    ]);
  });

  it('a stranger requester gets no opaque ID; no forge ID or login is ever passed', async () => {
    const { calls, store } = await exportRows([
      row('run.created', { trigger: 'request', briefId: ITEM }, { run: { ...RUN_COLS, requesterForgeId: STRANGER } }),
      row('kill_switch', { scope: 'run', killLive: false }, { actor: `owner:${OWNER}@slack` }),
      row('brief.accepted', { briefId: ITEM, version: 1, sha256: 'c'.repeat(64), acceptorId: STRANGER }),
    ]);
    expect(calls[0]?.a).not.toHaveProperty('requesterId');
    const text = JSON.stringify(calls);
    for (const canary of [String(OWNER), String(STRANGER), 'owner-login-canary', 'owner:', 'forge:']) {
      expect(text).not.toContain(canary);
    }
    // One lookup per forge ID per tick.
    expect(store.opaqueCalls).toEqual([STRANGER, OWNER]);
  });

  it('a replayed row yields identical calls', async () => {
    const rows = [
      row('run.created', { trigger: 'retry', briefId: ITEM }, { id: 31 }),
      row('merge.decision', { tier: 'low', merged: true, check: 'merged', mergeSha: SHA_A }, { id: 32 }),
    ];
    const a = await exportRows(rows);
    const b = await exportRows(rows);
    expect(b.calls).toEqual(a.calls);
  });
});

describe('the tick: cursor and failures', () => {
  const rowsOf = (n: number) =>
    Array.from({ length: n }, (_, i) => row('run.created', { trigger: 'request', briefId: ITEM }, { id: i + 1 }));

  it('success flushes once, moves the cursor to the bound and reports the backlog', async () => {
    const s = setup();
    s.store.rows = rowsOf(3);
    expect(await s.exporter.tick()).toEqual({ sent: 3, backlog: 0 });
    expect(s.telemetry.flushes).toBe(1);
    expect(s.store.cursor).toBe(3);
    expect(s.store.appended).toEqual([]);
  });

  it('reads at most one batch per tick; the rest is backlog', async () => {
    const s = setup({ batchRows: 2 });
    s.store.rows = rowsOf(5);
    expect(await s.exporter.tick()).toEqual({ sent: 2, backlog: 3 });
    expect(s.store.cursor).toBe(2);
    await s.exporter.tick();
    await s.exporter.tick();
    expect(s.store.cursor).toBe(5);
  });

  it('a retryable failure moves nothing, writes export.failed once, and backs off', async () => {
    const s = setup();
    s.store.rows = rowsOf(4);
    for (let i = 0; i < 6; i++) s.telemetry.failNextFlush(503);
    expect(await s.exporter.tick()).toEqual({ sent: 0, backlog: 4 });
    expect(s.store.cursor).toBe(0);
    // Inside the backoff the tick reads nothing.
    const reads = s.store.batches;
    await s.exporter.tick();
    expect(s.store.batches).toBe(reads);
    // The streak continues: the backoff doubles, and no new row is written.
    let waited = 0;
    for (let i = 0; i < 5; i++) {
      const wait = Math.min(EXPORT_TICK_MS * 2 ** i, EXPORT_BACKOFF_MAX_MS);
      s.clock.advance(wait);
      waited += wait;
      await s.exporter.tick();
    }
    expect(s.telemetry.flushes).toBe(6);
    expect(s.store.cursor).toBe(0);
    expect(s.store.appended.map((e) => [e.event, e.data, e.decision, e.actor])).toEqual([
      ['export.failed', { rows: 4, status: 503 }, 'failed', 'service'],
    ]);
    expect(waited).toBeGreaterThan(0);
    // Recovery: silent, and the cursor catches up with the same span IDs.
    s.clock.advance(EXPORT_BACKOFF_MAX_MS);
    expect(await s.exporter.tick()).toEqual({ sent: 4, backlog: 0 });
    expect(s.store.cursor).toBe(4);
    expect(s.store.appended).toHaveLength(1);
    const ids = s.telemetry.calls.map((c) => (c.a as { logId?: number }).logId);
    expect(ids.slice(-4)).toEqual([1, 2, 3, 4]);
  });

  it('a backoff never exceeds 15 minutes', async () => {
    const s = setup();
    s.store.rows = rowsOf(1);
    for (let i = 0; i < 20; i++) s.telemetry.failNextFlush('timeout');
    for (let i = 0; i < 12; i++) {
      await s.exporter.tick();
      s.clock.advance(EXPORT_BACKOFF_MAX_MS);
    }
    expect(s.telemetry.flushes).toBe(12);
  });

  it('a permanent 4xx on a single row counts that row lost and moves the cursor', async () => {
    const s = setup();
    s.store.rows = rowsOf(1);
    s.telemetry.failNextFlush(400);
    await s.exporter.tick();
    expect(s.store.cursor).toBe(1);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 1, status: 400 }]);
  });

  /** The backend decides per flush from the log IDs it was sent; returns the IDs it accepted. */
  function judged(s: ReturnType<typeof setup>, judge: (ids: number[]) => number | null): number[] {
    const original = s.telemetry.flush.bind(s.telemetry);
    const accepted: number[] = [];
    let mark = 0;
    s.telemetry.flush = async () => {
      const ids = s.telemetry.calls.slice(mark).map((c) => (c.a as { logId?: number }).logId ?? 0);
      mark = s.telemetry.calls.length;
      const status = judge(ids);
      if (status === null) accepted.push(...ids);
      else s.telemetry.failNextFlush(status);
      return original();
    };
    return accepted;
  }

  it('review m2: a 400 for one row splits the batch; only that row is lost, the rest are sent', async () => {
    const s = setup();
    s.store.rows = rowsOf(500);
    const BAD = 333;
    const accepted = judged(s, (ids) => (ids.includes(BAD) ? 400 : null));
    await s.exporter.tick();
    expect(s.store.cursor).toBe(500);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 1, status: 400 }]);
    expect(accepted.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 500 }, (_, i) => i + 1).filter((i) => i !== BAD),
    );
    expect(s.logged.filter((l) => l.event === 'export.split').length).toBeGreaterThan(0);
    // The next tick is back to full batches.
    s.store.rows.push(
      ...Array.from({ length: 10 }, (_, i) =>
        row('run.created', { trigger: 'request', briefId: ITEM }, { id: 501 + i }),
      ),
    );
    const before = s.telemetry.flushes;
    await s.exporter.tick();
    expect(s.telemetry.flushes - before).toBe(1);
    expect(s.store.cursor).toBe(510);
  });

  it('review m2: a 413 halves the batch and keeps the smaller size for the tick; nothing is lost', async () => {
    const s = setup();
    s.store.rows = rowsOf(300);
    const sizes: number[] = [];
    const accepted = judged(s, (ids) => {
      sizes.push(ids.length);
      return ids.length > 100 ? 413 : null;
    });
    await s.exporter.tick();
    expect(s.store.cursor).toBe(300);
    expect(s.store.appended).toEqual([]);
    expect(accepted).toHaveLength(300);
    // 300 refused, 150 refused, then 75 at a time: no oscillation back to a refused size.
    expect(sizes).toEqual([300, 150, 75, 75, 75, 75]);
  });

  it('review m2: a single row the backend refuses at any size is the only loss', async () => {
    const s = setup();
    s.store.rows = rowsOf(4);
    const accepted = judged(s, (ids) => (ids.includes(2) ? 413 : null));
    await s.exporter.tick();
    expect(s.store.cursor).toBe(4);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 1, status: 413 }]);
    expect(accepted.sort()).toEqual([1, 3, 4]);
  });

  it('spans rejected in a partial success are counted under status 200', async () => {
    const s = setup();
    s.store.rows = rowsOf(3);
    s.telemetry.rejectNext(2);
    expect(await s.exporter.tick()).toEqual({ sent: 1, backlog: 0 });
    expect(s.store.cursor).toBe(3);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 2, status: 200 }]);
  });

  it('an out-of-range status is logged as network', async () => {
    const s = setup();
    s.store.rows = rowsOf(1);
    s.telemetry.failNextFlush(7000);
    await s.exporter.tick();
    expect(s.store.cursor).toBe(0);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 1, status: 'network' }]);
  });

  it('a writer in flight (busy) skips the tick', async () => {
    const s = setup();
    s.store.rows = rowsOf(2);
    s.store.busy = true;
    expect(await s.exporter.tick()).toEqual({ sent: 0, backlog: 2 });
    expect(s.telemetry.calls).toEqual([]);
    expect(s.telemetry.flushes).toBe(0);
    expect(s.store.cursor).toBe(0);
  });

  it('export off: no seam call, no opaque ID, and the cursor follows the log', async () => {
    const s = setup({ enabled: false });
    s.store.rows = rowsOf(3);
    expect(await s.exporter.tick()).toEqual({ sent: 0, backlog: 0 });
    expect(s.telemetry.calls).toEqual([]);
    expect(s.telemetry.flushes).toBe(0);
    expect(s.store.opaqueCalls).toEqual([]);
    expect(s.store.cursor).toBe(3);
  });

  it('nothing new: no flush, the cursor stays at the bound', async () => {
    const s = setup();
    expect(await s.exporter.tick()).toEqual({ sent: 0, backlog: 0 });
    expect(s.telemetry.flushes).toBe(0);
  });
});

describe('invariant 32: export never touches a run', () => {
  const one = () => [row('run.created', { trigger: 'request', briefId: ITEM }, { id: 1 })];

  it('a throwing seam: the tick resolves, nothing moves, the retry backs off', async () => {
    const s = setup();
    s.store.rows = one();
    s.telemetry.throwOnCall();
    await expect(s.exporter.tick()).resolves.toEqual({ sent: 0, backlog: 1 });
    expect(s.store.cursor).toBe(0);
    expect(s.logged.some((l) => l.level === 'error' && l.event === 'export.adapter_failed')).toBe(true);
    s.telemetry.throwOnCall(false);
    s.clock.advance(EXPORT_TICK_MS);
    await s.exporter.tick();
    expect(s.store.cursor).toBe(1);
  });

  it('a flush that throws something other than ExportFailed retries as network', async () => {
    const s = setup();
    s.store.rows = one();
    s.telemetry.flush = async () => {
      throw new Error('https://user:pw@collector.example/v1/traces');
    };
    await expect(s.exporter.tick()).resolves.toEqual({ sent: 0, backlog: 1 });
    expect(s.store.cursor).toBe(0);
    expect(s.store.appended.map((e) => e.data)).toEqual([{ rows: 1, status: 'network' }]);
  });

  it('a store failure: the tick resolves and logs no message text', async () => {
    const s = setup();
    s.store.failBatch = true;
    await expect(s.exporter.tick()).resolves.toEqual({ sent: 0, backlog: 0 });
    expect(JSON.stringify(s.logged)).not.toContain('postgres://');
    expect(s.logged).toContainEqual({ level: 'error', event: 'export.tick_failed', fields: { error: 'Error' } });
  });

  it('a hanging flush: a second tick shares the first and starts nothing', async () => {
    const s = setup();
    s.store.rows = one();
    let release: (v: { sent: number; rejected: number }) => void = () => {};
    const flushing = new Promise<void>((started) => {
      s.telemetry.flush = () =>
        new Promise((r) => {
          release = r;
          started();
        });
    });
    const a = s.exporter.tick();
    await flushing;
    const b = s.exporter.tick();
    expect(b).toBe(a);
    release({ sent: 1, rejected: 0 });
    await expect(a).resolves.toEqual({ sent: 1, backlog: 0 });
    expect(s.store.batches).toBe(1);
  });
});

// Type check: the exporter takes a slice of the real context.
const _typed: (c: ServiceContext) => unknown = (c) => createExporter(c);
void _typed;
