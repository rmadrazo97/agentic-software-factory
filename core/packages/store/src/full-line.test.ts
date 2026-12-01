// V3-1 acceptance (plan-v0.3 §5 `store.ts`, §8 V3-1 row): the six v0.3 queries on Postgres.
// A fourth requeue is refused; an answer needs every open question; Program children are created
// once per run. Every refusal writes nothing.
import { type BriefBody, briefSha256, type DraftBrief, type Store, StoreConflictError, type WorkItem } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { ACTOR, baseUrl, DAY, freshDatabase, OWNER, queuedRun, SHA, type TestDb, withAdmin } from './testing/db.js';

const HEAD = 'b'.repeat(40);

async function conflict(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a StoreConflictError');
}

const later = (days: number) => new Date(Date.now() + days * DAY);

describe.skipIf(!baseUrl)('v0.3 store queries', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('full');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function runningRun(app = 'my-app') {
    const r = await queuedRun(s, app);
    const run = await s.moveRun(r.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    return { item: r.item, run };
  }

  async function routed(item: WorkItem, route: 'spec' | 'program') {
    await withAdmin(db.url, async (c) => {
      await c.query(`UPDATE briefs SET body = jsonb_set(body, '{route}', to_jsonb($2::text)) WHERE work_item_id = $1`, [
        item.id,
        route,
      ]);
      await c.query('UPDATE work_items SET route = $2 WHERE id = $1', [item.id, route]);
    });
  }

  const park = (runId: string, count = 3) =>
    s.parkRun({
      runId,
      wait: { kind: 'answer', maskedQuestionsJson: JSON.stringify(Array(count).fill({ text: 'q' })), count },
      expiresAt: later(14),
      actor: 'service',
    });

  describe('parkRun and answerRun', () => {
    it('parks on answer: run waiting, item running, questions stored, no answer text logged', async () => {
      const { item, run } = await runningRun();
      const parked = await park(run.id);
      expect(parked).toMatchObject({ state: 'waiting', waitKind: 'answer' });
      expect(parked.expiresAt).not.toBeNull();
      expect(parked.questionTextId).not.toBeNull();
      expect(await s.getText(parked.questionTextId ?? '')).toContain('"q"');
      expect((await s.getWorkItem(item.id))?.state).toBe('running');
      const events = (await s.listLog({ runId: run.id })).map((e) => e.event);
      expect(events.slice(-2)).toEqual(['run.parked', 'run.transition']);
    });

    it('an answer needs every open question; a partial one writes nothing', async () => {
      const { item, run } = await runningRun();
      await park(run.id, 3);
      const before = await s.listLog({ runId: run.id });
      const answer = (count: number) =>
        s.answerRun({
          runId: run.id,
          maskedAnswersJson: JSON.stringify([{ n: 1, text: 'secret-free answer' }]),
          count,
          textExpiresAt: later(30),
          actor: ACTOR,
        });
      expect((await conflict(answer(2))).code).toBe('incomplete');
      expect((await conflict(answer(4))).code).toBe('incomplete');
      expect(await s.listLog({ runId: run.id })).toEqual(before);
      expect(await s.getRun(run.id)).toMatchObject({ state: 'waiting', answerTextId: null });

      const answered = await answer(3);
      expect(answered).toMatchObject({ state: 'queued', waitKind: null, expiresAt: null, claimedBy: null });
      expect(await s.getText(answered.answerTextId ?? '')).toContain('secret-free answer');
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
      const log = await s.listLog({ runId: run.id, afterId: before.at(-1)?.id ?? 0 });
      expect(log.map((e) => e.event)).toEqual(['run.answered', 'run.transition', 'item.transition']);
      expect(log[0]?.data).toEqual({ count: 3 });
      expect(JSON.stringify(log)).not.toContain('secret-free answer');
      // Answered once: the run no longer waits.
      expect((await conflict(answer(3))).code).toBe('state');
    });

    it('refuses an answer to a run not parked on answer, and a park of a run not running', async () => {
      const { run } = await runningRun();
      const answer = s.answerRun({
        runId: run.id,
        maskedAnswersJson: '[]',
        count: 1,
        textExpiresAt: later(30),
        actor: ACTOR,
      });
      expect((await conflict(answer)).code).toBe('state');
      await park(run.id, 1);
      expect((await conflict(park(run.id, 1))).code).toBe('state');
    });

    it('M2 (fix round): an answer keeps the questions as long as the answers, past the wait deadline', async () => {
      const { run } = await runningRun();
      const parked = await park(run.id, 2);
      await s.answerRun({
        runId: run.id,
        maskedAnswersJson: JSON.stringify([{ n: 1 }, { n: 2 }]),
        count: 2,
        textExpiresAt: later(30),
        actor: ACTOR,
      });
      // The hourly text sweep a day after the park's 14 days leaves the questions.
      await s.deleteExpiredTexts(later(15));
      expect(await s.getText(parked.questionTextId ?? '')).not.toBeNull();
      await s.deleteExpiredTexts(later(31));
      expect((await s.getRun(run.id))?.questionTextId).toBeNull();
    });

    it('refuses an answer after the wait has expired', async () => {
      const { run } = await runningRun();
      await park(run.id, 1);
      await withAdmin(db.url, (c) =>
        c.query(`UPDATE runs SET expires_at = now() - interval '1 second' WHERE id = $1`, [run.id]),
      );
      const answer = s.answerRun({
        runId: run.id,
        maskedAnswersJson: '[]',
        count: 1,
        textExpiresAt: later(30),
        actor: ACTOR,
      });
      expect((await conflict(answer)).code).toBe('state');
    });

    it('refuses a question count outside 1 to 5 and text that is not JSON, before writing', async () => {
      const { run } = await runningRun();
      const bad = (maskedQuestionsJson: string, count: number) =>
        s.parkRun({
          runId: run.id,
          wait: { kind: 'answer', maskedQuestionsJson, count },
          expiresAt: later(14),
          actor: 'service',
        });
      await expect(bad('[]', 0)).rejects.toBeInstanceOf(StoreInputError);
      await expect(bad('[]', 6)).rejects.toBeInstanceOf(StoreInputError);
      await expect(bad('not json', 1)).rejects.toBeInstanceOf(StoreInputError);
      expect(await s.getRun(run.id)).toMatchObject({ state: 'running' });
    });
  });

  describe('parkRun on accept and resumeWithBrief', () => {
    async function changed() {
      const { item, run } = await runningRun();
      await routed(item, 'spec');
      const old = await s.getAcceptedBrief(item.id);
      const draft: BriefBody = { ...(old?.body as BriefBody), acceptance: ['GET /health returns 200', 'and a body'] };
      const parked = await s.parkRun({
        runId: run.id,
        wait: { kind: 'accept', draft, sha256: briefSha256(draft), draftExpiresAt: later(14) },
        expiresAt: later(14),
        actor: 'service',
      });
      const brief = await s.getLatestBrief(item.id);
      if (!brief || !old) throw new Error('no brief');
      return { item, run: parked, old, brief };
    }

    it('stores the changed criteria as a new draft and waits on accept', async () => {
      const { item, run, old, brief } = await changed();
      expect(run).toMatchObject({ state: 'waiting', waitKind: 'accept', briefId: old.id });
      expect(brief).toMatchObject({ status: 'draft', version: old.version + 1 });
      expect((await s.getAcceptedBrief(item.id))?.id).toBe(old.id);
      const events = (await s.listLog({ runId: run.id })).map((e) => e.event);
      expect(events.slice(-3)).toEqual(['brief.drafted', 'brief.changed', 'run.transition']);
    });

    it('resumes with the stored draft: old superseded, run on the new brief, both queued', async () => {
      const { item, run, old, brief } = await changed();
      const accept = (o: Partial<{ version: number; sha256: string; at: Date }> = {}) =>
        s.resumeWithBrief({
          runId: run.id,
          briefId: brief.id,
          version: o.version ?? brief.version,
          sha256: o.sha256 ?? brief.sha256,
          acceptedBy: OWNER,
          at: o.at ?? new Date(),
          actor: ACTOR,
        });
      expect((await conflict(accept({ version: brief.version - 1 }))).code).toBe('version');
      expect((await conflict(accept({ sha256: 'f'.repeat(64) }))).code).toBe('sha');
      expect((await conflict(accept({ at: later(15) }))).code).toBe('state');
      expect((await s.getAcceptedBrief(item.id))?.id).toBe(old.id);

      const out = await accept();
      expect(out.brief).toMatchObject({ id: brief.id, status: 'accepted', acceptedBy: OWNER });
      expect(out.run).toMatchObject({ state: 'queued', briefId: brief.id, waitKind: null });
      expect((await s.getBrief(old.id))?.status).toBe('superseded');
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
      expect((await conflict(accept())).code).toBe('state');
    });

    it('refuses to resume a run waiting on answers, and a brief of another item', async () => {
      const { run } = await runningRun();
      await park(run.id, 1);
      const other = await changed();
      const accept = s.resumeWithBrief({
        runId: run.id,
        briefId: other.brief.id,
        version: other.brief.version,
        sha256: other.brief.sha256,
        acceptedBy: OWNER,
        at: new Date(),
        actor: ACTOR,
      });
      expect((await conflict(accept)).code).toBe('state');
      const cross = s.resumeWithBrief({
        runId: other.run.id,
        briefId: (await s.getAcceptedBrief(run.workItemId))?.id ?? '',
        version: 1,
        sha256: 'f'.repeat(64),
        acceptedBy: OWNER,
        at: new Date(),
        actor: ACTOR,
      });
      expect((await conflict(cross)).code).toBe('not-found');
    });

    it('refuses a changed draft whose hash or route does not match', async () => {
      const { item, run } = await runningRun();
      await routed(item, 'spec');
      const body = (await s.getAcceptedBrief(item.id))?.body as BriefBody;
      const wrongRoute: BriefBody = { ...body, route: 'brief' };
      const p = (draft: BriefBody, sha256: string) =>
        s.parkRun({
          runId: run.id,
          wait: { kind: 'accept', draft, sha256, draftExpiresAt: later(14) },
          expiresAt: later(14),
          actor: 'service',
        });
      await expect(p(body, 'f'.repeat(64))).rejects.toBeInstanceOf(StoreInputError);
      await expect(p(wrongRoute, briefSha256(wrongRoute))).rejects.toBeInstanceOf(StoreInputError);
      expect(await s.getRun(run.id)).toMatchObject({ state: 'running' });
      expect((await s.getLatestBrief(item.id))?.status).toBe('accepted');
    });
  });

  describe('requeueRun', () => {
    const requeue = (runId: string, fromSha: string | null, now = new Date()) =>
      s.requeueRun({ runId, fromSha, stepCapMs: 60_000, now, actor: 'service' });

    async function crashedStep(runId: string, workItemId: string, startedAgoMs: number) {
      const step = await s.startStep({ runId, workItemId, kind: 'build', mcpTokenHash: null, actor: 'service' });
      await withAdmin(db.url, (c) =>
        c.query(
          // Started that long ago and seen running (its heartbeat) until now: the crash just came.
          `UPDATE run_steps SET started_at = now() - make_interval(secs => $2::double precision / 1000), seen_at = now()
           WHERE id = $1`,
          [step.id, startedAgoMs],
        ),
      );
      return step;
    }

    it('ends the stale step killed with capped wall time and queues run and item, three times; a fourth is refused', async () => {
      const { item, run } = await runningRun();
      for (const attempt of [1, 2, 3]) {
        const step = await crashedStep(run.id, item.id, attempt === 1 ? 5_000 : 10 * 60_000);
        const before = (await s.getRun(run.id))?.wallMs ?? 0;
        const queued = await requeue(run.id, null);
        expect(queued).toMatchObject({ state: 'queued', attempts: attempt, claimedBy: null });
        expect((await s.getWorkItem(item.id))?.state).toBe('queued');
        expect(await s.getStep(step.id)).toMatchObject({ state: 'killed' });
        const added = queued.wallMs - before;
        if (attempt === 1) {
          expect(added).toBeGreaterThanOrEqual(4_000);
          expect(added).toBeLessThan(60_000);
        } else {
          expect(added).toBe(60_000);
        }
        const log = await s.listLog({ runId: run.id });
        const requeued = log.filter((e) => e.event === 'run.requeued').at(-1);
        expect(requeued?.data).toEqual({ attempt, fromSha: null });
        await s.moveRun(run.id, {
          from: 'queued',
          to: 'running',
          actor: 'service',
          item: { from: 'queued', to: 'running' },
        });
      }
      const last = await crashedStep(run.id, item.id, 1_000);
      const before = await s.listLog({ runId: run.id });
      expect((await conflict(requeue(run.id, null))).code).toBe('attempts');
      expect(await s.listLog({ runId: run.id })).toEqual(before);
      expect(await s.getRun(run.id)).toMatchObject({ state: 'running', attempts: 3 });
      expect(await s.getRunningStep()).not.toBeNull();
      await s.failOrphanStep(last.id, 'service');
    });

    it('needs the stored head: a moved head fails closed and writes nothing', async () => {
      const { item, run } = await runningRun();
      await s.updateRun(run.id, { headSha: HEAD });
      expect((await conflict(requeue(run.id, null))).code).toBe('sha');
      expect((await conflict(requeue(run.id, SHA))).code).toBe('sha');
      expect(await s.getRun(run.id)).toMatchObject({ state: 'running', attempts: 0 });
      const queued = await requeue(run.id, HEAD);
      expect(queued).toMatchObject({ state: 'queued', attempts: 1, headSha: HEAD });
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
    });

    it('L1 (fix round): adopts the run’s own commit on top of its head, in the same transaction', async () => {
      const { item, run } = await runningRun();
      await s.updateRun(run.id, { headSha: HEAD });
      const own = 'e'.repeat(40);
      await expect(
        s.requeueRun({ runId: run.id, fromSha: HEAD, adoptSha: HEAD, stepCapMs: 1, now: new Date(), actor: 'service' }),
      ).rejects.toBeInstanceOf(StoreInputError);
      // The recorded head must still be `fromSha`.
      const moved = s.requeueRun({
        runId: run.id,
        fromSha: SHA,
        adoptSha: own,
        stepCapMs: 1,
        now: new Date(),
        actor: 'service',
      });
      expect((await conflict(moved)).code).toBe('sha');
      const queued = await s.requeueRun({
        runId: run.id,
        fromSha: HEAD,
        adoptSha: own,
        stepCapMs: 1,
        now: new Date(),
        actor: 'service',
      });
      expect(queued).toMatchObject({ state: 'queued', attempts: 1, headSha: own });
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
      const requeued = (await s.listLog({ runId: run.id })).filter((e) => e.event === 'run.requeued').at(-1);
      expect(requeued?.data).toEqual({ attempt: 1, fromSha: own });
    });

    it('records the pack a step runs with on step.started (V3-15 choice 2)', async () => {
      const { item, run } = await runningRun();
      const step = await s.startStep({
        runId: run.id,
        workItemId: item.id,
        kind: 'build',
        mcpTokenHash: null,
        pack: 'f'.repeat(40),
        actor: 'service',
      });
      const started = (await s.listLog({ runId: run.id })).find((e) => e.event === 'step.started');
      expect(started?.data).toEqual({ kind: 'build', seq: step.seq, pack: 'f'.repeat(40) });
      await s.failOrphanStep(step.id, 'service');
      await expect(
        s.startStep({
          runId: run.id,
          workItemId: item.id,
          kind: 'build',
          mcpTokenHash: null,
          pack: 'x',
          actor: 'service',
        }),
      ).rejects.toBeInstanceOf(StoreInputError);
    });

    it('refuses a run that is not running', async () => {
      const { run } = await queuedRun(s);
      expect((await conflict(requeue(run.id, null))).code).toBe('state');
      await expect(
        s.requeueRun({ runId: run.id, fromSha: 'nope', stepCapMs: 1, now: new Date(), actor: 'service' }),
      ).rejects.toBeInstanceOf(StoreInputError);
    });
  });

  describe('createOnboardItem', () => {
    const brief = (app: string): BriefBody => ({
      route: 'onboard',
      title: `Onboard ${app}`,
      intent: 'Onboard the repo at level 1 or 2.',
      acceptance: ['AGENTS.md is at the protected head'],
      questions: [],
    });
    const onboard = (app: string, body = brief(app), repo = { owner: 'octo-owner', name: app }) =>
      s.createOnboardItem({
        app,
        repo,
        requesterId: OWNER,
        brief: body,
        sha256: briefSha256(body),
        expiresAt: later(14),
        actor: ACTOR,
      });

    it('creates a triaged onboard item with its repository (no request text, inv-70) and draft v1', async () => {
      const { item, brief: b } = await onboard('shop');
      expect(item).toMatchObject({ app: 'shop', state: 'triaged', route: 'onboard', parentId: null });
      expect(item.onboardRepo).toEqual({ owner: 'octo-owner', name: 'shop' });
      expect(b).toMatchObject({ version: 1, status: 'draft', workItemId: item.id });
      const events = (await s.listLog({ workItemId: item.id })).map((e) => e.event);
      expect(events).toEqual(['item.created', 'brief.drafted', 'item.transition']);
    });

    it('refuses a second open onboarding of one name, a bad URL and a non-onboard brief', async () => {
      await onboard('cart');
      expect((await conflict(onboard('cart'))).code).toBe('unique');
      await expect(onboard('cart2', brief('cart2'), { owner: 'octo-owner', name: 'cart2.git' })).rejects.toBeInstanceOf(
        StoreInputError,
      );
      await expect(onboard('cart4', brief('cart4'), { owner: '-bad', name: 'cart4' })).rejects.toBeInstanceOf(
        StoreInputError,
      );
      await expect(onboard('cart3', { ...brief('cart3'), route: 'brief' })).rejects.toBeInstanceOf(StoreInputError);
      expect((await s.listWorkItems({})).filter((w) => w.app.startsWith('cart'))).toHaveLength(1);
    });
  });

  describe('createChildItems', () => {
    const child = (n: number): { body: DraftBrief; sha256: string } => {
      const body: DraftBrief = {
        route: 'brief',
        title: `Part ${n}`,
        intent: `Build part ${n}.`,
        acceptance: [`part ${n} works`],
        questions: [],
      };
      return { body, sha256: briefSha256(body) };
    };

    it('creates the children once per run, triaged with parent_id and the parent requester', async () => {
      const { item, run } = await runningRun('prog-app');
      await routed(item, 'program');
      const make = () =>
        s.createChildItems({
          parentRunId: run.id,
          children: [child(1), child(2)],
          expiresAt: later(14),
          actor: 'service',
        });
      const [first, again] = await Promise.all([make(), make()]);
      expect(first).toHaveLength(2);
      expect(again?.map((c) => c.id)).toEqual(first?.map((c) => c.id));
      for (const c of first ?? []) {
        expect(c).toMatchObject({
          state: 'triaged',
          route: 'brief',
          parentId: item.id,
          app: 'prog-app',
          requesterId: OWNER,
        });
        expect(await s.getLatestBrief(c.id)).toMatchObject({ version: 1, status: 'draft' });
      }
      const third = await s.createChildItems({
        parentRunId: run.id,
        children: [child(3)],
        expiresAt: later(14),
        actor: 'service',
      });
      expect(third.map((c) => c.id)).toEqual(first?.map((c) => c.id));
      const spawned = (await s.listLog({ runId: run.id })).filter((e) => e.event === 'program.spawned');
      expect(spawned.map((e) => e.data)).toEqual([{ count: 2 }]);
    });

    it('refuses a non-Program parent, no children, six children and a non-brief child', async () => {
      const { item, run } = await runningRun();
      const make = (children: { body: DraftBrief; sha256: string }[]) =>
        s.createChildItems({ parentRunId: run.id, children, expiresAt: later(14), actor: 'service' });
      expect((await conflict(make([child(1)]))).code).toBe('state');
      await routed(item, 'program');
      await expect(make([])).rejects.toBeInstanceOf(StoreInputError);
      await expect(make([1, 2, 3, 4, 5, 6].map(child))).rejects.toBeInstanceOf(StoreInputError);
      const direct = { ...child(1).body, route: 'direct' as const };
      await expect(make([{ body: direct, sha256: briefSha256(direct) }])).rejects.toBeInstanceOf(StoreInputError);
      expect((await s.listWorkItems({})).filter((w) => w.parentId === item.id)).toHaveLength(0);
    });
  });
});
