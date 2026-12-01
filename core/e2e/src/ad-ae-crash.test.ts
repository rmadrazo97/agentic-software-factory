// Scenarios (ad) and (ae), plan-v0.3 §3.3 and §9, invariant 23: a crash loses no pushed work and
// repeats no side effect.
// (ad) The service dies mid-build after the run pushed one commit (its `SPEC.md`): the restart
//      queues the same run from that head; the next build starts there; one pull request and one
//      review brief comment in the end.
// (ae) A fourth crash fails the run `interrupted`. A run branch moved by hand fails at once.
import { specPath } from '@asf/api';
import { git } from '@asf/seams';
import { FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { crashMidBuild, doomedService } from './support/crash.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { passingReview, routedBrief, World } from './support/world.js';

const SPEC_BRIEF = routedBrief('spec', FAKE_CLAUDE_CRITERION);
const OUTPUTS = { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) };

describe.skipIf(!hasDatabase)('(ad), (ae) crash recovery', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(ad) a restart mid-build after one pushed commit resumes from it: one PR, one review brief', async () => {
    w = await World.create('ad');
    w.script('hang', OUTPUTS);
    const { key, runId } = await w.accepted('Write the export spec first');
    await w.svc.stop();
    const dead = await doomedService(w);
    await crashMidBuild(w, dead);
    // The spec step had published: the run's branch head is its commit.
    const pushed = (await w.forge.listBranches(w.repo)).find((b) => b.name === `factory/${key}-${runId}`)?.sha;
    expect(pushed).toBeTruthy();

    // Restart: the sweep finds the branch where the run left it and queues the same run.
    w.script('edit', OUTPUTS);
    const svc = await w.start({ freshPorts: true });
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'queued', attempts: 1, headSha: pushed });
    expect((await w.events()).filter((e) => e.event === 'run.requeued').map((e) => e.data)).toEqual([
      expect.objectContaining({ attempt: 1, fromSha: pushed }),
    ]);

    // The build is redone from the pushed head (the spec is in its checkout; no second spec step).
    await svc.tick();
    expect(w.sandbox.of('spec')).toHaveLength(0);
    const build = w.sandbox.of('build-or-fix');
    expect(build).toHaveLength(1);
    expect(build[0]?.worktree).toContain(specPath(key));
    expect(build[0]?.input).toMatchObject({ kind: 'build', specPath: specPath(key) });
    const after = await w.item(key);
    expect(after.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci' });
    const pr = await w.pr(key);
    const gitDir = w.forge.originDir(w.repo);
    expect(
      (await git(['merge-base', '--is-ancestor', pushed as string, pr.headSha], { gitDir, check: false })).code,
    ).toBe(0);
    expect(await w.forge.listOpenPRs(w.repo)).toHaveLength(1);

    // CI and verify: exactly one review brief comment on the pull request.
    await w.ci(key, 'success');
    await svc.tick();
    await svc.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review' });
    const briefs = w.forge.comments(w.repo, pr.number).filter((c) => c.includes('Review brief'));
    expect(briefs).toHaveLength(1);
  }, 120_000);

  it('(ae) a fourth crash fails the run interrupted; a branch moved by hand fails at once', async () => {
    w = await World.create('ae');
    w.script('hang');
    const { key, runId } = await w.accepted();
    await w.svc.stop();

    // Three crashes, three requeues of the same run.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const d = await doomedService(w);
      if (attempt > 1) expect((await w.item(key)).run).toMatchObject({ state: 'queued', attempts: attempt - 1 });
      await crashMidBuild(w, d);
    }
    // The fourth: no attempt left, the run fails `interrupted` at the restart, with no sandbox left.
    const svc = await w.start({ freshPorts: true });
    const failed = await w.item(key);
    expect(failed.run).toMatchObject({ id: runId, state: 'failed', reason: 'interrupted', attempts: 3 });
    expect(failed.item.state).toBe('failed');
    expect(await w.fakeSandbox.list()).toEqual([]);
    await svc.tick();
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'failed' });

    // A branch moved by hand: a later crash finds a head the run did not push and fails at once.
    w.script('hang');
    await w.svc.stop();
    const second = await w.accepted('Add a --yaml flag too');
    await w.svc.stop();
    const d = await doomedService(w);
    // The first (plain) build hangs before any push: give the run a pushed head first.
    w.script('edit');
    await d.svc.tick();
    const waiting = await w.item(second.key);
    expect(waiting.run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    // CI red: a fix step starts and hangs; the crash comes while it runs.
    w.script('hang');
    await w.ci(second.key, 'failure');
    await crashMidBuild(w, d);
    const branch = waiting.run?.branch as string;
    await w.forge.pushAs(w.repo, branch, { authorId: OWNER.id, files: { 'src/by-hand.ts': 'export const x = 1;\n' } });
    await w.start({ freshPorts: true });
    const moved = await w.item(second.key);
    expect(moved.run).toMatchObject({ id: second.runId, state: 'failed', reason: 'interrupted', attempts: 0 });
    expect(
      (await w.events()).filter((e) => e.event === 'run.requeued' && JSON.stringify(e).includes(second.runId)),
    ).toEqual([]);
  }, 180_000);
});
