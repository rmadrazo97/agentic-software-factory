// The takeover marker (v0.2 review M1 kept under OAuth; request V3-7, coordinator note):
// `recordTakeover` only for a failed or cancelled item's latest, failed or cancelled run, with a
// short expiry; `findTakeover` reads the owner's newest marker while it is unexpired.
import { type Store, StoreConflictError, TAKEOVER_MARKER_MAX_MS } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { ACTOR, baseUrl, freshDatabase, newRun, OWNER, queuedRun, type TestDb } from './testing/db.js';

const MIN = 60_000;

async function conflict(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a StoreConflictError');
}

describe.skipIf(!baseUrl)('takeover marker', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('takeover');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function failedRun() {
    const { item, run } = await queuedRun(s);
    const failed = await s.moveRun(run.id, {
      from: 'queued',
      to: 'failed',
      reason: 'harness',
      actor: 'service',
      item: { from: 'queued', to: 'failed' },
    });
    return { item, run: failed };
  }

  it('records a marker bound to the owner, item and run, and reads it back until it expires', async () => {
    const { item, run } = await failedRun();
    const now = new Date();
    const before = (await s.listLog({ workItemId: item.id })).length;
    const m = await s.recordTakeover({
      workItemId: item.id,
      runId: run.id,
      ownerId: OWNER,
      now,
      expiresAt: new Date(now.getTime() + 30 * MIN),
    });
    expect(m).toMatchObject({ workItemId: item.id, runId: run.id, ownerId: OWNER });
    const log = await s.listLog({ workItemId: item.id });
    expect(log).toHaveLength(before + 1);
    // v0.8 (correctness review 6, R8 §3): the actor is the owner's opaque ID; no forge ID is written.
    const owner = (await s.personId(OWNER)).id;
    expect(log.at(-1)).toMatchObject({ event: 'session.takeover', runId: run.id, actor: `person:${owner}@cli` });
    expect(log.at(-1)?.data).toEqual({ expiresAt: expect.any(String) });
    // Nothing else moved: the item and run stay failed.
    expect((await s.getWorkItem(item.id))?.state).toBe('failed');
    expect((await s.getRun(run.id))?.state).toBe('failed');

    expect(await s.findTakeover({ workItemId: item.id, ownerId: OWNER, now })).toMatchObject({ runId: run.id });
    // Another owner ID, or after the expiry: nothing.
    expect(await s.findTakeover({ workItemId: item.id, ownerId: OWNER + 1, now })).toBeNull();
    expect(
      await s.findTakeover({ workItemId: item.id, ownerId: OWNER, now: new Date(now.getTime() + 30 * MIN) }),
    ).toBeNull();
  });

  it('the newest marker decides: an older unexpired one never stands in for it', async () => {
    const { item, run } = await failedRun();
    const now = new Date();
    await s.recordTakeover({
      workItemId: item.id,
      runId: run.id,
      ownerId: OWNER,
      now,
      expiresAt: new Date(now.getTime() + 50 * MIN),
    });
    await s.recordTakeover({
      workItemId: item.id,
      runId: run.id,
      ownerId: OWNER,
      now,
      expiresAt: new Date(now.getTime() + 5 * MIN),
    });
    const at = new Date(now.getTime() + 10 * MIN);
    expect(await s.findTakeover({ workItemId: item.id, ownerId: OWNER, now: at })).toBeNull();
  });

  it('refuses a live item, an older run, a run of another item and a long or past expiry; writes nothing', async () => {
    const now = new Date();
    const soon = new Date(now.getTime() + 10 * MIN);
    const live = await queuedRun(s);
    const before = (await s.listLog({ workItemId: live.item.id })).length;
    expect(
      (
        await conflict(
          s.recordTakeover({ workItemId: live.item.id, runId: live.run.id, ownerId: OWNER, now, expiresAt: soon }),
        )
      ).code,
    ).toBe('state');
    expect(await s.listLog({ workItemId: live.item.id })).toHaveLength(before);

    const { item, run } = await failedRun();
    const retry = await s.createRetryRun({
      workItemId: item.id,
      run: newRun(item, 2),
      actor: ACTOR,
      startFrom: 'base',
    });
    expect(retry.state).toBe('queued');
    // A retry (a newer run) closes the takeover of the old one.
    expect(
      (await conflict(s.recordTakeover({ workItemId: item.id, runId: run.id, ownerId: OWNER, now, expiresAt: soon })))
        .code,
    ).toBe('state');

    const other = await failedRun();
    expect(
      (
        await conflict(
          s.recordTakeover({ workItemId: other.item.id, runId: live.run.id, ownerId: OWNER, now, expiresAt: soon }),
        )
      ).code,
    ).toBe('not-found');

    for (const expiresAt of [now, new Date(now.getTime() + TAKEOVER_MARKER_MAX_MS + 1)]) {
      await expect(
        s.recordTakeover({ workItemId: other.item.id, runId: other.run.id, ownerId: OWNER, now, expiresAt }),
      ).rejects.toBeInstanceOf(StoreInputError);
    }
    await expect(
      s.recordTakeover({ workItemId: other.item.id, runId: other.run.id, ownerId: 0, now, expiresAt: soon }),
    ).rejects.toBeInstanceOf(StoreInputError);
    expect(await s.findTakeover({ workItemId: other.item.id, ownerId: OWNER, now })).toBeNull();
  });
});
