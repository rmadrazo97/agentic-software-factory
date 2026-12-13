// Items, briefs, runs and steps through the port: each state move and its log row commit
// together, and a refused move changes nothing (plan §8, §12; runtime 8).
import { randomUUID } from 'node:crypto';
import { briefSha256, type DraftBrief, type RunLogEntry, type Store, StoreConflictError } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACTOR,
  BRIEF,
  baseUrl,
  createItem,
  DAY,
  freshDatabase,
  newRun,
  OWNER,
  queuedRun,
  type TestDb,
  withAdmin,
} from './testing/db.js';

const STEP_OK = {
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 7,
  reportedCostUsd: 0.25,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 1200,
} as const;

function events(log: RunLogEntry[]): string[] {
  return log.map((e) => e.event);
}

async function conflict(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a StoreConflictError');
}

describe.skipIf(!baseUrl)('lifecycle', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('life');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  // Each case leaves no running step behind: the slot index allows one in the whole database.
  async function endRunningStep(): Promise<void> {
    const step = await s.getRunningStep();
    if (step) await s.finishStep(step.id, { ...STEP_OK, state: 'killed' }, 'service');
  }

  it("records a door's item with its key, tracker ID and requester, no text, and an item.created row", async () => {
    const item = await createItem(s);
    expect(item.key).toMatch(/^GH-[1-9][0-9]*$/);
    expect(item.state).toBe('created');
    expect(item).toMatchObject({ requesterId: OWNER, trackerId: expect.any(String) });
    expect(item).not.toHaveProperty('requestTextId');
    expect(await s.getWorkItemByKey(item.key)).toEqual(item);
    const log = await s.listLog({ workItemId: item.id });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      event: 'item.created',
      decision: 'ok',
      actor: ACTOR,
      data: { key: item.key, app: 'my-app', requesterId: item.requester },
    });
  });

  it('runs request → triage → accept → build → CI → review → merge, logging every move', async () => {
    const item = await createItem(s);
    const triage = await s.startStep({
      runId: null,
      workItemId: item.id,
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    await s.finishStep(triage.id, STEP_OK, 'service');
    const draft = await s.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    expect((await s.getWorkItem(item.id))?.state).toBe('triaged');
    expect((await s.getWorkItem(item.id))?.route).toBe('direct');

    const { brief, run } = await s.acceptBrief({
      briefId: draft.id,
      version: 1,
      sha256: draft.sha256,
      acceptedBy: OWNER,
      at: new Date(),
      run: newRun(item),
      actor: ACTOR,
    });
    expect(brief.status).toBe('accepted');
    expect(brief.acceptedBy).toBe(OWNER);
    expect(run).toMatchObject({ state: 'queued', trigger: 'request', briefId: draft.id, spendNote: 'seat, uncounted' });
    expect(await s.getAcceptedBrief(item.id)).toEqual(brief);
    expect((await s.getActiveRun(item.id))?.id).toBe(run.id);

    const claimed = await s.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: 60_000 });
    expect(claimed?.id).toBe(run.id);
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const hash = 'f'.repeat(64);
    const build = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: hash,
      actor: 'service',
    });
    expect(build.seq).toBe(2);
    expect((await s.findRunningStepByTokenHash(hash))?.id).toBe(build.id);
    expect((await s.getRunningStep())?.id).toBe(build.id);
    const openBefore = await s.countOpenRunPrs('development');
    const ended = await s.finishStep(build.id, STEP_OK, 'service');
    expect(ended).toMatchObject({ state: 'ok', exitCode: 0, turns: 7, reportedCostUsd: 0.25 });
    expect(ended.endedAt).toBeInstanceOf(Date);
    expect(await s.findRunningStepByTokenHash(hash)).toBeNull();
    await s.setStepCommit(build.id, 'b'.repeat(40));
    expect((await s.getStep(build.id))?.commitSha).toBe('b'.repeat(40));

    // Lifecycle review L1: publish records the head and the step's commit in one transaction; a
    // step of another run, or a refused head, writes neither.
    const before = (await s.getRun(run.id))?.headSha ?? null;
    expect((await conflict(s.recordPushedCommit(run.id, randomUUID(), 'c'.repeat(40)))).code).toBe('not-found');
    expect((await s.getRun(run.id))?.headSha ?? null).toBe(before);
    await expect(s.recordPushedCommit(run.id, build.id, 'not-a-sha')).rejects.toThrow();
    expect((await s.getStep(build.id))?.commitSha).toBe('b'.repeat(40));
    expect((await s.getRun(run.id))?.headSha ?? null).toBe(before);
    await s.recordPushedCommit(run.id, build.id, 'c'.repeat(40));
    expect((await s.getStep(build.id))?.commitSha).toBe('c'.repeat(40));
    expect((await s.getRun(run.id))?.headSha).toBe('c'.repeat(40));

    // The step's end added its wall time and turns to the run, in the same transaction.
    expect(await s.getRun(run.id)).toMatchObject({ turns: 7, wallMs: 1200 });
    await s.updateRun(run.id, { headSha: 'b'.repeat(40), prNumber: 7 });
    expect(await s.countOpenRunPrs('development')).toBe(openBefore + 1);
    expect(
      (await conflict(s.moveRun(run.id, { from: 'running', to: 'waiting', waitKind: 'ci', actor: 'service' }))).code,
    ).toBe('state');
    await s.moveRun(run.id, {
      from: 'running',
      to: 'waiting',
      waitKind: 'ci',
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    const reviewBy = new Date(Date.now() + 14 * DAY);
    expect(
      (await conflict(s.moveRun(run.id, { from: 'waiting', to: 'waiting', waitKind: 'review', actor: 'service' })))
        .code,
    ).toBe('state');
    const toReview = await s.moveRun(run.id, {
      from: 'waiting',
      to: 'waiting',
      waitKind: 'review',
      expiresAt: reviewBy,
      actor: 'service',
      item: { from: 'running', to: 'in_review' },
    });
    expect(toReview).toMatchObject({ state: 'waiting', waitKind: 'review', expiresAt: reviewBy });
    const patched = await s.updateRun(run.id, { tier: 'full-review' });
    expect(patched).toMatchObject({ prNumber: 7, tier: 'full-review', turns: 7, wallMs: 1200 });
    const done = await s.moveRun(run.id, {
      from: 'waiting',
      to: 'done',
      actor: 'forge:99',
      item: { from: 'in_review', to: 'merged' },
    });
    expect(done).toMatchObject({ state: 'done', waitKind: null, reason: null, expiresAt: null });
    expect((await s.getWorkItem(item.id))?.state).toBe('merged');
    expect(await s.countOpenRunPrs('development')).toBe(openBefore);

    const log = await s.listLog({ workItemId: item.id });
    expect(events(log)).toEqual([
      'item.created',
      'step.started',
      'step.ended',
      'brief.drafted',
      'item.transition',
      'brief.accepted',
      'run.created',
      'item.transition',
      'run.claimed',
      'run.transition',
      'item.transition',
      'step.started',
      'step.ended',
      'run.transition',
      'run.transition',
      'item.transition',
      'run.transition',
      'item.transition',
    ]);
    expect(log.map((e) => e.id)).toEqual([...log.map((e) => e.id)].sort((a, b) => a - b));
    expect(log.at(-1)).toMatchObject({ actor: 'forge:99', data: { from: 'in_review', to: 'merged' } });
    expect(await s.listLog({ runId: run.id, afterId: log.at(-3)?.id })).toHaveLength(2);
  });

  it('refuses a move from an unexpected state or one the transition table forbids, writing nothing', async () => {
    const { item, run } = await queuedRun(s);
    const before = await s.listLog({ workItemId: item.id });
    expect(
      (
        await conflict(
          s.moveRun(run.id, {
            from: 'running',
            to: 'waiting',
            waitKind: 'ci',
            expiresAt: new Date(Date.now() + DAY),
            actor: 'service',
          }),
        )
      ).code,
    ).toBe('state');
    expect((await conflict(s.moveRun(run.id, { from: 'queued', to: 'done', actor: 'service' }))).code).toBe('state');
    expect((await conflict(s.moveItem(item.id, { from: 'queued', to: 'merged', actor: 'service' }))).code).toBe(
      'state',
    );
    expect((await conflict(s.moveRun(run.id, { from: 'queued', to: 'failed', actor: 'service' }))).code).toBe('state');
    // The run moves but the item move is refused: the whole call rolls back.
    expect(
      (
        await conflict(
          s.moveRun(run.id, {
            from: 'queued',
            to: 'running',
            actor: 'service',
            item: { from: 'triaged', to: 'queued' },
          }),
        )
      ).code,
    ).toBe('state');
    expect((await s.getRun(run.id))?.state).toBe('queued');
    expect(await s.listLog({ workItemId: item.id })).toEqual(before);
    expect(
      (
        await conflict(
          s.moveRun('00000000-0000-4000-8000-000000000000', { from: 'queued', to: 'running', actor: 'service' }),
        )
      ).code,
    ).toBe('not-found');
  });

  it('carries the reason onto a failed run, its item and both log rows', async () => {
    const { item, run } = await queuedRun(s);
    const failed = await s.moveRun(run.id, {
      from: 'queued',
      to: 'failed',
      reason: 'ci-check',
      actor: 'service',
      item: { from: 'queued', to: 'failed' },
    });
    expect(failed).toMatchObject({ state: 'failed', reason: 'ci-check' });
    // The item keeps the reason too (v0.1 close-out: a failed triage has no run to carry it).
    expect((await s.getWorkItem(item.id))?.reason).toBe('ci-check');
    const tail = (await s.listLog({ workItemId: item.id })).slice(-2);
    expect(tail.map((e) => [e.event, e.decision, e.reason])).toEqual([
      ['run.transition', 'failed', 'ci-check'],
      ['item.transition', 'failed', 'ci-check'],
    ]);
    // Issue #12: no check named, none written.
    expect(tail[0]?.data).toEqual({ from: 'queued', to: 'failed', waitKind: null });
  });

  it('issue #12: writes a failure’s check on its run.transition row, and refuses one on any other move', async () => {
    const { item, run } = await queuedRun(s);
    expect(
      (await conflict(s.moveRun(run.id, { from: 'queued', to: 'running', check: 'no-change', actor: 'service' }))).code,
    ).toBe('state');
    expect((await s.getRun(run.id))?.state).toBe('queued');
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'failed',
      reason: 'harness',
      check: 'report-parse',
      actor: 'service',
      item: { from: 'queued', to: 'failed' },
    });
    const row = (await s.listLog({ workItemId: item.id })).find(
      (e) => e.event === 'run.transition' && e.data.to === 'failed',
    );
    expect(row?.reason).toBe('harness');
    expect(row?.data).toEqual({ from: 'queued', to: 'failed', waitKind: null, check: 'report-parse' });
  });

  describe('briefs', () => {
    const other: DraftBrief = { ...BRIEF, title: 'Second draft', route: 'brief' };

    it('supersedes older drafts and accepts only the latest, at its version and hash, unexpired', async () => {
      const item = await createItem(s);
      const mk = (body: DraftBrief, expiresAt = new Date(Date.now() + DAY)) =>
        s.insertDraftBrief({ workItemId: item.id, body, sha256: briefSha256(body), expiresAt, actor: 'service' });
      const v1 = await mk(BRIEF);
      const v2 = await mk(other);
      expect(v2.version).toBe(2);
      expect((await s.getBrief(v1.id))?.status).toBe('superseded');
      expect((await s.getLatestBrief(item.id))?.id).toBe(v2.id);
      const accept = (over: Partial<{ briefId: string; version: number; sha256: string; at: Date }>) =>
        s.acceptBrief({
          briefId: v2.id,
          version: 2,
          sha256: v2.sha256,
          acceptedBy: OWNER,
          at: new Date(),
          run: newRun(item),
          actor: ACTOR,
          ...over,
        });
      expect((await conflict(accept({ briefId: v1.id, version: 1, sha256: v1.sha256 }))).code).toBe('state');
      expect((await conflict(accept({ version: 1 }))).code).toBe('version');
      expect((await conflict(accept({ sha256: 'c'.repeat(64) }))).code).toBe('sha');
      expect((await conflict(accept({ at: new Date(Date.now() + 2 * DAY) }))).code).toBe('state');
      expect(await s.getAcceptedBrief(item.id)).toBeNull();
      expect(await s.getActiveRun(item.id)).toBeNull();
      const ok = await accept({});
      expect(ok.brief.status).toBe('accepted');
      // A second accept, or a new draft after accept, is refused.
      expect((await conflict(accept({}))).code).toBe('state');
      expect((await conflict(mk(BRIEF))).code).toBe('state');
    });

    it('refuses a draft whose hash is not the hash of its body, or whose shape is wrong', async () => {
      const item = await createItem(s);
      await expect(
        s.insertDraftBrief({
          workItemId: item.id,
          body: BRIEF,
          sha256: 'd'.repeat(64),
          expiresAt: new Date(Date.now() + DAY),
          actor: 'service',
        }),
      ).rejects.toMatchObject({ name: 'StoreInputError', code: 'brief' });
      const bad = { ...BRIEF, acceptance: [] } as DraftBrief;
      await expect(
        s.insertDraftBrief({
          workItemId: item.id,
          body: bad,
          sha256: briefSha256(bad),
          expiresAt: new Date(Date.now() + DAY),
          actor: 'service',
        }),
      ).rejects.toMatchObject({ name: 'StoreInputError', code: 'brief' });
      expect(await s.getLatestBrief(item.id)).toBeNull();
    });

    it('lists expired drafts of triaged items only', async () => {
      const item = await createItem(s);
      const past = new Date(Date.now() - 1000);
      const d = await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: past,
        actor: 'service',
      });
      const ids = (await s.listExpiredDrafts(new Date())).map((b) => b.id);
      expect(ids).toContain(d.id);
      await s.moveItem(item.id, { from: 'triaged', to: 'cancelled', reason: 'expired', actor: 'service' });
      expect((await s.listExpiredDrafts(new Date())).map((b) => b.id)).not.toContain(d.id);
    });
  });

  describe('retry', () => {
    it('creates a new queued run from the accepted brief and reports trigger retry', async () => {
      const { item, run } = await queuedRun(s);
      expect((await conflict(s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), actor: ACTOR }))).code).toBe(
        'state',
      );
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'failed',
        reason: 'sandbox',
        actor: 'service',
        item: { from: 'queued', to: 'failed' },
      });
      expect((await s.getWorkItem(item.id))?.reason).toBe('sandbox');
      const retry = await s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), actor: ACTOR });
      expect(retry).toMatchObject({ state: 'queued', trigger: 'retry', briefId: run.briefId });
      // A retry clears the item's reason with the move out of `failed`.
      expect((await s.getWorkItem(item.id))?.reason).toBeNull();
      expect((await s.getRun(retry.id))?.trigger).toBe('retry');
      expect((await s.getRun(run.id))?.trigger).toBe('request');
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
      const created = (await s.listLog({ runId: retry.id })).find((e) => e.event === 'run.created');
      expect(created?.data).toEqual({ trigger: 'retry', briefId: run.briefId, startFrom: 'base', sessionPr: null });
      expect((await s.listRuns({ workItemId: item.id })).map((r) => r.id)).toEqual([retry.id, run.id]);
    });

    it('keeps what the owner answered for the same brief, while the texts can be read', async () => {
      const failed = async (expires: string) => {
        const { item, run } = await queuedRun(s);
        await withAdmin(db.url, async (c) => {
          const text = async (kind: string, until: string) =>
            (
              await c.query(
                `INSERT INTO run_text (kind, body, expires_at) VALUES ($1, '[]', now() + $2::interval) RETURNING id`,
                [kind, until],
              )
            ).rows[0].id;
          await c.query('UPDATE runs SET question_text_id = $2, answer_text_id = $3 WHERE id = $1', [
            run.id,
            await text('question', '1 day'),
            await text('answer', expires),
          ]);
        });
        const to = { from: 'queued', to: 'failed' } as const;
        await s.moveRun(run.id, { ...to, reason: 'sandbox', actor: 'service', item: to });
        return {
          before: await s.getRun(run.id),
          retry: await s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), actor: ACTOR }),
        };
      };
      const kept = await failed('1 day');
      expect(kept.before?.answerTextId).toBeTruthy();
      expect(kept.retry.questionTextId).toBe(kept.before?.questionTextId);
      expect(kept.retry.answerTextId).toBe(kept.before?.answerTextId);
      // Half a pair would stop the build: an expired answer leaves both out.
      const gone = await failed('-1 minute');
      expect(gone.retry.questionTextId ?? null).toBeNull();
      expect(gone.retry.answerTextId ?? null).toBeNull();
    });

    it('GH-136: moves a failed item back to created only when it has no run and no brief', async () => {
      // A failed triage: no run, no brief.
      const triage = await createItem(s);
      await s.moveItem(triage.id, { from: 'created', to: 'failed', reason: 'harness', actor: 'service' });
      expect(await s.moveItem(triage.id, { from: 'failed', to: 'created', actor: ACTOR })).toMatchObject({
        state: 'created',
        reason: null,
      });

      // A failed item with a brief (and no run) is refused, and nothing moves.
      const briefed = await createItem(s);
      await s.insertDraftBrief({
        workItemId: briefed.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
      await withAdmin(db.url, (c) =>
        c.query(`UPDATE work_items SET state = 'failed', reason = 'harness' WHERE id = $1`, [briefed.id]),
      );
      const before = await s.listLog({ workItemId: briefed.id });
      const err = await conflict(s.moveItem(briefed.id, { from: 'failed', to: 'created', actor: ACTOR }));
      expect(err.code).toBe('state');
      expect(await s.getWorkItem(briefed.id)).toMatchObject({ state: 'failed', reason: 'harness' });
      expect(await s.listLog({ workItemId: briefed.id })).toEqual(before);
    });
  });

  describe('latestItemLog (GH-136)', () => {
    it("finds the item's newest row of an event, by step and data, past 1,000 older rows", async () => {
      const item = await createItem(s);
      const step = await s.startStep({
        runId: null,
        workItemId: item.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      await s.finishStep(step.id, { ...STEP_OK, state: 'failed', errorCode: 'max-turns' }, 'service');
      await s.moveItem(item.id, { from: 'created', to: 'failed', reason: 'harness', actor: 'service' });
      const first = await s.moveItem(item.id, { from: 'failed', to: 'created', actor: ACTOR });
      expect(first.state).toBe('created');
      await s.moveItem(item.id, { from: 'created', to: 'failed', reason: 'harness', actor: 'service' });
      // More than 1,000 older rows of the item.
      await withAdmin(db.url, (c) =>
        c.query(
          `INSERT INTO run_log (work_item_id, event, decision, actor, data)
           SELECT $1, 'request.refused', 'refused', 'service', '{"requesterId":null,"check":"not-owner"}'::jsonb
             FROM generate_series(1, 1100)`,
          [item.id],
        ),
      );
      await s.moveItem(item.id, { from: 'failed', to: 'created', actor: ACTOR });
      const all: RunLogEntry[] = [];
      for (let afterId = 0; ; ) {
        const page = await s.listLog({ workItemId: item.id, afterId });
        all.push(...page);
        if (page.length < 1000) break;
        afterId = page.at(-1)?.id ?? afterId;
      }
      expect(all.length).toBeGreaterThan(1000);
      const retries = all.filter(
        (r) => r.event === 'item.transition' && r.data.from === 'failed' && r.data.to === 'created',
      );
      expect(retries).toHaveLength(2);

      const latest = await s.latestItemLog({
        workItemId: item.id,
        event: 'item.transition',
        data: { from: 'failed', to: 'created' },
      });
      expect(latest?.id).toBe(retries.at(-1)?.id);
      const ended = await s.latestItemLog({ workItemId: item.id, event: 'step.ended', stepId: step.id });
      expect(ended).toMatchObject({ stepId: step.id, data: { errorCode: 'max-turns' } });
      expect(await s.latestItemLog({ workItemId: item.id, event: 'step.ended', stepId: randomUUID() })).toBeNull();
      expect(await s.latestItemLog({ workItemId: 'not-a-uuid', event: 'step.ended' })).toBeNull();
    });
  });

  describe('latestRunLog (GH-144)', () => {
    it("finds the run's newest row of an event, and none of another run's", async () => {
      const { item, run } = await queuedRun(s);
      const other = await queuedRun(s);
      const noChange = (runId: string, workItemId: string, reason: string) =>
        s.appendLog({
          event: 'run.no_change',
          data: { kind: 'no-change', reason, next: 'close' },
          workItemId,
          runId,
          stepId: null,
          decision: 'info',
          reason: null,
          actor: 'service',
        });
      expect(await s.latestRunLog({ runId: run.id, event: 'run.no_change' })).toBeNull();
      await noChange(run.id, item.id, 'first');
      const latest = await noChange(run.id, item.id, 'latest');
      await noChange(other.run.id, other.item.id, 'other run');
      expect(await s.latestRunLog({ runId: run.id, event: 'run.no_change' })).toMatchObject({
        id: latest,
        runId: run.id,
        data: { reason: 'latest' },
      });
      const has = (field: string) => s.latestRunLog({ runId: run.id, event: 'run.no_change', has: field });
      expect(await has('reason')).toMatchObject({ id: latest });
      expect(await has('other')).toBeNull();
      expect(await s.latestRunLog({ runId: 'not-a-uuid', event: 'run.no_change' })).toBeNull();
    });
  });

  describe('steps', () => {
    it('allows one running step in the whole database (the slot index), triage included', async () => {
      const a = await createItem(s);
      const b = await createItem(s);
      const first = await s.startStep({
        runId: null,
        workItemId: a.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      const second = s.startStep({
        runId: null,
        workItemId: b.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      expect((await conflict(second)).code).toBe('unique');
      expect(await s.listSteps({ workItemId: b.id })).toEqual([]);
      await s.finishStep(first.id, STEP_OK, 'service');
      expect((await conflict(s.finishStep(first.id, STEP_OK, 'service'))).code).toBe('state');
    });

    it('decision 93: one running step per slot; slots 2..4 each hold their own; slot 1 by default', async () => {
      await endRunningStep();
      const [a, b, c] = [await createItem(s), await createItem(s), await createItem(s)];
      const triage = (workItemId: string, slot?: number) =>
        s.startStep({ runId: null, workItemId, kind: 'triage', mcpTokenHash: null, actor: 'service', slot });
      const one = await triage(a.id);
      expect(one.slot).toBe(1);
      const two = await triage(b.id, 2);
      expect(two.slot).toBe(2);
      expect((await conflict(triage(c.id, 2))).code).toBe('unique');
      expect((await conflict(triage(c.id, 1))).code).toBe('unique');
      expect((await s.getRunningSteps()).map((x) => [x.id, x.slot])).toEqual([
        [one.id, 1],
        [two.id, 2],
      ]);
      expect((await s.getRunningStep())?.id).toBe(one.id);
      for (const bad of [0, 5, 1.5]) await expect(triage(c.id, bad)).rejects.toThrow();
      await s.finishStep(one.id, STEP_OK, 'service');
      expect((await s.getRunningStep())?.id).toBe(two.id);
      await s.finishStep(two.id, STEP_OK, 'service');
      expect(await s.getRunningSteps()).toEqual([]);
    });

    it('refuses a triage step with a run and a build step without one', async () => {
      const { item, run } = await queuedRun(s);
      await expect(
        s.startStep({ runId: run.id, workItemId: item.id, kind: 'triage', mcpTokenHash: null, actor: 'service' }),
      ).rejects.toMatchObject({ code: 'step' });
      await expect(
        s.startStep({ runId: null, workItemId: item.id, kind: 'build', mcpTokenHash: null, actor: 'service' }),
      ).rejects.toMatchObject({ code: 'step' });
      const other = await createItem(s);
      expect(
        (
          await conflict(
            s.startStep({ runId: run.id, workItemId: other.id, kind: 'build', mcpTokenHash: null, actor: 'service' }),
          )
        ).code,
      ).toBe('not-found');
    });

    it('counts runs by the start of their first step', async () => {
      await endRunningStep();
      const since = new Date(Date.now() - 1000);
      const before = await s.countRunsStartedSince(since);
      const { item, run } = await queuedRun(s);
      expect(await s.countRunsStartedSince(since)).toBe(before);
      const step = await s.startStep({
        runId: run.id,
        workItemId: item.id,
        kind: 'build',
        mcpTokenHash: null,
        actor: 'service',
      });
      expect(await s.countRunsStartedSince(since)).toBe(before + 1);
      expect(await s.countRunsStartedSince(new Date(Date.now() + DAY))).toBe(0);
      await s.finishStep(step.id, STEP_OK, 'service');
    });
  });

  describe('failInterrupted', () => {
    it('fails running steps and runs (interrupted) and their items; leaves waiting runs alone', async () => {
      await endRunningStep();
      const live = await queuedRun(s);
      const waiting = await queuedRun(s);
      for (const r of [live, waiting]) {
        await s.moveRun(r.run.id, {
          from: 'queued',
          to: 'running',
          actor: 'service',
          item: { from: 'queued', to: 'running' },
        });
      }
      await s.moveRun(waiting.run.id, {
        from: 'running',
        to: 'waiting',
        waitKind: 'ci',
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
      const step = await s.startStep({
        runId: live.run.id,
        workItemId: live.item.id,
        kind: 'build',
        mcpTokenHash: null,
        actor: 'service',
      });

      const moved = await s.failInterrupted('service');
      expect(moved.map((r) => [r.id, r.state, r.reason])).toEqual([[live.run.id, 'failed', 'interrupted']]);
      expect((await s.getStep(step.id))?.state).toBe('failed');
      expect(await s.getRunningStep()).toBeNull();
      expect((await s.getWorkItem(live.item.id))?.state).toBe('failed');
      expect((await s.getRun(waiting.run.id))?.state).toBe('waiting');
      const tail = (await s.listLog({ workItemId: live.item.id })).slice(-3);
      expect(tail.map((e) => [e.event, e.reason])).toEqual([
        ['step.ended', null],
        ['run.transition', 'interrupted'],
        ['item.transition', 'interrupted'],
      ]);
      expect(await s.failInterrupted('service')).toEqual([]);
    });
  });

  describe('tx', () => {
    it('commits every call on q together, or none', async () => {
      const { item, run } = await queuedRun(s);
      await expect(
        s.tx(async (q) => {
          await q.moveRun(run.id, { from: 'queued', to: 'running', actor: 'service' });
          await q.moveItem(item.id, { from: 'queued', to: 'running', actor: 'service' });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await s.getRun(run.id))?.state).toBe('queued');
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');

      await s.tx(async (q) => {
        await q.moveRun(run.id, { from: 'queued', to: 'running', actor: 'service' });
        // A refused call inside the transaction leaves the rest intact (savepoint).
        expect((await conflict(q.moveItem(item.id, { from: 'created', to: 'triaged', actor: 'service' }))).code).toBe(
          'state',
        );
        // A nested tx and a store call inside the transaction join it.
        await s.tx((q2) => q2.moveItem(item.id, { from: 'queued', to: 'running', actor: 'service' }));
        expect((await s.getWorkItem(item.id))?.state).toBe('running');
      });
      expect((await s.getRun(run.id))?.state).toBe('running');
      expect((await s.getWorkItem(item.id))?.state).toBe('running');
    });

    it('serialises concurrent calls on one transaction', async () => {
      const a = await queuedRun(s);
      const b = await queuedRun(s);
      await s.tx(async (q) => {
        await Promise.all([
          q.moveRun(a.run.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' }),
          q.moveRun(b.run.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' }),
          q.moveRun(a.run.id, { from: 'running', to: 'failed', reason: 'killed', actor: 'service' }).catch(() => null),
        ]);
      });
      expect((await s.getRun(a.run.id))?.state).toBe('cancelled');
      expect((await s.getRun(b.run.id))?.state).toBe('cancelled');
    });
  });

  it('returns null for unknown or malformed ids', async () => {
    expect(await s.getWorkItem('not-a-uuid')).toBeNull();
    expect(await s.getRun('00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await s.getBrief('x')).toBeNull();
    expect(await s.getStep('x')).toBeNull();
    expect(await s.getText('x')).toBeNull();
    expect(await s.findRunningStepByTokenHash('short')).toBeNull();
    expect(await s.listRuns({ workItemId: 'x' })).toEqual([]);
  });

  it('filters lists by state, app and wait kind', async () => {
    const { item } = await queuedRun(s, 'other-app');
    expect((await s.listWorkItems({ app: 'other-app' })).map((i) => i.id)).toEqual([item.id]);
    expect((await s.listWorkItems({ states: ['merged'] })).every((i) => i.state === 'merged')).toBe(true);
    expect((await s.listRuns({ app: 'other-app', states: ['queued'] })).map((r) => r.workItemId)).toEqual([item.id]);
    expect((await s.listRuns({ waitKind: 'review' })).every((r) => r.waitKind === 'review')).toBe(true);
    expect(await s.listWorkItems({ limit: 1 })).toHaveLength(1);
  });
});
