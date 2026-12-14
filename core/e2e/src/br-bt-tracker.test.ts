// v0.8 scenarios (br) and (bt), plan-v0.8 3.2, 3.3, 3.4 and inv-70, inv-73: the item lives in the
// tracker. A request creates the tracker item (the service keeps key, tracker ID, app and its
// queue state, no title or text); after merge the service marks it "Merged" and never completes it;
// the release step (`release-mark`, the client's CI job; here the tracker's own completion) completes
// it, and heartbeat number 1 counts it. A revert deploy reopens it: it leaves number 1 and joins 3.
import { type IsoWeek, isoWeekOf } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { APP } from './support/repo.js';
import { BRIEF, World } from './support/world.js';

/** The digest remembers the tracker's facts for 5 minutes, and 15 at the most. */
const DIGEST_FORGETS_MS = 15 * 60_000;

describe.skipIf(!hasDatabase)('(br, bt) the tracker door', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  /** The digest's heartbeat row `n` of the app (rows are absent when not measured). */
  async function row(n: number, week: IsoWeek) {
    const d = await w.client.digest({ week });
    return d.heartbeats?.find((h) => h.app === APP)?.rows.find((r) => r.n === n);
  }

  it('(br) a request is a tracker item; merge reads "Merged", the release completes it, number 1 counts it; (bt) a revert reopens it', async () => {
    w = await World.create('br', { tracker: true });
    const text = 'Add a --json flag to the export command';
    const { key, runId } = await w.accepted(text);
    expect(key).toMatch(/^GH-[1-9][0-9]*$/);
    // inv-70: the tracker holds the words; the service row holds none.
    expect(w.tracker.written[0]).toMatchObject({ op: 'create', key });
    const item = await w.store.getWorkItemByKey(key);
    expect(item?.trackerId).toBeTruthy();
    expect(item).not.toHaveProperty('requestTextId');
    expect(item).not.toHaveProperty('requesterLogin');
    expect(runId).toBeTruthy();

    await w.tick();
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
    // inv-73: "Merged" is set, the item stays open (the service never completes one).
    const [merged] = await w.tracker.facts([key]);
    expect(merged).toMatchObject({ key, status: 'merged', completedAt: null });
    expect(w.tracker.written.map((x) => x.op)).toEqual(['create', 'merged', 'comment']);
    // A key is never written as `#n`, and no pull request text closes an item.
    const pr = await w.pr(key);
    expect(pr.title).not.toMatch(/#[0-9]/);
    expect(pr.title).not.toMatch(/\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+#/i);
    for (const x of w.tracker.written) expect(x.text).not.toMatch(/\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+#/i);

    // The release step completes it (3.3); heartbeat number 1 counts it.
    w.syncTracker();
    w.tracker.complete(key);
    expect((await w.tracker.facts([key]))[0]?.status).toBe('completed');
    // The week is named: the clock moves below, on a Sunday night into the next one.
    const week = isoWeekOf(w.clock.now());
    const released = await row(1, week);
    expect(released).toMatchObject({ n: 1, count: 1 });

    // (bt) a revert deploy: "rolled back", the item reopens; it leaves number 1 and joins number 3.
    w.syncTracker();
    w.tracker.reopen(key);
    expect((await w.tracker.facts([key]))[0]?.reopenedAt).toHaveLength(1);
    w.clock.advance(DIGEST_FORGETS_MS);
    expect((await row(1, week))?.count ?? 0).toBe(0);
    const fail = await row(3, week);
    expect(fail?.count ?? 0).toBeGreaterThanOrEqual(1);

    // The digest names no title, no text and no person.
    const json = JSON.stringify(await w.client.digest({ week }));
    for (const t of [BRIEF.title, BRIEF.intent, text]) expect(json).not.toContain(t);
  }, 240_000);

  it('(br, V8-14) an install without a tracker creates nothing: request refuses (fail closed, inv-70)', async () => {
    w = await World.create('br0', { tracker: false });
    await expect(w.client.request({ app: w.app, text: 'Add a --json flag' })).rejects.toMatchObject({
      code: 'refused',
      rule: 'no-tracker',
    });
    expect(await w.store.listWorkItems({})).toEqual([]);
    expect(w.tracker.written).toEqual([]);
  }, 120_000);
});
