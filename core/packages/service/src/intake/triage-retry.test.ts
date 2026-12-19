// GH-118: triage's turns grow with a long request (up to a fixed ceiling, short requests as
// before); `retry` of an item whose triage failed triages it again from the stored request text;
// `status` shows why the triage step stopped (`max-turns`). On an in-memory store, no database.
import {
  type ActionOutput,
  type Actor,
  ApiError,
  canMoveItem,
  type DraftBrief,
  type ItemMove,
  type LogEntryInput,
  NO_ACCEPTED_BRIEF_RULE,
  type RunLogEntry,
  type RunStep,
  STEP_LIMITS,
  type Store,
  StoreConflictError,
  stepOutputJsonSchema,
  type WorkItem,
} from '@asf/api';
import { FakeForge, FakeHarness, fakeRepo } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { retry } from '../run/actions.js';
import { status } from '../run/status.js';
import { caller, effectiveConfig, makeCtx, OWNER, type TestCtx } from './testing/harness.js';
import { triageNext, triageTurnsFor } from './triage.js';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};

/** A console request with several parts, about 2,500 characters (as GH-106 and GH-113). */
function longRequest(): { title: string; body: string } {
  const parts = [1, 2, 3, 4, 5].map(
    (n) =>
      `${n}. Part ${n} of the change: the export command gains option ${n}, documented in the README, ` +
      `with a test for the happy path, a test for bad input and a note in the changelog. Keep the ` +
      `existing output unchanged for callers who do not pass the option, and say so in the help text. ` +
      `Reviewers should be able to read each part on its own, so keep the commits apart.`,
  );
  const body = `Several fixes to the export command.\n\n${parts.join('\n\n')}\n\n${'Context line. '.repeat(46)}`;
  return { title: 'Export: several fixes in one request', body };
}

// ---- an in-memory store: only what triage, retry and status read and write ----

class MemoryStore {
  readonly items = new Map<string, WorkItem>();
  readonly steps: RunStep[] = [];
  readonly log: RunLogEntry[] = [];
  readonly drafts = new Map<string, number>();
  /** Items with stored request text in the `raised` row (agent items only). */
  readonly raisedText = new Map<string, string>();
  private nextLog = 1;
  private nextId = 1;

  private uuid(): string {
    return `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, '0')}`;
  }

  private append(e: Omit<LogEntryInput, 'decision' | 'reason'> & Partial<LogEntryInput>): void {
    this.log.push({ decision: 'ok', reason: null, ...e, id: this.nextLog++, at: new Date() } as RunLogEntry);
  }

  addItem(key: string, trackerId: string | null, state: WorkItem['state'] = 'created'): WorkItem {
    const now = new Date('2026-11-30T09:00:00Z');
    const item: WorkItem = {
      id: this.uuid(),
      key,
      app: 'my-app',
      requesterId: OWNER.id,
      state,
      route: null,
      reason: state === 'failed' ? 'harness' : null,
      parentId: null,
      trackerId,
      createdAt: now,
      updatedAt: now,
      origin: 'person',
    };
    this.items.set(item.id, item);
    return item;
  }

  /** As the executor's `startStep` and `finishStep` write a run-less triage step and its rows. */
  triageStep(item: WorkItem, errorCode: 'max-turns' | null): RunStep {
    const step: RunStep = {
      id: this.uuid(),
      runId: null,
      workItemId: item.id,
      seq: this.steps.filter((s) => s.workItemId === item.id).length + 1,
      kind: 'triage',
      state: 'failed',
      exitCode: 1,
      turns: 3,
      reportedCostUsd: null,
      commitSha: null,
      mcpTokenHash: null,
      startedAt: new Date('2026-11-30T09:01:00Z'),
      endedAt: new Date('2026-11-30T09:02:00Z'),
    };
    this.steps.push(step);
    const cols = { workItemId: item.id, runId: null, stepId: step.id, actor: 'service' as Actor };
    this.append({ event: 'step.started', data: { kind: 'triage', seq: step.seq }, ...cols });
    this.append({
      event: 'step.ended',
      data: {
        kind: 'triage',
        state: 'failed',
        exitCode: 1,
        timedOut: false,
        turns: 3,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode,
        wallMs: 1000,
      },
      ...cols,
      decision: 'failed',
    });
    return step;
  }

