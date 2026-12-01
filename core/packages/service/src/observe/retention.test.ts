// V4-8 Retention (plan-v0.4 §3.4, §3.5): the sweep over a fake store (idempotence, the redaction
// bound, the daily prune, failures kept apart), then on the real store (dev-pg): a live run's brief
// is redacted only after the run ends, and every reader of the text answers `text-expired`
// while `status` still answers (scenario (ap) at the service's level).
import { ApiError, type LogEntryInput, TEXT_TTL_DAYS } from '@asf/api';
import { FakeClock } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { caller, DAY, hasDatabase, makeWorld, queuedRun, RecordingLog, type World } from '../run/testing/env.js';
import { briefRedactionBound, createRetention, PRUNE_EVERY_MS, type RetentionContext } from './index.js';

const HOUR = 60 * 60 * 1000;

/** The store's retention contract in memory: what `deleteExpiredTexts`, `redactBriefs` and `pruneLog` promise. */
class FakeRetentionStore {
  texts: { id: string; expiresAt: number }[] = [];
  briefs: { id: string; createdAt: number; live: boolean; redacted: boolean }[] = [];
  log: LogEntryInput[] = [];
  oldLogRows = 0;
  oldUnsent = 0;
  calls: string[] = [];
  redactBounds: Date[] = [];
  fail = new Set<'texts' | 'briefs' | 'prune' | 'log'>();

  async deleteExpiredTexts(now: Date): Promise<number> {
    this.calls.push('texts');
    if (this.fail.has('texts')) throw new Error('db down');
    const before = this.texts.length;
    this.texts = this.texts.filter((t) => t.expiresAt > now.getTime());
    return before - this.texts.length;
  }
  async redactBriefs(i: { olderThan: Date }): Promise<number> {
    this.calls.push('briefs');
    this.redactBounds.push(i.olderThan);
    if (this.fail.has('briefs')) throw new Error('db down');
    let n = 0;
    for (const b of this.briefs) {
      if (!b.redacted && !b.live && b.createdAt < i.olderThan.getTime()) {
        b.redacted = true;
        n++;
      }
    }
    return n;
  }
  async pruneLog(): Promise<{ rows: number; unsent: number }> {
    this.calls.push('prune');
    if (this.fail.has('prune')) throw new Error('db down');
    const r = { rows: this.oldLogRows, unsent: this.oldUnsent };
    if (r.rows > 0) this.log.push({ event: 'log.pruned', data: r } as LogEntryInput);
    this.oldLogRows = 0;
    this.oldUnsent = 0;
    return r;
  }
  async appendLog(e: LogEntryInput): Promise<number> {
    if (this.fail.has('log')) throw new Error('db down');
    this.log.push(e);
    return this.log.length;
  }
  events(name: string): LogEntryInput[] {
    return this.log.filter((e) => e.event === name);
  }
}

function setup(start = '2026-12-01T09:00:00Z') {
  const store = new FakeRetentionStore();
  const clock = new FakeClock(start);
  const log = new RecordingLog();
  const ctx = { store, clock, log } as unknown as RetentionContext;
  return { store, clock, log, ctx };
}

