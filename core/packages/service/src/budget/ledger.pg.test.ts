// inv-58 on Postgres: the ledger over the real store (V7-1). A run's calls, replays and closes
// leave the rows summing to the run row; a triage call lands in the month; the cap refuses on the
// stored sum; a replay under concurrency counts once. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/service test`).
import { briefSha256, type DraftBrief, type StepEnd, type Store, toMicros, type WorkItem } from '@asf/api';
import type { UsageRecord } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, type TestDb } from '../review/testing/db.js';
import { createBudget, type LedgerBudget } from './budget.js';
import { deployConfig, keyConfig, MODEL, RecordingLog } from './testing/world.js';

const DAY = 24 * 60 * 60 * 1000;
const END: StepEnd = {
  state: 'killed',
  exitCode: null,
  timedOut: false,
  turns: null,
  reportedCostUsd: null,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 1000,
};
const SHA = 'c'.repeat(40);
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a health endpoint',
  intent: 'Expose GET /health returning ok.',
  acceptance: ['GET /health returns 200'],
  questions: [],
};

function rec(runId: string | null, stepId: string, seq: number, over: Partial<UsageRecord> = {}): UsageRecord {
  return {
    runId,
    stepId,
    seq,
    model: MODEL,
    provider: null,
    status: 200,
    input: 1000,
    output: 500,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  };
}

describe.skipIf(!baseUrl)('the ledger on Postgres (inv-58)', () => {
  let db: TestDb;
  let store: Store;
  let budget: LedgerBudget;

  beforeAll(async () => {
    db = await freshDatabase('budget');
    store = db.store;
    budget = createBudget({
      store,
      factory: { current: () => keyConfig() },
      config: { deploy: deployConfig(true) },
      log: new RecordingLog(),
      clock: { now: () => new Date() },
    });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function item(): Promise<WorkItem> {
    return store.createWorkItem({
      app: 'my-app',
      requesterId: 4242,
      requesterLogin: 'octo-owner',
      maskedRequestText: 'please add a health endpoint',
      textExpiresAt: new Date(Date.now() + 30 * DAY),
      actor: 'service',
    });
  }

  /** A running key-route run with its meter facts and one running build step. */
  async function keyRunStep(budgetUsd: number): Promise<{ runId: string; stepId: string }> {
    const it = await item();
    const brief = await store.insertDraftBrief({
      workItemId: it.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    const { run } = await store.acceptBrief({
      briefId: brief.id,
      version: brief.version,
      sha256: brief.sha256,
      acceptedBy: 4242,
      at: new Date(),
      run: {
        workItemId: it.id,
        app: it.app,
        lane: 'development',
        agent: 'core:implementer',
        route: 'anthropic-api',
        spendNote: null,
        isolationDelivered: 'vm',
        egressDelivered: 'none',
        harnessType: 'claude-code',
        harnessVersion: '2.1.3',
        modelTier: 'tier/coding-mid',
        modelId: MODEL,
        factoryCommit: SHA,
        appCommit: SHA,
        branch: `factory/${it.key}-r1`,
      },
      actor: 'service',
    });
    await store.setRunMeter(run.id, { meterMode: 'usage', startClass: 'person-accepted', budgetUsd, callCap: null });
    const step = await store.startStep({
      runId: run.id,
      workItemId: it.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    return { runId: run.id, stepId: step.id };
  }

  it('rows sum to the run row over records, replays and a close; the cap reads the stored sum', async () => {
    const { runId, stepId } = await keyRunStep(3);
    const m = budget.meterFor({ runId, stepId });
    const lost = await m.admit(stepId); // admitted, never recorded: close charges it at maxCallUsd
    expect(lost.ok).toBe(true);
    let recorded = 0;
    for (;;) {
      const a = await m.admit(stepId);
      if (!a.ok) {
        expect(a.reason).toBe('run-cap');
        break;
      }
      const r = rec('another-run', stepId, a.seq, { input: 100_000, output: 4_000 }); // $0.36
      await Promise.all([m.record(r), m.record(r)]); // a concurrent replay counts once
      recorded++;
    }
    expect(recorded).toBe(9); // $3.24 stored ≥ $3
    await m.close(stepId);
    const spent = await store.spendOf({ runId });
    expect(spent).toEqual({ calls: 10, micros: toMicros(0.36) * 9n + toMicros(2) });
    expect((await store.getRun(runId))?.spendUsd).toBe(5.24);
    expect(budget.ended).toContainEqual({ runId, stepId, reason: 'run-cap' });
    await store.finishStep(stepId, END, 'service');
  });

  it('a triage call lands in the month', async () => {
    const it = await item();
    const step = await store.startStep({
      runId: null,
      workItemId: it.id,
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    const before = await store.monthSpend(new Date());
    const m = budget.meterFor({ runId: null, stepId: step.id });
    const a = await m.admit(step.id);
    if (!a.ok) throw new Error('refused');
    await m.record(rec(null, step.id, a.seq));
    await store.finishStep(step.id, END, 'service');
    const after = await store.monthSpend(new Date());
    expect(after.micros - before.micros).toBe(10_500n);
  });
});