  // Store methods.
  async listWorkItems(f: { states?: readonly string[] }): Promise<WorkItem[]> {
    return [...this.items.values()].filter((i) => !f.states || f.states.includes(i.state)).reverse();
  }
  async getWorkItem(id: string): Promise<WorkItem | null> {
    return this.items.get(id) ?? null;
  }
  async getWorkItemByKey(key: string): Promise<WorkItem | null> {
    return [...this.items.values()].find((i) => i.key === key) ?? null;
  }
  async listSteps(f: { workItemId?: string }): Promise<RunStep[]> {
    return this.steps.filter((s) => s.workItemId === f.workItemId);
  }
  async reportedCostByItem(ids: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const s of this.steps) {
      if (s.reportedCostUsd === null || !ids.includes(s.workItemId)) continue;
      out.set(s.workItemId, (out.get(s.workItemId) ?? 0) + s.reportedCostUsd);
    }
    return out;
  }
  async listLog(f: { workItemId?: string; afterId?: number; limit?: number }): Promise<RunLogEntry[]> {
    return this.log.filter((r) => r.workItemId === f.workItemId && r.id > (f.afterId ?? 0)).slice(0, f.limit ?? 1000);
  }
  async latestItemLog(f: {
    workItemId: string;
    event: string;
    stepId?: string;
    data?: Record<string, string>;
  }): Promise<RunLogEntry | null> {
    const holds = (d: unknown) =>
      Object.entries(f.data ?? {}).every(([k, v]) => (d as Record<string, unknown>)[k] === v);
    return (
      this.log.findLast(
        (r) =>
          r.workItemId === f.workItemId &&
          r.event === f.event &&
          (f.stepId === undefined || r.stepId === f.stepId) &&
          holds(r.data),
      ) ?? null
    );
  }
  /** GH-136: `n` older rows of the item (a long-lived item's history), none a step or a retry. */
  pad(item: WorkItem, n: number): void {
    for (let k = 0; k < n; k++) {
      this.append({
        event: 'request.refused',
        data: { requesterId: null, check: 'not-owner' },
        workItemId: item.id,
        runId: null,
        stepId: null,
        actor: 'service',
      });
    }
  }
  async moveItem(id: string, m: ItemMove): Promise<WorkItem> {
    const item = this.items.get(id);
    if (!item) throw new StoreConflictError('not-found', 'work item not found');
    const from = Array.isArray(m.from) ? m.from : [m.from];
    if (!from.includes(item.state) || !canMoveItem(item.state, m.to)) {
      throw new StoreConflictError('state', `item is ${item.state}, cannot move to ${m.to}`);
    }
    const moved = { ...item, state: m.to, reason: m.reason ?? null };
    this.items.set(id, moved);
    this.append({
      event: 'item.transition',
      data: { from: item.state, to: m.to },
      workItemId: id,
      runId: null,
      stepId: null,
      reason: m.reason ?? null,
      actor: m.actor,
    });
    return moved;
  }
  async insertDraftBrief(i: { workItemId: string }): Promise<unknown> {
    const item = this.items.get(i.workItemId);
    if (item?.state !== 'created') throw new StoreConflictError('state', 'not created');
    this.items.set(item.id, { ...item, state: 'triaged' });
    this.drafts.set(item.id, (this.drafts.get(item.id) ?? 0) + 1);
    return {};
  }
  async raisedTriageText(id: string): Promise<string | null> {
    return this.raisedText.get(id) ?? null;
  }
  async getActiveRun(): Promise<null> {
    return null;
  }
  async getAcceptedBrief(): Promise<null> {
    return null;
  }
  async getLatestBrief(): Promise<null> {
    return null;
  }
  async listRuns(): Promise<[]> {
    return [];
  }
}

