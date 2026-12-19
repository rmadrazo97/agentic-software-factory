// Inbox `history` on the real store: finished requests newest first, paged with no row skipped or
// repeated, filtered by state (`expired` and `taken-back` read from the stored state), scoped to an
// app, with titles as `status` shows them.
import {
  type ActionOutput,
  type DraftBrief,
  type HistoryRow,
  HistoryViewSchema,
  OpenItemRowSchema,
  ownerActor,
  type RaiseInput,
  type Repo,
  type Run,
  type WorkItem,
} from '@asf/api';
import { prepareRaise } from '@asf/raise';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { intakeModule } from '../intake/index.js';
import { closeDecisionWorld, type DecisionWorld, decisionWorld, running } from '../intake/testing/decisions.js';
import {
  caller,
  clockOnDbDay,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { triageNext } from '../intake/triage.js';
import { history } from './history.js';
import { type FactoryStatus, type HealthProvider, type ItemStatus, status } from './status.js';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};

interface World {
  db: TestDb;
  forge: FakeForge;
  t: TestCtx;
  http: RecordingHttp;
}

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo: Repo = fakeRepo();
  const other: Repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  await forge.addRepo(other, { 'README.md': '# other\n' });
  const t = makeCtx({ store: db.store, forge, config: effectiveConfig({ 'my-app': repo, other }), controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, t, http };
}

const actor = ownerActor(OWNER.id, 'cli');

