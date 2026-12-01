// v0.2 store work (plan-v0.2 §3.3, §3.5, §8 V2-1): run-less `verify` steps for session reviews,
// their per-head list and daily count, `retry` from `cancelled`, and the `run.created` start
// fields. Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { randomBytes } from 'node:crypto';
import { briefSha256, type Store, StoreConflictError, type WorkItem } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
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

const HEAD = 'c'.repeat(40);
const HEAD2 = 'd'.repeat(40);

const STEP_OK = {
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 3,
  reportedCostUsd: 0.1,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 500,
} as const;

async function refusal<E extends Error>(p: Promise<unknown>, type: new (...a: never[]) => E): Promise<E> {
  try {
    await p;
  } catch (e) {
    if (e instanceof type) return e;
    throw e;
  }
  throw new Error(`expected a ${type.name}`);
}

describe.skipIf(!baseUrl)('v0.2 store', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('v2');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  // The slot index allows one running step in the whole database.
  async function endRunningStep(): Promise<void> {
    const step = await s.getRunningStep();
    if (step) await s.finishStep(step.id, { ...STEP_OK, state: 'killed' }, 'service');
  }

  /** An item whose run was killed: run and item `cancelled (killed)`. */
  async function cancelledItem(): Promise<{ item: WorkItem; runId: string; briefId: string }> {
    const { item, run } = await queuedRun(s);
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'cancelled',
      reason: 'killed',
      actor: ACTOR,
      item: { from: 'queued', to: 'cancelled' },
    });
    return { item, runId: run.id, briefId: run.briefId };
  }

  /** Token hashes are unique across all steps: each step gets its own. */
  function sessionVerify(
    item: WorkItem,
    commitSha: string | undefined = HEAD,
    token = randomBytes(32).toString('hex'),
  ) {
    return s.startStep({
      runId: null,
      workItemId: item.id,
      kind: 'verify',
      mcpTokenHash: token,
      ...(commitSha === undefined ? {} : { commitSha }),
      actor: 'service',
    });
  }

  describe('session verify steps', () => {
    it('starts a verify step with no run that names its head, and lists it per (item, head)', async () => {
      await endRunningStep();
      const { item } = await queuedRun(s);
      const token = randomBytes(32).toString('hex');
      const first = await sessionVerify(item, HEAD, token);
      expect(first).toMatchObject({ runId: null, kind: 'verify', state: 'running', commitSha: HEAD });
      expect(await s.findRunningStepByTokenHash(token)).toMatchObject({ id: first.id });
      const started = (await s.listLog({ workItemId: item.id })).at(-1);
      expect(started).toMatchObject({ event: 'step.started', runId: null, stepId: first.id, data: { kind: 'verify' } });
      await s.finishStep(first.id, { ...STEP_OK, state: 'failed' }, 'service');
      const second = await sessionVerify(item);
      await s.finishStep(second.id, STEP_OK, 'service');
      const other = await sessionVerify(item, HEAD2);
      await s.finishStep(other.id, STEP_OK, 'service');

      expect((await s.listSessionVerifySteps(item.id, HEAD)).map((x) => [x.id, x.state])).toEqual([
        [first.id, 'failed'],
        [second.id, 'ok'],
      ]);
      expect((await s.listSessionVerifySteps(item.id, HEAD2)).map((x) => x.id)).toEqual([other.id]);
      // A step with no run adds nothing to any run on its end.
      expect((await s.getRun((await s.listRuns({ workItemId: item.id }))[0]?.id ?? ''))?.wallMs).toBe(0);
    });

    it('lists only run-less verify steps: a run verify step on the same head is not an attempt', async () => {
      await endRunningStep();
      const { item, run } = await queuedRun(s);
      const runVerify = await s.startStep({
        runId: run.id,
        workItemId: item.id,
        kind: 'verify',
        mcpTokenHash: null,
        actor: 'service',
      });
      await s.setStepCommit(runVerify.id, HEAD);
      await s.finishStep(runVerify.id, STEP_OK, 'service');
      expect(await s.listSessionVerifySteps(item.id, HEAD)).toEqual([]);
      expect(await s.listSessionVerifySteps('not-a-uuid', HEAD)).toEqual([]);
      expect(await s.listSessionVerifySteps(item.id, 'not-a-sha')).toEqual([]);
    });

    it.each([
      ['a verify step with no run and no head', { kind: 'verify', runless: true, commitSha: undefined }],
      ['a build step with no run', { kind: 'build', runless: true, commitSha: undefined }],
      ['a build step with no run, even naming a head', { kind: 'build', runless: true, commitSha: HEAD }],
      ['a fix step with no run, even naming a head', { kind: 'fix', runless: true, commitSha: HEAD }],
      ['a triage step naming a head', { kind: 'triage', runless: true, commitSha: HEAD }],
      ['a verify step with a run naming a head', { kind: 'verify', runless: false, commitSha: HEAD }],
      ['a head that is not a git object id', { kind: 'verify', runless: true, commitSha: 'C'.repeat(40) }],
      ['a short head', { kind: 'verify', runless: true, commitSha: 'c'.repeat(12) }],
    ] as const)('refuses %s, writing nothing', async (_label, c) => {
      await endRunningStep();
      const { item, run } = await queuedRun(s);
      const before = await s.listLog({ workItemId: item.id });
      const err = await refusal(
        s.startStep({
          runId: c.runless ? null : run.id,
          workItemId: item.id,
          kind: c.kind,
          mcpTokenHash: null,
          ...(c.commitSha === undefined ? {} : { commitSha: c.commitSha }),
          actor: 'service',
        }),
        StoreInputError,
      );
      expect(err.code).toBe('step');
      expect(await s.listSteps({ workItemId: item.id })).toEqual([]);
      expect(await s.listLog({ workItemId: item.id })).toEqual(before);
    });

    it('refuses a session verify step on an item with no accepted brief (§3.3: no brief, no step)', async () => {
      await endRunningStep();
      const item = await createItem(s);
      await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
      const err = await refusal(sessionVerify(item), StoreConflictError);
      expect(err.code).toBe('state');
      expect(await s.listSteps({ workItemId: item.id })).toEqual([]);
      expect(await refusal(sessionVerify({ ...item, id: crypto.randomUUID() }), StoreConflictError)).toMatchObject({
        code: 'not-found',
      });
    });

    it('holds the one sandbox slot like any step', async () => {
      await endRunningStep();
      const a = await queuedRun(s);
      const b = await queuedRun(s);
      const held = await sessionVerify(a.item);
      const err = await refusal(
        s.startStep({ runId: b.run.id, workItemId: b.item.id, kind: 'build', mcpTokenHash: null, actor: 'service' }),
        StoreConflictError,
      );
      expect(err.code).toBe('unique');
      expect(await refusal(sessionVerify(b.item, HEAD2), StoreConflictError)).toMatchObject({ code: 'unique' });
      await s.finishStep(held.id, STEP_OK, 'service');
    });

    it('counts run-less verify steps started since a time, any state; runs and triage are not counted', async () => {
      await endRunningStep();
      const since = new Date(Date.now() - 1000);
      const before = await s.countSessionVerifyStepsSince(since);
      const runsBefore = await s.countRunsStartedSince(since);
      const { item, run } = await queuedRun(s);
      const killed = await sessionVerify(item);
      await s.finishStep(killed.id, { ...STEP_OK, state: 'killed' }, 'service');
      const running = await sessionVerify(item, HEAD2);
      expect(await s.countSessionVerifyStepsSince(since)).toBe(before + 2);
      await s.finishStep(running.id, STEP_OK, 'service');
      const triageItem = await createItem(s);
      const triage = await s.startStep({
        runId: null,
        workItemId: triageItem.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      await s.finishStep(triage.id, STEP_OK, 'service');
      const build = await s.startStep({
        runId: run.id,
        workItemId: item.id,
        kind: 'build',
        mcpTokenHash: null,
        actor: 'service',
      });
      await s.finishStep(build.id, STEP_OK, 'service');
      expect(await s.countSessionVerifyStepsSince(since)).toBe(before + 2);
      // The session steps start no run: only the build does.
      expect(await s.countRunsStartedSince(since)).toBe(runsBefore + 1);
      expect(await s.countSessionVerifyStepsSince(new Date(Date.now() + DAY))).toBe(0);
    });

    it('start-up recovery fails a stale running session verify step and moves no run or item', async () => {
      await endRunningStep();
      const { item, run } = await queuedRun(s);
      const step = await sessionVerify(item);
      const moved = await s.failInterrupted('service');
      expect(moved).toEqual([]);
      expect(await s.getStep(step.id)).toMatchObject({ state: 'failed', runId: null, commitSha: HEAD });
      expect(await s.getRunningStep()).toBeNull();
      expect((await s.getRun(run.id))?.state).toBe('queued');
      expect((await s.getWorkItem(item.id))?.state).toBe('queued');
      expect((await s.listLog({ workItemId: item.id })).at(-1)).toMatchObject({
        event: 'step.ended',
        runId: null,
        stepId: step.id,
        decision: 'failed',
      });
    });
  });

  describe('retry from cancelled', () => {
    it('creates one queued run from the accepted brief and moves the item cancelled → queued', async () => {
      const { item, runId, briefId } = await cancelledItem();
      expect((await s.getWorkItem(item.id))?.reason).toBe('killed');
      const retry = await s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), actor: ACTOR });
      expect(retry).toMatchObject({ state: 'queued', trigger: 'retry', briefId });
      expect((await s.listRuns({ workItemId: item.id })).map((r) => r.id)).toEqual([retry.id, runId]);
      expect(await s.getWorkItem(item.id)).toMatchObject({ state: 'queued', reason: null });
      const log = await s.listLog({ runId: retry.id });
      expect(log.map((e) => [e.event, e.data])).toEqual([
        ['run.created', { trigger: 'retry', briefId, startFrom: 'base', sessionPr: null }],
        ['item.transition', { from: 'cancelled', to: 'queued' }],
      ]);
      // A second retry while that run is live is refused.
      const again = await refusal(
        s.createRetryRun({ workItemId: item.id, run: newRun(item, 3), actor: ACTOR }),
        StoreConflictError,
      );
      expect(again.code).toBe('state');
    });

    it('starts from the session head when told: run.created names the pull request, app_commit is the head', async () => {
      const { item } = await cancelledItem();
      const retry = await s.createRetryRun({
        workItemId: item.id,
        run: { ...newRun(item, 2), appCommit: HEAD },
        startFrom: 'session-head',
        sessionPr: 12,
        actor: ACTOR,
      });
      expect(retry.appCommit).toBe(HEAD);
      const created = (await s.listLog({ runId: retry.id })).find((e) => e.event === 'run.created');
      expect(created?.data).toEqual({
        trigger: 'retry',
        briefId: retry.briefId,
        startFrom: 'session-head',
        sessionPr: 12,
      });
    });

    it('refuses a declined or expired draft (no accepted brief): no run, item stays cancelled', async () => {
      const item = await createItem(s);
      await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
      await s.moveItem(item.id, { from: 'triaged', to: 'cancelled', reason: 'expired', actor: 'service' });
      const before = await s.listLog({ workItemId: item.id });
      const err = await refusal(
        s.createRetryRun({ workItemId: item.id, run: newRun(item), actor: ACTOR }),
        StoreConflictError,
      );
      expect(err.code).toBe('state');
      expect(await s.listRuns({ workItemId: item.id })).toEqual([]);
      expect(await s.getWorkItem(item.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
      expect(await s.listLog({ workItemId: item.id })).toEqual(before);
    });

    it('refuses an item with an accepted brief but no earlier run', async () => {
      const item = await createItem(s);
      // No door reaches this state; written as the owner to prove the store's own check.
      await withAdmin(db.url, async (c) => {
        await c.query(
          `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
           VALUES ($1, 1, 'accepted', $2, $3, $4, now(), now() + interval '1 day')`,
          [item.id, JSON.stringify(BRIEF), briefSha256(BRIEF), OWNER],
        );
        await c.query(`UPDATE work_items SET state = 'cancelled', reason = 'killed' WHERE id = $1`, [item.id]);
      });
      const err = await refusal(
        s.createRetryRun({ workItemId: item.id, run: newRun(item), actor: ACTOR }),
        StoreConflictError,
      );
      expect(err.code).toBe('state');
      expect(await s.listRuns({ workItemId: item.id })).toEqual([]);
      expect((await s.getWorkItem(item.id))?.state).toBe('cancelled');
    });

    it('still refuses an item that has not ended', async () => {
      const { item } = await queuedRun(s);
      const err = await refusal(
        s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), actor: ACTOR }),
        StoreConflictError,
      );
      expect(err.code).toBe('state');
    });
  });

  describe('run.created start fields', () => {
    async function triaged(): Promise<{ item: WorkItem; briefId: string; version: number; sha256: string }> {
      const item = await createItem(s);
      const b = await s.insertDraftBrief({
        workItemId: item.id,
        body: BRIEF,
        sha256: briefSha256(BRIEF),
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
      return { item, briefId: b.id, version: b.version, sha256: b.sha256 };
    }

    it('accept writes base and no pull request by default', async () => {
      const { item, run } = await queuedRun(s);
      const created = (await s.listLog({ workItemId: item.id })).find((e) => e.event === 'run.created');
      expect(created?.data).toEqual({ trigger: 'request', briefId: run.briefId, startFrom: 'base', sessionPr: null });
    });

    it('accept writes a session-head start with its pull request', async () => {
      const t = await triaged();
      const { run } = await s.acceptBrief({
        ...t,
        acceptedBy: OWNER,
        at: new Date(),
        run: { ...newRun(t.item), appCommit: HEAD },
        startFrom: 'session-head',
        sessionPr: 7,
        actor: ACTOR,
      });
      expect(run.appCommit).toBe(HEAD);
      const created = (await s.listLog({ runId: run.id })).find((e) => e.event === 'run.created');
      expect(created?.data).toEqual({
        trigger: 'request',
        briefId: t.briefId,
        startFrom: 'session-head',
        sessionPr: 7,
      });
    });

    it.each([
      ['session-head with no pull request', { startFrom: 'session-head' }],
      ['session-head with a null pull request', { startFrom: 'session-head', sessionPr: null }],
      ['base with a pull request', { startFrom: 'base', sessionPr: 3 }],
      ['a pull request alone (base by default)', { sessionPr: 3 }],
      ['a pull request number of 0', { startFrom: 'session-head', sessionPr: 0 }],
      ['a fractional pull request number', { startFrom: 'session-head', sessionPr: 1.5 }],
    ] as const)('refuses %s on accept and on retry, writing nothing', async (_label, start) => {
      const t = await triaged();
      const before = await s.listLog({ workItemId: t.item.id });
      const accept = await refusal(
        s.acceptBrief({ ...t, acceptedBy: OWNER, at: new Date(), run: newRun(t.item), ...start, actor: ACTOR }),
        StoreInputError,
      );
      expect(accept.code).toBe('run');
      expect(await s.getWorkItem(t.item.id)).toMatchObject({ state: 'triaged' });
      expect(await s.listLog({ workItemId: t.item.id })).toEqual(before);

      const { item } = await cancelledItem();
      const retry = await refusal(
        s.createRetryRun({ workItemId: item.id, run: newRun(item, 2), ...start, actor: ACTOR }),
        StoreInputError,
      );
      expect(retry.code).toBe('run');
      expect(await s.listRuns({ workItemId: item.id })).toHaveLength(1);
      expect((await s.getWorkItem(item.id))?.state).toBe('cancelled');
    });
  });
});