interface World {
  store: MemoryStore;
  t: TestCtx;
}

function world(): World {
  const store = new MemoryStore();
  const repo = fakeRepo();
  const t = makeCtx({
    store: store as unknown as Store,
    forge: new FakeForge(),
    config: effectiveConfig({ 'my-app': repo }),
    controlRepo: repo,
  });
  return { store, t };
}

/** A request filed in the tracker and its item, `created`, as `request` leaves it. */
function filed(w: World, text: { title: string; body: string }): WorkItem {
  const key = w.t.tracker.fileAs({ kind: 'person', forgeId: OWNER.id }, text);
  return w.store.addItem(key, `tracker-${key}`);
}

const MAX_TURNS_RESULT = { result: { ok: false, turns: 3, permissionDenials: 0, errorCode: 'max-turns' as const } };
const DRAFT_RESULT = { result: { ok: true, turns: 3, permissionDenials: 0, structured: BRIEF } };

describe('GH-118: triage turns grow with the request, up to a fixed ceiling', () => {
  it('a long request with several parts (about 2,500 characters) gets more than 2 turns, never above the ceiling', async () => {
    const req = longRequest();
    const length = `${req.title}\n\n${req.body}`.length;
    expect(length).toBeGreaterThanOrEqual(2300);
    expect(length).toBeLessThanOrEqual(2700);
    expect(triageTurnsFor(length)).toBeGreaterThan(2);
    expect(triageTurnsFor(length)).toBeLessThanOrEqual(STEP_LIMITS.triageTurnsMax);

    // Through triage: the step is asked for those turns.
    const w = world();
    const item = filed(w, req);
    w.t.steps.push(DRAFT_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    const asked = w.t.steps.requests.at(-1)?.triageTurns;
    expect(asked).toBeGreaterThan(2);
    expect(asked).toBeLessThanOrEqual(STEP_LIMITS.triageTurnsMax);
    expect(w.store.items.get(item.id)?.state).toBe('triaged');
  });

  it('the ceiling is fixed: no request length gets past it', () => {
    expect(STEP_LIMITS.triageTurnsMax).toBe(4);
    for (const n of [1001, 2500, 5000, 8000, 100_000, Number.MAX_SAFE_INTEGER]) {
      expect(triageTurnsFor(n)).toBeLessThanOrEqual(STEP_LIMITS.triageTurnsMax);
      expect(triageTurnsFor(n)).toBeGreaterThan(STEP_LIMITS.triageTurns);
    }
    // Monotonic: a longer request never gets fewer turns.
    let last = 0;
    for (let n = 0; n <= 10_000; n += 250) {
      expect(triageTurnsFor(n)).toBeGreaterThanOrEqual(last);
      last = triageTurnsFor(n);
    }
  });

  it('a short request keeps the turn budget of today (2), and the step is asked for nothing else', async () => {
    expect(STEP_LIMITS.triageTurns).toBe(2);
    for (const n of [0, 1, 80, 500, STEP_LIMITS.triageTurnChars]) expect(triageTurnsFor(n)).toBe(2);
    const w = world();
    const item = filed(w, { title: 'Add a --json flag', body: 'export prints JSON with --json.' });
    w.t.steps.push(DRAFT_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    expect(w.t.steps.requests.at(-1)).not.toHaveProperty('triageTurns');
  });

  it('the cause, a structured-output retry, takes no turn from the two a triage has always had', () => {
    // The harness's `--max-turns`: two turns for a short request, as before; a long one gets them
    // and room past them, so the retry after the schema refused a first, too-long brief (the third
    // turn that ended GH-106 and GH-113 `max-turns`) uses the added turns, not the base two.
    const h = new FakeHarness();
    try {
      const argvTurns = (triageTurns?: number) => {
        const plan = h.launch({
          kind: 'triage',
          modelId: 'claude-model-mid',
          maxTurns: 60,
          outputSchema: stepOutputJsonSchema('triage'),
          kitText: 'kit',
          stdinText: 'request',
          ...(triageTurns !== undefined ? { triageTurns } : {}),
        });
        return Number(plan.argv[plan.argv.indexOf('--max-turns') + 1]);
      };
      expect(argvTurns()).toBe(STEP_LIMITS.triageTurns);
      const long = triageTurnsFor(2500);
      const structuredOutputCall = 1;
      const end = 1;
      const retry = 1;
      expect(argvTurns(long)).toBe(long);
      expect(argvTurns(long) - STEP_LIMITS.triageTurns).toBeGreaterThanOrEqual(retry);
      expect(argvTurns(long)).toBeGreaterThanOrEqual(structuredOutputCall + retry + end);
      // Only triage may ask, and only within the ceiling.
      expect(() => argvTurns(STEP_LIMITS.triageTurnsMax + 1)).toThrow();
      expect(() => argvTurns(1)).toThrow();
    } finally {
      h.cleanup();
    }
  });
});

describe('GH-118: retry a failed triage from the stored request text', () => {
  async function failedLong(): Promise<{ w: World; item: WorkItem }> {
    const w = world();
    const item = filed(w, longRequest());
    w.t.steps.push(MAX_TURNS_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    // The stub executor writes no step rows: these are what the executor wrote for that step.
    w.store.triageStep(item, 'max-turns');
    expect(w.store.items.get(item.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    return { w, item };
  }

  it('after triage fails, status shows the failure reason (max-turns)', async () => {
    const { w, item } = await failedLong();
    const s = await status(w.t.ctx, { key: item.key }, async () => ({}) as never, { door: 'cli' });
    if (s.kind !== 'item') throw new Error('expected item status');
    expect(s.item).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(s.step).toMatchObject({ kind: 'triage', state: 'failed', errorCode: 'max-turns' });
  });

  it('retry starts a new triage from the stored text, not conflict/no-accepted-brief; the owner types nothing', async () => {
    const { w, item } = await failedLong();
    const before = w.t.steps.requests.at(-1)?.stdinText;
    const out: ActionOutput<'retry'> = await retry(w.t.ctx, { key: item.key }, caller());
    expect(out).toEqual({ key: item.key, state: 'created' });
    expect(w.store.items.get(item.id)).toMatchObject({ state: 'created', reason: null });

    // The next tick triages it again (the earlier, ended step is not an interrupted one), from
    // the same request text, with the long request's turns.
    w.t.steps.push(DRAFT_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    const again = w.t.steps.requests.at(-1);
    expect(w.t.steps.requests).toHaveLength(2);
    expect(again?.stdinText).toBe(before);
    expect(again?.triageTurns).toBeGreaterThan(2);
    expect(w.store.items.get(item.id)?.state).toBe('triaged');
  });

  it('a retried triage interrupted by a restart still fails interrupted', async () => {
    const { w, item } = await failedLong();
    await retry(w.t.ctx, { key: item.key }, caller());
    w.store.triageStep(item, null); // a step after the retry, ended by the restart sweep
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    expect(w.t.steps.requests).toHaveLength(1);
    expect(w.store.items.get(item.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
  });

  it('an item with no stored request text is refused as today (conflict, no-accepted-brief)', async () => {
    const w = world();
    const item = w.store.addItem('ASF-7', null, 'failed');
    const err = await retry(w.t.ctx, { key: item.key }, caller()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'conflict', rule: NO_ACCEPTED_BRIEF_RULE });
    expect(w.store.items.get(item.id)?.state).toBe('failed');
  });

  it('a tracker item whose text is gone is refused as today too', async () => {
    const w = world();
    const item = w.store.addItem('GH-999999', 'missing-id', 'failed');
    await expect(retry(w.t.ctx, { key: item.key }, caller())).rejects.toMatchObject({
      code: 'conflict',
      rule: NO_ACCEPTED_BRIEF_RULE,
    });
    expect(w.store.items.get(item.id)?.state).toBe('failed');
  });

  it('items whose state allows no retry are refused with the same error as today', async () => {
    const w = world();
    const states = ['created', 'triaged', 'queued', 'running', 'in_review', 'merged'] as const;
    for (const [n, state] of states.entries()) {
      const item = w.store.addItem(`ASF-${n + 1}`, null, state);
      await expect(retry(w.t.ctx, { key: item.key }, caller())).rejects.toMatchObject({
        code: 'conflict',
        rule: 'not-failed',
      });
      expect(w.store.items.get(item.id)?.state).toBe(state);
    }
  });
});

describe('GH-136: PR #122 review follow-ups', () => {
  it('500 characters per turn: a request of about 1,000 characters gets more turns than before, none past 4', () => {
    expect(STEP_LIMITS.triageTurnChars).toBe(500);
    // Before: 1,000 characters per turn, so a request at or below 1,000 characters got 2 turns.
    const before = (n: number) =>
      n <= 1000 ? STEP_LIMITS.triageTurns : Math.min(4, STEP_LIMITS.triageTurns + Math.ceil((n - 1000) / 1000));
    for (const n of [900, 1000, 1100]) {
      expect(triageTurnsFor(n)).toBeGreaterThan(before(n));
      expect(triageTurnsFor(n)).toBeLessThanOrEqual(4);
    }
    expect(triageTurnsFor(500)).toBe(2);
    expect(triageTurnsFor(501)).toBe(3);
    expect(triageTurnsFor(1000)).toBe(3);
    expect(triageTurnsFor(1001)).toBe(4);
    for (const n of [1500, 2500, 8000, Number.MAX_SAFE_INTEGER]) expect(triageTurnsFor(n)).toBe(4);
    expect(STEP_LIMITS.triageTurnsMax).toBe(4);
  });

  async function failedThenPadded(): Promise<{ w: World; item: WorkItem }> {
    const w = world();
    const item = filed(w, longRequest());
    w.t.steps.push(MAX_TURNS_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    w.store.triageStep(item, null);
    // A long-lived item: more than 1,000 rows before its latest retry.
    w.store.pad(item, 1200);
    return { w, item };
  }

  it('steps since retry: past 1,000 older log rows, an ended step before the recent retry is not counted', async () => {
    const { w, item } = await failedThenPadded();
    expect(w.store.log.filter((r) => r.workItemId === item.id).length).toBeGreaterThan(1000);
    expect(await retry(w.t.ctx, { key: item.key }, caller())).toEqual({ key: item.key, state: 'created' });
    w.t.steps.push(DRAFT_RESULT);
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    // Triaged again, not failed `interrupted` by the step before the retry.
    expect(w.t.steps.requests).toHaveLength(2);
    expect(w.store.items.get(item.id)?.state).toBe('triaged');
  });

  it('steps since retry: past 1,000 older log rows, a step after the recent retry is counted', async () => {
    const { w, item } = await failedThenPadded();
    await retry(w.t.ctx, { key: item.key }, caller());
    w.store.triageStep(item, null); // after the retry, ended by the restart sweep
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    expect(w.t.steps.requests).toHaveLength(1);
    expect(w.store.items.get(item.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
  });

  it("status: past 1,000 log rows, the step's error code comes from its latest step.ended row", async () => {
    const { w, item } = await failedThenPadded();
    await retry(w.t.ctx, { key: item.key }, caller());
    await w.store.moveItem(item.id, { from: 'created', to: 'failed', reason: 'harness', actor: 'service' });
    w.store.triageStep(item, 'max-turns');
    expect(w.store.log.filter((r) => r.workItemId === item.id).length).toBeGreaterThan(1000);
    const s = await status(w.t.ctx, { key: item.key }, async () => ({}) as never, { door: 'cli' });
    if (s.kind !== 'item') throw new Error('expected item status');
    expect(s.step).toMatchObject({ kind: 'triage', seq: 2, state: 'failed', errorCode: 'max-turns' });
  });
});
