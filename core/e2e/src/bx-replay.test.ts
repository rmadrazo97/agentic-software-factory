// v0.8 scenario (bx), plan-v0.8 3.6 and inv-80: `replay --runner next` at the Ship level. The set
// is fixed first (the merged items of 30 days with a stored brief and merged tests), its worst case
// printed in the first view; each item runs three times per runner from the stored brief in the
// executor's replay form (no item, no `raise`, no branch, no publish); the grader adds the merged
// test files in a fresh sandbox with `egress: none`. A live request starts first. The forge and
// the tracker record zero writes from the replay; the result is one table.
//
// The baseline test command is an open owner call (notes/V8-F.md): the service names none by
// default (the set refused `no-test-command`, with that reason); the scenario passes one.
// The scenario names its route: a replay needs a dollar cap, which only a key route has.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

const TEST_FILE = 'test/export.test.ts';

describe.skipIf(!hasDatabase)('(bx) replay', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('replay --runner next: worst case first, a live request first, zero forge and tracker writes, one table', async () => {
    w = await World.create('bx', { route: 'anthropic-api', tracker: true, nextRunner: true });
    // Without a test command (the default, an owner call) a set is refused before anything runs.
    w.script(`edit:${TEST_FILE}`);
    const merged = await w.accepted('Add a --json flag to the export command');
    await w.tick();
    await w.mergeOnApproval(merged.key);
    expect((await w.item(merged.key)).item.state).toBe('merged');
    // Correctness review 4: refused with the reason (no app's baseline test command is known).
    await expect(w.client.replay({ runner: 'next' })).rejects.toMatchObject({
      code: 'refused',
      rule: 'no-test-command',
    });

    // With the test command named, the set is fixed: one item, three runs per runner.
    await w.svc.stop();
    await w.start({ freshPorts: true, options: { replay: { testCommand: () => `test -f ${TEST_FILE}` } } });
    // A live request is accepted and queued before the set is fixed.
    w.script('edit');
    const live = await w.accepted('Add a --csv flag to the export command');
    const planned = await w.client.replay({ runner: 'next' });
    expect(planned).toMatchObject({ phase: 'planned', items: 1, runs: 6, graded: 0, table: null });
    expect(planned.worstCaseUsd).toBeGreaterThan(0);
    const branchesBefore = (await w.branches()).length;
    const trackerWrites = w.tracker.written.length;
    const merges = w.forge.merges.length;

    // One tick: the live run starts first (its pull request); the replay comes behind it.
    await w.tick();
    expect((await w.item(live.key)).run?.prNumber).toBeTruthy();
    const liveRun = await w.store.getRun(live.runId);
    const firstReplay = (await w.store.listRuns({ limit: 100 })).filter((r) => r.trigger === 'replay');
    for (const r of firstReplay) expect(r.createdAt.getTime()).toBeGreaterThan(liveRun?.createdAt.getTime() ?? 0);
    const set = { runner: 'next', set: planned.setId } as const;
    const waiting = await w.client.replay(set);
    expect(waiting.graded).toBeLessThanOrEqual(1);

    // The replay runs, one per tick, until the table is scored.
    const branchesAfterLive = (await w.branches()).length;
    let view = waiting;
    for (let i = 0; i < 20 && view.phase !== 'scored' && view.phase !== 'ended'; i += 1) {
      await w.tick();
      view = await w.client.replay(set);
    }
    expect(view.phase).toBe('scored');
    expect(view.graded).toBe(6);
    expect(view.table).not.toBeNull();
    // inv-80: the replay wrote nothing to the forge or the tracker, and raised nothing.
    expect((await w.branches()).length).toBe(branchesAfterLive);
    expect(branchesAfterLive).toBe(branchesBefore + 1);
    expect(w.tracker.written.length).toBe(trackerWrites);
    expect(w.forge.merges.length).toBe(merges);
    expect((await w.events()).some((e) => e.event === 'raise.admitted')).toBe(false);
    const replayRuns = (await w.store.listRuns({ limit: 100 })).filter((r) => r.trigger === 'replay');
    expect(replayRuns).toHaveLength(6);
    for (const r of replayRuns) expect(r.prNumber ?? null).toBeNull();
  }, 300_000);
});
