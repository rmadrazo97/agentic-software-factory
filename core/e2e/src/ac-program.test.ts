// Scenario (ac), plan-v0.3 §3.2: route Program. The `spec` step writes three numbered specs and
// no `build` step runs; the pull request always gets full review. After the owner's merge, the
// service creates three child items, `triaged` on route `brief` with `parent_id` set and a draft
// brief each from the step's validated fields; none is running (each needs its own accept).
import { programSpecPath } from '@asf/api';
import { FAKE_CLAUDE_CRITERION, writeSpecBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { passingReview, routedBrief, World } from './support/world.js';

const PROGRAM_BRIEF = routedBrief('program', FAKE_CLAUDE_CRITERION);

describe.skipIf(!hasDatabase)('(ac) route Program', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('three specs, no build step, full review, three triaged children after the merge, none running', async () => {
    w = await World.create('ac');
    w.script(writeSpecBehaviour(3), { triage: PROGRAM_BRIEF, verify: passingReview(PROGRAM_BRIEF.acceptance) });
    const { key, runId } = await w.accepted('Rework the export command in parts');
    await w.tick();

    expect(w.sandbox.of('spec')).toHaveLength(1);
    expect(w.sandbox.of('spec')[0]?.input).toMatchObject({ kind: 'spec', route: 'program' });
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci' });
    const pr = await w.pr(key);
    expect([...pr.files].sort()).toEqual([1, 2, 3].map((n) => programSpecPath(key, n, `part-${n}`)).sort());

    // CI and verify: the tier is full review whatever the size (reason `program`).
    await w.ci(key, 'success');
    await w.tick();
    const review = await w.item(key);
    expect(review.run).toMatchObject({ state: 'waiting', waitKind: 'review', tier: 'full-review' });
    const tier = (await w.events()).filter((e) => e.event === 'tier.chosen').at(-1);
    expect(JSON.stringify(tier?.data)).toContain('program');
    // No child exists before the merge.
    const before = (await w.store.listWorkItems({ limit: 100 })).filter((i) => i.parentId !== null);
    expect(before).toEqual([]);

    // The owner approves; the merge creates the children once.
    await w.review(key, 'approved');
    await w.tick();
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect((await w.forge.getPR(w.repo, pr.number)).state).toBe('merged');
    const parent = await w.store.getWorkItemByKey(key);
    const children = (await w.store.listWorkItems({ limit: 100 })).filter((i) => i.parentId === parent?.id);
    expect(children).toHaveLength(3);
    for (const child of children) {
      expect(child).toMatchObject({ state: 'triaged', route: 'brief', app: w.app, requesterId: parent?.requesterId });
      const st = await w.item(child.key);
      expect(st.run).toBeNull();
      expect(st.item.parentKey).toBe(key);
      expect(st.brief).toMatchObject({ status: 'draft', route: 'brief' });
      expect(st.brief?.title).toMatch(/^Part [123]$/);
    }
    const spawned = (await w.events()).filter((e) => e.event === 'program.spawned');
    expect(spawned.map((e) => e.data)).toEqual([{ count: 3 }]);
    // Each child waits for its own accept: nothing runs on more ticks.
    await w.tick();
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);
    const rows = (await w.client.needsYou({})).rows.filter((r) => r.kind === 'brief');
    expect(rows.map((r) => r.key).sort()).toEqual(children.map((c) => c.key).sort());
  }, 120_000);
});