describe.skipIf(!hasDatabase)('Inbox reads: history', () => {
  let w: World;
  /** Every finished item, in the order they finished. */
  const finished: { item: WorkItem; state: HistoryRow['state'] }[] = [];

  async function created(app = 'my-app'): Promise<WorkItem> {
    const { key } = await w.http.call('request', { app, text: 'Add a --json flag' }, caller());
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    return item;
  }

  async function triaged(): Promise<WorkItem> {
    const item = await created();
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(item.key);
    return item;
  }

  async function finish(item: WorkItem, state: HistoryRow['state']): Promise<void> {
    const store = w.db.store;
    const from = (await store.getWorkItem(item.id))?.state ?? 'created';
    if (state === 'failed') await store.moveItem(item.id, { from, to: 'failed', reason: 'checks', actor });
    if (state === 'cancelled') await store.moveItem(item.id, { from, to: 'cancelled', actor });
    if (state === 'expired') await store.moveItem(item.id, { from, to: 'cancelled', reason: 'expired', actor });
    if (state === 'merged' || state === 'taken-back') {
      const path = from === 'created' ? ['triaged', 'queued', 'running', 'in_review', 'merged'] : ['merged'];
      let at = from;
      for (const to of path as WorkItem['state'][]) {
        await store.moveItem(item.id, { from: at, to, actor });
        at = to;
      }
    }
    finished.push({ item, state });
  }

  /** The service context with `mergedUndos` answering that `undoKey` took `key` back. */
  function withUndo(key: string, undoKey: string): ServiceContext {
    const store = new Proxy(w.db.store, {
      get(target, p, r) {
        if (p === 'mergedUndos') {
          return async () => [
            { key: undoKey, undo: { kind: 'take-back', key, commit: 'a'.repeat(40), head: 'b'.repeat(40) } },
          ];
        }
        const v = Reflect.get(target, p, r);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    return { ...w.t.ctx, store } as ServiceContext;
  }

  const keys = (h: ActionOutput<'history'>) => h.items.map((r) => r.key);
  const newestFirst = () => [...finished].reverse();

  beforeAll(async () => {
    w = await world('history');
    const titled = await triaged();
    await finish(titled, 'expired');
    for (const s of ['failed', 'cancelled', 'merged', 'failed', 'merged', 'cancelled'] as const) {
      await finish(await created(), s);
    }
    await finish(await created('other'), 'failed');
    // Still open: in no page.
    await created();
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  it('every finished request, newest first, with its state, reason, actor and time', async () => {
    const h = await history(w.t.ctx, {}, caller());
    expect(keys(h)).toEqual(newestFirst().map((f) => f.item.key));
    expect(h.next).toBeNull();
    const failed = h.items.find((r) => r.state === 'failed');
    expect(failed).toMatchObject({ reason: 'checks', actor, title: null, prUrl: null });
    const expired = h.items.find((r) => r.state === 'expired');
    expect(expired).toMatchObject({ reason: 'expired', title: BRIEF.title });
    for (let i = 1; i < h.items.length; i++) {
      expect(Date.parse(h.items[i - 1]?.at ?? '')).toBeGreaterThanOrEqual(Date.parse(h.items[i]?.at ?? ''));
    }
  });

  it('pages: no row is skipped or repeated, and the last page says there is no more', async () => {
    const seen: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < 10; page++) {
      const h = await history(w.t.ctx, { limit: 3, ...(before ? { before } : {}) }, caller());
      expect(h.items.length).toBeLessThanOrEqual(3);
      seen.push(...keys(h));
      if (h.next === null) break;
      before = h.next;
    }
    expect(seen).toEqual(newestFirst().map((f) => f.item.key));
  });

  it('filters by state, and scopes to one app', async () => {
    const failed = await history(w.t.ctx, { states: ['failed'] }, caller());
    expect(failed.items.map((r) => r.state)).toEqual(['failed', 'failed', 'failed']);
    const ended = await history(w.t.ctx, { states: ['expired', 'cancelled'] }, caller());
    expect(new Set(ended.items.map((r) => r.state))).toEqual(new Set(['expired', 'cancelled']));
    expect(ended.items).toHaveLength(3);
    const other = await history(w.t.ctx, { app: 'other' }, caller());
    expect(other.items.map((r) => r.app)).toEqual(['other']);
    const mine = await history(w.t.ctx, { app: 'my-app' }, caller());
    expect(mine.items.every((r) => r.app === 'my-app')).toBe(true);
    await expect(history(w.t.ctx, { app: 'nope' }, caller())).rejects.toMatchObject({ code: 'not-found' });
  });

  it('a merged change an undo took back is `taken-back`, not `merged`, and names the undo', async () => {
    const merged = finished.filter((f) => f.state === 'merged').map((f) => f.item.key);
    const [gone] = merged;
    if (!gone) throw new Error('no merged item');
    const ctx = withUndo(gone, 'GH-999');
    const back = await history(ctx, { states: ['taken-back'] }, caller());
    expect(back.items).toEqual([expect.objectContaining({ key: gone, state: 'taken-back', takenBackBy: 'GH-999' })]);
    const still = await history(ctx, { states: ['merged'] }, caller());
    expect(keys(still)).toEqual(merged.filter((k) => k !== gone).reverse());
  });

  it('a page that fills exactly still says where to go on; the page after it is empty', async () => {
    const h = await history(w.t.ctx, { states: ['failed'], limit: 3 }, caller());
    expect(h.items).toHaveLength(3);
    expect(h.next).not.toBeNull();
    const after = await history(w.t.ctx, { states: ['failed'], limit: 3, before: h.next as string }, caller());
    expect(after).toEqual({ items: [], next: null });
  });

  it('the largest cursor reads every row; a longer one reads as no cursor, never a database error', async () => {
    const all = keys(await history(w.t.ctx, {}, caller()));
    const id = '00000000-0000-4000-8000-000000000000';
    const largest = await history(w.t.ctx, { before: `9999999999999999_${id}` }, caller());
    expect(keys(largest)).toEqual(all);
    // The schema refuses these first; the store still must not pass them to Postgres.
    for (const before of [`99999999999999999999_${id}`, `9223372036854775807_${id}`]) {
      expect(keys(await history(w.t.ctx, { before }, caller()))).toEqual(all);
    }
  });
});

describe.skipIf(!hasDatabase)(
  'Inbox reads: history and status rows say the run, who asked and the reported cost',
  () => {
    const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
    /** The rows are what is checked here, not the health line. */
    const health = (async () => ({})) as unknown as HealthProvider;
    const END = { exitCode: 0, timedOut: false, turns: 3, permissionDenials: 0, errorCode: null, wallMs: 5 };
    let w: World;

    beforeAll(async () => {
      const db = await freshDatabase('history_cost');
      const forge = new FakeForge();
      const repo: Repo = fakeRepo();
      await forge.addRepo(repo, { 'README.md': '# app\n' });
      forge.addUser(USER_TOKEN, { ...OWNER });
      const t = makeCtx({
        store: db.store,
        forge,
        config: effectiveConfig({ 'my-app': repo }),
        controlRepo: repo,
        clock: clockOnDbDay(),
      });
      const http = new RecordingHttp();
      intakeModule.register(t.ctx, http);
      w = { db, forge, t, http };
    });
    afterAll(async () => {
      await w?.db.drop();
      await w?.forge.cleanup();
    });

    /** request → triage → the draft. */
    async function drafted(): Promise<WorkItem> {
      const { key } = await w.http.call('request', { app: 'my-app', text: 'Add a --json flag' }, caller());
      w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
      expect(await triageNext(w.t.ctx)).toBe(key);
      const item = await w.db.store.getWorkItemByKey(key);
      if (!item) throw new Error('no item');
      return item;
    }

    it('a request cancelled before its run: no run, and no cost when no step reported one; a run whose two steps reported: their sum', async () => {
      const store = w.db.store;
      // Cancelled before its run: a draft nobody accepted.
      const never = await drafted();
      await store.moveItem(never.id, { from: 'triaged', to: 'cancelled', actor });
      // Expired before its run, but its triage step reported a cost: no run, and that cost (triage counts).
      const triagedOnly = await drafted();
      const triage = await store.startStep({
        runId: null,
        workItemId: triagedOnly.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      await store.finishStep(triage.id, { ...END, state: 'ok', reportedCostUsd: 0.05 }, 'service');
      await store.moveItem(triagedOnly.id, { from: 'triaged', to: 'cancelled', reason: 'expired', actor });

      // Accepted and running; its build and verify steps each report a cost, a fix step none.
      const ran = await drafted();
      const brief = await store.getLatestBrief(ran.id);
      if (!brief) throw new Error('no draft');
      const accept = { key: ran.key, confirmKey: ran.key, version: brief.version, sha256: brief.sha256 };
      const { runId } = await w.http.call('accept', { ...accept, userToken: USER_TOKEN }, caller());
      await store.moveRun(runId, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      for (const [kind, usd] of [
        ['build', 1.2],
        ['fix', null],
        ['verify', 0.3],
      ] as const) {
        const step = await store.startStep({ runId, workItemId: ran.id, kind, mcpTokenHash: null, actor: 'service' });
        await store.finishStep(step.id, { ...END, state: 'ok', reportedCostUsd: usd }, 'service');
      }

      // `status` lists it open, with the sum; the item's own status says the same.
      const factory = (await status(w.t.ctx, {}, health, caller())) as FactoryStatus;
      const open = factory.items.find((r) => r.key === ran.key);
      expect(OpenItemRowSchema.parse(open).reportedCostUsd).toBeCloseTo(1.5, 9);
      const one = (await status(w.t.ctx, { key: ran.key }, health, caller())) as ItemStatus;
      expect(one.item.reportedCostUsd).toBeCloseTo(1.5, 9);

      await store.moveItem(ran.id, { from: 'running', to: 'failed', reason: 'checks', actor });
      const h = await history(w.t.ctx, {}, caller());
      const rows = new Map(h.items.map((r) => [r.key, r]));
      expect(rows.get(never.key)).toMatchObject({
        state: 'cancelled',
        runId: null,
        origin: 'person',
        reportedCostUsd: null,
      });
      expect(rows.get(ran.key)).toMatchObject({ state: 'failed', runId, origin: 'person' });
      expect(rows.get(ran.key)?.reportedCostUsd).toBeCloseTo(1.5, 9);
      expect(rows.get(triagedOnly.key)).toMatchObject({ state: 'expired', runId: null, origin: 'person' });
      expect(rows.get(triagedOnly.key)?.reportedCostUsd).toBeCloseTo(0.05, 9);
      expect(HistoryViewSchema.parse(h)).toEqual(h);
      // Every row carries the three fields, and the page parses as the action's output (above).
      for (const r of h.items)
        expect(Object.keys(r)).toEqual(expect.arrayContaining(['runId', 'origin', 'reportedCostUsd']));
    });

    it("reads every row's cost in one query per page", async () => {
      let calls = 0;
      const store = new Proxy(w.db.store, {
        get(target, p, r) {
          const v = Reflect.get(target, p, r);
          if (p === 'reportedCostByItem' && typeof v === 'function') {
            return async (ids: readonly string[]) => {
              calls += 1;
              return v.call(target, ids);
            };
          }
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      const ctx = { ...w.t.ctx, store } as ServiceContext;
      const h = await history(ctx, {}, caller());
      expect(h.items.length).toBeGreaterThan(1);
      expect(calls).toBe(1);
    });
  },
);

describe.skipIf(!hasDatabase)('Inbox reads: the run is the latest, agents asked, zero is a cost', () => {
  const END = { exitCode: 0, timedOut: false, turns: 3, permissionDenials: 0, errorCode: null, wallMs: 5 };
  const health = (async () => ({})) as unknown as HealthProvider;
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('history_more');
  });
  afterAll(() => closeDecisionWorld(w));

  async function stepWith(run: Pick<Run, 'id' | 'workItemId'>, usd: number | null, kind: 'build' | 'verify' = 'build') {
    const step = await w.db.store.startStep({
      runId: run.id,
      workItemId: run.workItemId,
      kind,
      mcpTokenHash: null,
      actor: 'service',
    });
    await w.db.store.finishStep(step.id, { ...END, state: 'ok', reportedCostUsd: usd }, 'service');
  }

  async function failRun(runId: string): Promise<void> {
    await w.db.store.moveRun(runId, {
      from: 'running',
      to: 'failed',
      reason: 'checks',
      actor: 'service',
      item: { from: 'running', to: 'failed' },
    });
  }

  const rowOf = async (key: string) => (await history(w.t.ctx, {}, caller())).items.find((r) => r.key === key);

  it("a retried request names its latest run, and its cost is every run's steps", async () => {
    const store = w.db.store;
    const first = await running(w);
    const run = await store.getRun(first.runId);
    if (!run) throw new Error('no run');
    await stepWith(run, 0.75);
    await failRun(run.id);
    const retry = await store.createRetryRun({
      workItemId: run.workItemId,
      run: {
        workItemId: run.workItemId,
        app: run.app,
        lane: run.lane,
        agent: run.agent,
        route: run.route,
        spendNote: run.spendNote,
        isolationDelivered: run.isolationDelivered,
        egressDelivered: run.egressDelivered,
        harnessType: run.harnessType,
        harnessVersion: run.harnessVersion,
        modelTier: run.modelTier,
        modelId: run.modelId,
        factoryCommit: run.factoryCommit,
        appCommit: run.appCommit,
        branch: `factory/${first.key}-retry`,
        startClass: 'person-accepted',
      },
      actor: 'service',
      startFrom: 'base',
      sessionPr: null,
    });
    await store.moveRun(retry.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await stepWith(retry, 0.25);
    await failRun(retry.id);
    expect(retry.id).not.toBe(run.id);
    const row = await rowOf(first.key);
    expect(row).toMatchObject({ state: 'failed', runId: retry.id, origin: 'person' });
    expect(row?.reportedCostUsd).toBeCloseTo(1, 9);
  });

  it("an agent's request says so", async () => {
    const { runId } = await running(w);
    const input: RaiseInput = {
      app: 'my-app',
      title: 'Export drops the last row',
      text: 'The export command drops the last row of every table.',
      dedupeKey: 'history-agent-origin',
      private: false,
      evidence: { kind: 'command', script: 'npm test -- --grep export' },
    };
    const r = await w.db.store.admitRaise({
      runId,
      raisedBy: 'core:implementer',
      raise: prepareRaise(input),
      facts: { toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 100, open: 100 } },
      now: w.t.clock.now(),
      decide: () => ({ kind: 'new', regressionOf: null }),
    });
    if (!('admitted' in r)) throw new Error(`raise refused: ${r.refused}`);
    const item = await w.db.store.getWorkItem(r.itemId);
    if (!item) throw new Error('no item');
    expect(item.origin).toBe('agent');
    await w.db.store.moveItem(item.id, { from: item.state, to: 'cancelled', actor: 'service' });
    expect(await rowOf(item.key)).toMatchObject({ origin: 'agent', runId: null, reportedCostUsd: null });
  });

  it("a step that reported $0 is a cost of 0, not none; status's merged rows carry it", async () => {
    const store = w.db.store;
    const free = await running(w);
    const run = await store.getRun(free.runId);
    if (!run) throw new Error('no run');
    await stepWith(run, 0);
    const paid = await running(w);
    const paidRun = await store.getRun(paid.runId);
    if (!paidRun) throw new Error('no run');
    await stepWith(paidRun, 0.4);
    await stepWith(paidRun, 0.1, 'verify');
    for (const item of [free.item, paid.item]) {
      let at: WorkItem['state'] = 'running';
      for (const to of ['in_review', 'merged'] as const) {
        await store.moveItem(item.id, { from: at, to, actor: 'service' });
        at = to;
      }
    }
    const factory = (await status(w.t.ctx, {}, health, caller())) as FactoryStatus;
    const merged = new Map((factory.merged ?? []).map((r) => [r.key, OpenItemRowSchema.parse(r)]));
    expect(merged.get(free.key)?.reportedCostUsd).toBe(0);
    expect(merged.get(paid.key)?.reportedCostUsd).toBeCloseTo(0.5, 9);
    expect((await rowOf(free.key))?.reportedCostUsd).toBe(0);
  });

  it('reportedCostByItem: a duplicate id counts once, an id that is not a UUID is ignored', async () => {
    const store = w.db.store;
    const r = await running(w);
    const run = await store.getRun(r.runId);
    if (!run) throw new Error('no run');
    await stepWith(run, 2);
    const got = await store.reportedCostByItem([r.item.id, r.item.id, 'not-a-uuid', "1'; DROP TABLE run_steps; --"]);
    expect([...got.entries()]).toEqual([[r.item.id, 2]]);
    expect((await store.reportedCostByItem(['not-a-uuid'])).size).toBe(0);
    expect((await store.reportedCostByItem([])).size).toBe(0);
  });
});