describe('Retention.sweep (fake store)', () => {
  it('deletes expired text, redacts old briefs, writes one text.expired row; a second sweep changes nothing', async () => {
    const { store, clock, ctx } = setup();
    const t0 = clock.now().getTime();
    store.texts = [
      { id: 'a', expiresAt: t0 + 30 * DAY },
      { id: 'b', expiresAt: t0 + 30 * DAY },
      { id: 'c', expiresAt: t0 + 40 * DAY },
    ];
    store.briefs = [
      { id: 'old', createdAt: t0, live: false, redacted: false },
      { id: 'young', createdAt: t0 + 5 * DAY, live: false, redacted: false },
    ];
    const r = createRetention(ctx);
    clock.advance(31 * DAY);
    expect(await r.sweep()).toEqual({ texts: 2, briefs: 1, logRows: 0 });
    expect(store.events('text.expired')).toEqual([
      {
        event: 'text.expired',
        data: { texts: 2, briefs: 1 },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
      },
    ]);
    // Idempotent: the same time again deletes nothing, redacts nothing, writes nothing.
    expect(await r.sweep()).toEqual({ texts: 0, briefs: 0, logRows: 0 });
    expect(store.events('text.expired')).toHaveLength(1);
    expect(store.briefs.map((b) => b.redacted)).toEqual([true, false]);
  });

  it('redacts briefs created more than TEXT_TTL_DAYS before the service clock', async () => {
    const { store, clock, ctx } = setup();
    await createRetention(ctx).sweep();
    expect(TEXT_TTL_DAYS).toBe(30);
    expect(store.redactBounds).toEqual([new Date(clock.now().getTime() - 30 * DAY)]);
    expect(briefRedactionBound(new Date('2026-12-31T00:00:00Z'))).toEqual(new Date('2026-12-01T00:00:00Z'));
  });

  it('a live run’s brief waits; the first sweep after the run ends redacts it', async () => {
    const { store, clock, ctx } = setup();
    store.briefs = [{ id: 'b', createdAt: clock.now().getTime(), live: true, redacted: false }];
    const r = createRetention(ctx);
    clock.advance(45 * DAY);
    expect((await r.sweep()).briefs).toBe(0);
    expect(store.events('text.expired')).toEqual([]);
    (store.briefs[0] as { live: boolean }).live = false;
    clock.advance(HOUR);
    expect((await r.sweep()).briefs).toBe(1);
    expect(store.events('text.expired').map((e) => e.data)).toEqual([{ texts: 0, briefs: 1 }]);
  });

  it('a sweep that changed nothing writes no row', async () => {
    const { store, ctx } = setup();
    expect(await createRetention(ctx).sweep()).toEqual({ texts: 0, briefs: 0, logRows: 0 });
    expect(store.log).toEqual([]);
  });

  it('prunes the run log on the first sweep, then once a day, and reports the rows', async () => {
    const { store, clock, log, ctx } = setup();
    store.oldLogRows = 7;
    store.oldUnsent = 2;
    const r = createRetention(ctx);
    expect((await r.sweep()).logRows).toBe(7);
    expect(store.events('log.pruned').map((e) => e.data)).toEqual([{ rows: 7, unsent: 2 }]);
    expect(log.lines).toContainEqual({ level: 'info', event: 'observe.log_pruned', fields: { rows: 7, unsent: 2 } });
    store.oldLogRows = 3;
    clock.advance(PRUNE_EVERY_MS - HOUR);
    expect((await r.sweep()).logRows).toBe(0);
    expect(store.calls.filter((c) => c === 'prune')).toHaveLength(1);
    clock.advance(HOUR);
    expect((await r.sweep()).logRows).toBe(3);
    expect(store.calls.filter((c) => c === 'prune')).toHaveLength(2);
    // Every sweep deletes text; only the due ones prune.
    expect(store.calls.filter((c) => c === 'texts')).toHaveLength(3);
  });

  it('a failed part is a warning with its name only; the others still run and a failed prune retries', async () => {
    const { store, clock, log, ctx } = setup();
    const t0 = clock.now().getTime();
    store.texts = [{ id: 'a', expiresAt: t0 }];
    store.briefs = [{ id: 'b', createdAt: t0 - 40 * DAY, live: false, redacted: false }];
    store.fail.add('texts');
    store.fail.add('prune');
    const r = createRetention(ctx);
    clock.advance(HOUR);
    await expect(r.sweep()).resolves.toEqual({ texts: 0, briefs: 1, logRows: 0 });
    expect(store.events('text.expired').map((e) => e.data)).toEqual([{ texts: 0, briefs: 1 }]);
    expect(log.lines.filter((l) => l.level === 'warn')).toEqual([
      { level: 'warn', event: 'observe.retention_failed', fields: { part: 'texts', error: 'Error' } },
      { level: 'warn', event: 'observe.retention_failed', fields: { part: 'log-prune', error: 'Error' } },
    ]);
    store.fail.clear();
    store.oldLogRows = 1;
    clock.advance(HOUR);
    expect(await r.sweep()).toEqual({ texts: 1, briefs: 0, logRows: 1 });
  });

  it('a failing log write still answers the counts', async () => {
    const { store, clock, ctx } = setup();
    store.texts = [{ id: 'a', expiresAt: clock.now().getTime() }];
    store.fail.add('log');
    clock.advance(HOUR);
    await expect(createRetention(ctx).sweep()).resolves.toEqual({ texts: 1, briefs: 0, logRows: 0 });
  });

  it('overlapping calls share one sweep; a getter context is read at sweep time', async () => {
    const { store, ctx } = setup();
    let built = false;
    const r = createRetention(() => {
      built = true;
      return ctx;
    });
    expect(built).toBe(false);
    const [a, b] = await Promise.all([r.sweep(), r.sweep()]);
    expect(a).toBe(b);
    expect(store.calls).toEqual(['texts', 'briefs', 'prune']);
    await r.sweep();
    expect(store.calls.filter((c) => c === 'texts')).toHaveLength(2);
  });
});

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe.skipIf(!hasDatabase)('Retention on the store: 30 days later (ap)', () => {
  it('waits for the live run, then redacts; readers answer text-expired, status still answers', async () => {
    w = await makeWorld('v48_ap');
    const world = w;
    const { item, run } = await queuedRun(world);
    // A run in progress holds its brief (plan §13 call 3; a queued one does not, review m3).
    await world.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const retention = createRetention({ store: world.store, clock: world.clock, log: world.log });
    const eventsBefore = (await world.store.listLog({ workItemId: item.id, limit: 1000 })).map((e) => e.id);
    // A run's text row (v0.8 inv-70: an item has no request text; its words are in the tracker).
    const textId = await world.store.putText(
      'report',
      'a step report',
      new Date(world.clock.now().getTime() + 30 * DAY),
    );

    // Day 31: the text is past `expires_at`; the brief's run is still running (live).
    world.clock.advance(31 * DAY);
    expect(await retention.sweep()).toMatchObject({ texts: 1, briefs: 0 });
    expect(await world.store.getText(textId)).toBeNull();
    const live = await world.store.getAcceptedBrief(item.id);
    expect(live?.redactedAt ?? null).toBeNull();
    expect(live?.body.title).toBe('Add a --json flag to export');

    // The run ends; the next sweep redacts the brief: body `{}`, sha256 and version kept.
    await world.store.moveRun(run.id, {
      from: 'running',
      to: 'cancelled',
      reason: 'killed',
      actor: 'service',
      item: { from: 'running', to: 'cancelled' },
    });
    world.clock.advance(HOUR);
    expect(await retention.sweep()).toMatchObject({ texts: 0, briefs: 1 });
    const redacted = await world.store.getAcceptedBrief(item.id);
    expect(redacted).toMatchObject({ body: {}, sha256: live?.sha256, version: live?.version, acceptedBy: 1001 });
    expect(redacted?.redactedAt).toBeInstanceOf(Date);

    // Idempotent: nothing left to do, no third row.
    expect(await retention.sweep()).toMatchObject({ texts: 0, briefs: 0 });
    const expired = await world.store.listLog({ limit: 1000 });
    expect(expired.filter((e) => e.event === 'text.expired').map((e) => e.data)).toEqual([
      { texts: 1, briefs: 0 },
      { texts: 0, briefs: 1 },
    ]);

    // Readers fail closed.
    const retry = await refusal(world.http.call('retry', { key: item.key }));
    expect([retry.code, retry.rule]).toEqual(['refused', 'text-expired']);
    // An ended item serves no plain session anyway; the takeover read (v0.2) reaches the brief.
    const plain = await refusal(world.http.call('getStepInput', { key: item.key }));
    expect([plain.code, plain.rule]).toEqual(['not-found', 'no-accepted-brief']);
    const takeover = await refusal(world.run.stepInputs.forSession(item.key, { takeoverRunId: run.id }));
    expect([takeover.code, takeover.rule]).toEqual(['refused', 'text-expired']);
    expect(await world.store.listRuns({ workItemId: item.id })).toHaveLength(1);

    // `status` still answers: no title, no brief view, and every log event of the item.
    const status = await world.http.call('status', { key: item.key }, caller('cli'));
    if (status.kind !== 'item') throw new Error('expected an item status');
    expect(status.item.title).toBeNull();
    expect(status.brief).toBeNull();
    const after = status.events.map((e) => e.id);
    for (const id of eventsBefore) expect(after).toContain(id);
  }, 60_000);

  it('review m3: a queued run does not hold its brief; the start check then fails the run text-expired', async () => {
    w = await makeWorld('v48_m3');
    const world = w;
    const { item, run } = await queuedRun(world);
    const retention = createRetention({ store: world.store, clock: world.clock, log: world.log });
    // A paused factory or a backlog: the run is still queued 31 days later.
    world.clock.advance(31 * DAY);
    expect(await retention.sweep()).toMatchObject({ briefs: 1 });
    expect(await world.store.getAcceptedBrief(item.id)).toMatchObject({ body: {} });
    await world.run.worker.tick();
    expect((await world.store.getRun(run.id))?.state).toBe('failed');
    const refused = (await world.store.listLog({ runId: run.id, limit: 1000 })).filter(
      (e) => e.event === 'run.start_refused',
    );
    expect(refused.map((e) => e.data)).toEqual([{ check: 'config-invalid', rules: ['text-expired'] }]);
    expect(world.sandbox.execLog).toEqual([]);
  }, 60_000);
});
