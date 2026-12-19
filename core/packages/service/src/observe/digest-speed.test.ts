// AU-12 (#22): `/v1/digest` took 5 to 10 s on a small local factory. The digest read the store
// once per item and run (N+1) and the forge one call after another, twice for the same heads, and
// fetched each app's mirror twice. This bounds what one build reads, on the real store with
// realistic rows: the store queries do not grow with the items, each forge read is made once, and
// a second build within the cache window reads the forge no more. Dashboard PRD 8.1: the dashboard
// fields' lookups are batched with the rest, so the bound moved by their one own read only.
import { randomBytes } from 'node:crypto';
import {
  briefSha256,
  type DraftBrief,
  type EffectiveConfig,
  isoWeekOf,
  type LogEntryInput,
  type NeedsYouRow,
  type Store,
  type WorkItem,
} from '@asf/api';
import { FakeClock } from '@asf/seams/fakes';
import { migrate, openStore } from '@asf/store';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Caller } from '../context.js';
import { APP, makeWorld, OWNER, type World } from '../value/testing/world.js';
import { createDigests, type DigestContext } from './digest.js';
import { DIGEST_FORGE_CONCURRENCY, DIGEST_FORGE_TTL_MS, DIGEST_LATE_WINDOWS } from './digest-reads.js';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');
const urlFor = (db: string) => {
  const u = new URL(baseUrl ?? '');
  if (u.password) process.env.PGPASSWORD = decodeURIComponent(u.password);
  u.password = '';
  u.pathname = `/${db}`;
  return u.toString();
};
async function admin(url: string, sql: string, params: unknown[] = []): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql, params);
  } finally {
    await c.end();
  }
}

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'A change',
  intent: 'Do a thing.',
  acceptance: ['it works'],
  questions: [],
};
const STEP = {
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 3,
  reportedCostUsd: null,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 900,
} as const;
const sha = (n: number, c = 'a') => n.toString(16).padStart(40, c);
const READER: Caller = { door: 'cli', actor: `owner:${OWNER.id}@cli` } as Caller;

/** Counts every store and forge call by method. */
function counting<T extends object>(target: T, calls: Map<string, number>): T {
  return new Proxy(target, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r);
      if (typeof v !== 'function' || typeof p !== 'string') return v;
      return (...args: unknown[]) => {
        calls.set(p, (calls.get(p) ?? 0) + 1);
        return v.apply(t, args);
      };
    },
  });
}
const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

let n = 0;
/** One request through accept, build, publish, review report and (two in three) merge, as the service logs it. */
async function seedChange(store: Store, k: number): Promise<{ item: WorkItem; prNumber: number }> {
  n += 1;
  const requester = (await store.personId(OWNER.id)).id;
  const { ref } = await store.putItemRef({
    key: `GH-${n}`,
    trackerId: `issue-${n}`,
    app: APP,
    gated: false,
    eventKind: null,
    requester,
    requesterId: OWNER.id,
    actor: `owner:${OWNER.id}@cli`,
  });
  const item = (await store.getWorkItem(ref.workItemId)) as WorkItem;
  const brief = await store.insertDraftBrief({
    workItemId: item.id,
    body: BRIEF,
    sha256: briefSha256(BRIEF),
    expiresAt: new Date(Date.now() + 14 * 86_400_000),
    actor: 'service',
  });
  const { run } = await store.acceptBrief({
    briefId: brief.id,
    version: brief.version,
    sha256: brief.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    run: {
      workItemId: item.id,
      app: APP,
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '2.1.3',
      modelTier: 'tier/coding-mid',
      modelId: 'claude-sonnet-4-5',
      factoryCommit: sha(1),
      appCommit: sha(2),
      branch: `factory/${item.key}-r1`,
      startClass: 'person-accepted',
    },
    actor: `owner:${OWNER.id}@cli`,
  });
  const prNumber = 100 + n;
  await store.updateRun(run.id, { prNumber, headSha: sha(n, 'b') });
  const cols = { workItemId: item.id, runId: run.id, stepId: null, reason: null, actor: 'service' } as const;
  const row = (e: Pick<LogEntryInput, 'event' | 'data'>, decision = 'ok') =>
    store.appendLog({ ...cols, ...e, decision } as LogEntryInput);
  await row({ event: 'run.transition', data: { from: 'queued', to: 'running', waitKind: null } });
  for (const kind of ['build', 'verify'] as const) {
    await row({ event: 'step.started', data: { kind, seq: 1 } });
    await row({ event: 'step.ended', data: { kind, ...STEP } });
  }
  await row({ event: 'publish.done', data: { commit: sha(n, 'c'), changedPaths: 3, prNumber } });
  await row({ event: 'run.transition', data: { from: 'running', to: 'waiting', waitKind: 'ci' } });
  await row({
    event: 'automerge.report',
    data: { would: k % 2 === 0, blockers: k % 2 === 0 ? [] : ['too-many-lines'], at: 'tier' },
  });
  const merged = k % 3 !== 0;
  if (merged) {
    await row({
      event: 'merge.decision',
      data: { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: sha(n, 'd') },
    });
  }
  await (merged
    ? row({ event: 'run.transition', data: { from: 'waiting', to: 'done', waitKind: null } })
    : store.appendLog({
        ...cols,
        reason: 'checks',
        event: 'run.transition',
        data: { from: 'waiting', to: 'failed', waitKind: null },
        decision: 'ok',
      }));
  if (merged) await row({ event: 'item.transition', data: { from: 'in_review', to: 'merged' } });
  return { item, prNumber };
}

