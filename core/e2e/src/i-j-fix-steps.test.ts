// Scenarios (i) and (j), plan §12 "Fix budget" and §15: red checks start a `fix` step with the
// failed checks as input; at most two fix steps per run (red checks and changes-requested
// together), then `failed (checks)`. A changes-requested review starts one fix step with the
// owner's review (masked) as input; CI and verify run again on the new head, then the owner's
// approval merges it.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(i, j) fix steps', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(i) red checks: two fix steps, then failed (checks), with the branch and PR kept', async () => {
    w = await World.create('i');
    const { key, runId } = await w.accepted();
    await w.tick();
    const heads = [(await w.pr(key)).headSha];

    for (const n of [1, 2]) {
      await w.ci(key, 'failure');
      w.forge.setCheck(w.repo, heads.at(-1) as string, 'lint', 'success');
      await w.tick();
      const s = await w.item(key);
      expect(s.run).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: n });
      const fix = w.sandbox.of('build-or-fix').at(-1);
      expect(fix?.input).toMatchObject({ kind: 'fix', key, failedChecks: [{ name: 'ci', conclusion: 'failure' }] });
      const head = (await w.pr(key)).headSha;
      expect(heads).not.toContain(head);
      heads.push(head);
    }

    // A third red: the budget is spent.
    await w.ci(key, 'failure');
    await w.tick();
    const s = await w.item(key);
    expect(s.item.state).toBe('failed');
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'checks', fixSteps: 2 });
    expect(w.sandbox.of('build-or-fix')).toHaveLength(3);
    expect(w.sandbox.of('verify')).toEqual([]);
    const pr = await w.pr(key);
    expect(pr.state).toBe('open');
    expect(pr.headSha).toBe(heads.at(-1));
    const fixes = (await w.events()).filter((e) => e.event === 'fix.started').map((e) => e.data);
    expect(fixes).toEqual([
      { cause: 'checks', fixSteps: 1 },
      { cause: 'checks', fixSteps: 2 },
    ]);
    const row = (await w.client.needsYou({})).rows.find((r) => r.kind === 'failed-run');
    expect(row).toMatchObject({ key, reason: 'checks', prNumber: pr.number, branch: pr.headRef });
  }, 90_000);

  it('(j) changes requested: one fix step with the masked review, CI and verify again, then merge', async () => {
    w = await World.create('j');
    const { key } = await w.accepted();
    await w.tick();
    await w.ci(key, 'success');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review', fixSteps: 0 });
    const firstHead = (await w.pr(key)).headSha;

    const token = 'ghp_E2Ereviewtoken0123456789abcdefABCDEF01';
    await w.review(key, 'changes_requested', `Please also cover the empty case. Use ${token} for the fixture.`);
    await w.tick();
    const fixed = await w.item(key);
    expect(fixed.item.state).toBe('running');
    expect(fixed.run).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1, tier: null });
    const fix = w.sandbox.of('build-or-fix').at(-1);
    expect(fix?.input?.kind).toBe('fix');
    const reviewText = fix?.input?.kind === 'fix' ? fix.input.reviewText : undefined;
    expect(reviewText).toContain('Please also cover the empty case.');
    expect(reviewText).not.toContain(token);
    const head = (await w.pr(key)).headSha;
    expect(head).not.toBe(firstHead);

    // The old approval-less review does not merge the new head; CI and verify run again.
    await w.tick();
    expect(w.sandbox.of('verify')).toHaveLength(1);
    await w.ci(key, 'success');
    await w.tick();
    expect(w.sandbox.of('verify')).toHaveLength(2);
    expect(w.sandbox.of('verify').at(-1)?.input).toMatchObject({ kind: 'verify', headSha: head });
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review' });

    // An approval of the old head does not count; one on the head merges.
    await w.forge.addReview(w.repo, (await w.pr(key)).number, {
      authorId: 1001,
      state: 'approved',
      commitSha: firstHead,
    });
    await w.tick();
    expect((await w.item(key)).item.state).toBe('in_review');
    await w.review(key, 'approved');
    await w.tick();
    const merged = await w.item(key);
    expect(merged.item.state).toBe('merged');
    expect(merged.run).toMatchObject({ state: 'done', fixSteps: 1 });
    const fixes = (await w.events()).filter((e) => e.event === 'fix.started').map((e) => e.data);
    expect(fixes).toEqual([{ cause: 'review', fixSteps: 1, reviewId: expect.any(Number) }]);
    // The review text with its token never reaches the forge or the log.
    const pr = await w.pr(key);
    const published = JSON.stringify([w.forge.prText(w.repo, pr.number), w.forge.comments(w.repo, pr.number)]);
    expect(published).not.toContain(token);
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain(token);
  }, 90_000);
});