describe.skipIf(!baseUrl)('digest speed on the real store (AU-12, #22)', () => {
  const dbName = `asf_au12_digest_${randomBytes(5).toString('hex')}`;
  let store: Store;
  let w: World;

  beforeAll(async () => {
    await admin(urlFor('postgres'), `CREATE DATABASE ${dbName}`);
    await migrate({ databaseUrl: urlFor(dbName) });
    store = await openStore({ databaseUrl: urlFor(dbName) });
    w = await makeWorld({ now: new Date().toISOString() });
    // The rest of a busy log: rows the digest never reads (a refusal flood is coalesced, review M1).
    await admin(
      urlFor(dbName),
      `INSERT INTO run_log (event, decision, actor, data)
         SELECT 'factory.resumed', 'ok', 'service', '{}'::jsonb FROM generate_series(1, 5000)`,
    );
  }, 120_000);
  afterAll(async () => {
    await store?.close();
    await w?.cleanup();
    if (baseUrl) await admin(urlFor('postgres'), `DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  });

  /**
   * A digest over the real store and a forge that answers like GitHub after `latencyMs` (the fake
   * forge's git for the mirror; an empty answer for checks and review events). Counts every call
   * and the most forge calls in flight at once.
   */
  function world(o: { latencyMs?: number; team?: boolean } = {}) {
    const storeCalls = new Map<string, number>();
    const forgeCalls = new Map<string, number>();
    const trackerCalls = new Map<string, number>();
    const inFlight = { now: 0, max: 0 };
    /** What GitHub answers now: each head's `code-health` check, and whether the merged items are released. */
    const github = { health: null as 'success' | 'failure' | null, released: false };
    const forge = new Proxy(w.forge, {
      get(t, p) {
        const v = Reflect.get(t, p) as unknown;
        if (typeof v !== 'function' || typeof p !== 'string') return v;
        return async (...args: unknown[]) => {
          forgeCalls.set(p, (forgeCalls.get(p) ?? 0) + 1);
          inFlight.now += 1;
          inFlight.max = Math.max(inFlight.max, inFlight.now);
          try {
            await new Promise((r) => setTimeout(r, o.latencyMs ?? 0));
            if (p === 'reviewEvents' && o.team) {
              return [{ userId: 1 + ((args[1] as number) % 4), kind: 'review', at: new Date(0) }];
            }
            if (p === 'checks' && github.health) return [{ name: 'code-health', status: github.health }];
            return p === 'checks' || p === 'reviewEvents' ? [] : await v.apply(t, args);
          } finally {
            inFlight.now -= 1;
          }
        };
      },
    });
    const tracker = {
      facts: async (keys: string[]) => {
        await new Promise((r) => setTimeout(r, (o.latencyMs ?? 0) * keys.length));
        for (const k of keys) trackerCalls.set(k, (trackerCalls.get(k) ?? 0) + 1);
        if (!github.released) return [];
        const completedAt = clock.now();
        return keys.map((key) => ({ key, trackerId: key, status: 'completed', completedAt, reopenedAt: [] }));
      },
    };
    // A second ahead: the store stamps rows to the microsecond and this clock to the millisecond, so a
    // row written in the same millisecond as `new Date()` fell after `asOf` (one review read short).
    const clock = new FakeClock(new Date(Date.now() + 1000));
    const config = w.ctx.factory.current() as EffectiveConfig;
    const levels = { ship: ['ann'], build: ['bo'], propose: [] };
    const ctx = {
      ...w.ctx,
      ...(o.team ? { factory: { current: () => ({ ...config, policy: { ...config.policy, levels } }) } } : {}),
      store: counting(store, storeCalls),
      forge,
      tracker,
      clock,
      config: { ...w.ctx.config, telemetry: { enabled: false } },
      invoker: {
        call: async () => {
          const items = await store.listWorkItems({ limit: 5 });
          const rows = items.map((i) => ({ kind: 'run-pr', key: i.key, app: i.app }) as unknown as NeedsYouRow);
          return { rows, briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
        },
      },
    } as unknown as DigestContext;
    const digests = createDigests(ctx);
    return {
      clock,
      inFlight,
      github,
      forgeCalls,
      trackerCalls,
      async build() {
        storeCalls.clear();
        forgeCalls.clear();
        trackerCalls.clear();
        const t0 = performance.now();
        const view = await digests.build(isoWeekOf(new Date()), READER);
        return {
          view,
          ms: performance.now() - t0,
          store: { total: total(storeCalls), by: Object.fromEntries(storeCalls) },
          forge: { total: total(forgeCalls), by: Object.fromEntries(forgeCalls) },
          tracker: total(trackerCalls),
        };
      },
    };
  }

  it('the store queries do not grow with the items; each forge read is made once per build', async () => {
    for (let k = 1; k <= 15; k += 1) await seedChange(store, k);
    const small = await world().build();
    for (let k = 16; k <= 45; k += 1) await seedChange(store, k);
    const big = await world().build();
    // Measured with 40 to 45 changes (2026-12-05, dev-pg on a 4-CPU box shared with other builds):
    // 170 to 250 ms and 22 or 23 store queries; before AU-12, 350 ms and 238 queries, with a forge
    // that answers at once (on GitHub, each of its 120 reads was a round trip, one after another).
    expect(big.view.heartbeat.length).toBeGreaterThan(0);
    expect(big.view.autoMerge?.total).toBeGreaterThan(0);
    // V1 plan O1: from the rows the store itself writes; at Solo the owner sees all three.
    expect(big.view.results).toEqual({
      merged: 30,
      timesNeeded: expect.any(Number),
      hoursToLive: expect.any(Number),
      waitingShare: expect.any(Number),
    });
    // No read by one run or item: they are batched, so the count is the same bound at 15 and 45
    // (a read started in a later turn of the event loop is one more batch, never one per row).
    for (const by of [small.store.by, big.store.by]) {
      expect(by.getRun ?? 0).toBe(0);
      expect(by.getWorkItem ?? 0).toBe(0);
      expect(by.listLog ?? 0).toBe(0);
    }
    // Moved from 25 to 26 on purpose (dashboard PRD 8.1): the dashboard fields add one read,
    // `mergedUndos`; their runs and items join the batches above (`getRuns`, `getWorkItems`).
    // Re-measured 2026-12-17 (Postgres 16, a laptop): 23 or 24 queries at 15 and at 45 changes, 90
    // to 100 ms; before the dashboard fields, 22 or 23. The bound keeps the same room as before.
    expect(small.store.total).toBeLessThanOrEqual(26);
    expect(big.store.total).toBeLessThanOrEqual(26);
    expect(big.store.by.mergedUndos).toBe(1);
    // The batches as many as before the dashboard fields (measured at both sizes, with and without
    // them: `getWorkItems` 2, `getRuns` 1 or 2 by the event loop's turns). Here the dashboard reads
    // runs and items other parts read too, so they are remembered; that its own lookups are batched
    // is the unit test's ("the dashboard's lookups are batched").
    for (const by of [small.store.by, big.store.by]) {
      // 2, or 3 on a loaded host: a read that lands one event-loop turn later is one more batch.
      expect(by.getWorkItems).toBeLessThanOrEqual(3);
      expect(by.getRuns).toBeLessThanOrEqual(2);
    }
    // Dashboard PRD 8.1, from the rows and records the store itself writes: the strict week.
    expect(big.view.window.mergedInWeek).toBe(30);
    expect(big.view.ended).toEqual([{ app: APP, state: 'merged', count: 30 }]);
    expect(big.view.failedRuns).toEqual({ total: 15, byReason: [{ app: APP, reason: 'checks', count: 15 }] });
    expect(big.view.steps).toEqual([
      { app: APP, kind: 'build', count: 45, medianMinutes: expect.any(Number) },
      { app: APP, kind: 'verify', count: 45, medianMinutes: expect.any(Number) },
      { app: null, kind: 'build', count: 45, medianMinutes: expect.any(Number) },
      { app: null, kind: 'verify', count: 45, medianMinutes: expect.any(Number) },
    ]);
    expect(big.view.spend).toEqual([]); // the seat reports no cost here
    expect(big.view.takenBack).toEqual([]);
    // Each head's checks once (number 8 and the heartbeat block read the same heads), each
    // published pull request's review events once, each repo's mirror once.
    expect(big.forge.by.checks).toBe(45);
    expect(big.forge.by.reviewEvents).toBe(45);
    expect(big.forge.by.mirror).toBe(1);
    // The target is 300 ms on this database; the bound leaves room for a loaded CI host.
    expect(big.ms).toBeLessThan(3000);
  }, 120_000);

  it('a team with three reviewers sees all three numbers, from the rows the store writes, at no more reads', async () => {
    const team = await world({ team: true }).build();
    // Each request: the owner's accept, and a merge by hand.
    expect(team.view.results).toEqual({
      merged: 30,
      timesNeeded: 2,
      hoursToLive: expect.any(Number),
      waitingShare: expect.any(Number),
    });
    expect(team.store.by.getWorkItem ?? 0).toBe(0);
    expect(team.store.total).toBeLessThanOrEqual(26);
    expect(team.forge.by.reviewEvents).toBe(45);
  }, 60_000);

  it('forge reads run at most six at once; a second build in the cache window reads the forge and the tracker no more', async () => {
    const d = world({ latencyMs: 20 });
    const first = await d.build();
    expect(d.inFlight.max).toBeLessThanOrEqual(DIGEST_FORGE_CONCURRENCY);
    expect(d.inFlight.max).toBeGreaterThan(1);
    // 90 reads of 20 ms one after another took 1.8 s and more; six at a time, well under that.
    expect(first.forge.total).toBeGreaterThanOrEqual(90);
    // Each merged item's facts once. Two round trips an item on GitHub: 15 s a build for 26 items.
    expect(first.tracker).toBe(30);
    const second = await d.build();
    expect(second.forge.total).toBe(0);
    expect(second.tracker).toBe(0);
    expect(second.view).toEqual(first.view);
  }, 60_000);

  it('the build that finds the window over waits for the mirror only; the rest is read again behind it', async () => {
    const d = world({ latencyMs: 20 });
    const first = await d.build();
    d.clock.advance(DIGEST_FORGE_TTL_MS);
    const late = await d.build();
    expect(late.forge.by.mirror).toBe(1);
    // 120 reads of 20 ms, two at a time, are far from done when the digest answers.
    expect((late.forge.by.checks ?? 0) + (late.forge.by.reviewEvents ?? 0) + late.tracker).toBeLessThan(120);
    expect(late.view.heartbeat).toEqual(first.view.heartbeat);
    // Every one of them is read again, once.
    await vi.waitFor(
      () =>
        expect([d.forgeCalls.get('checks'), d.forgeCalls.get('reviewEvents'), total(d.trackerCalls)]).toEqual([
          45, 45, 30,
        ]),
      { timeout: 20_000 },
    );
    await new Promise((r) => setTimeout(r, 100));
    const next = await d.build();
    expect(next.forge.total + next.tracker).toBe(0);
    // Left alone for longer, nothing is answered from memory.
    d.clock.advance(DIGEST_FORGE_TTL_MS * DIGEST_LATE_WINDOWS);
    const cold = await d.build();
    expect([cold.forge.by.checks, cold.forge.by.reviewEvents, cold.tracker]).toEqual([45, 45, 30]);
  }, 60_000);

  it('after the window the old numbers show once more, and the new ones once the reads behind them end', async () => {
    const d = world({ latencyMs: 5 });
    const shown = async () => {
      const { view } = await d.build();
      const released = view.heartbeats?.find((h) => h.app === APP)?.rows.find((r) => r.n === 1);
      return { red: view.heartbeat.find((r) => r.n === 8)?.count, released: released?.count ?? 0 };
    };
    d.github.health = 'success';
    const old = await shown();
    expect(old).toEqual({ red: 0, released: 0 });
    d.github.health = 'failure';
    d.github.released = true;
    expect(await shown()).toEqual(old);
    d.clock.advance(DIGEST_FORGE_TTL_MS);
    expect(await shown()).toEqual(old);
    await vi.waitFor(async () => expect(await shown()).toEqual({ red: 45, released: 30 }), { timeout: 20_000 });
  }, 60_000);
});
