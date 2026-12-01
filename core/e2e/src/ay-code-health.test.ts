// v0.5 scenario (ay), plan-v0.5 3.4 and invariant 45: with `code-health` in `approveMerge.require`
// (the owner's merged Policy line), a red or absent `code-health` status is full review, through
// v0.1's tier function unchanged. A `failure` is red CI first: the run gets a fix step with the
// failed check as its input (scenario i). The owner may merge over red on the forge (the ruleset's
// bypass list); heartbeat number 8 then counts one trip, marked as a merge over red.
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS } from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(ay) the code-health gate', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('red, then absent: full review each time; the owner merges over red; number 8 counts one trip, marked', async () => {
    w = await World.create('ay', {
      maxOpenPRs: 3,
      require: ['factory/verify', CODE_HEALTH_STATUS],
      autoMerge: { paths: ['**'], maxLines: 200, require: ['ci', CODE_HEALTH_STATUS] },
    });

    // Red as `failure`: red CI, so a fix step starts with `code-health` as the failed check.
    const red = await w.accepted('Add a --csv-header flag');
    await w.tick();
    await w.ci(red.key, 'success');
    await w.ci(red.key, 'failure', CODE_HEALTH_STATUS);
    await w.tick();
    expect((await w.item(red.key)).run).toMatchObject({ waitKind: 'ci', fixSteps: 1 });
    expect(w.sandbox.of('build-or-fix').at(-1)?.input).toMatchObject({
      kind: 'fix',
      failedChecks: [{ name: CODE_HEALTH_STATUS, conclusion: 'failure' }],
    });
    // On the fix's head the job finishes not green (neutral): the tier reads red, full review.
    const head = await w.ci(red.key, 'success');
    w.forge.setCheck(w.repo, head, CODE_HEALTH_STATUS, 'neutral');
    w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, 'success');
    await w.tick();
    expect((await w.item(red.key)).run).toMatchObject({
      waitKind: 'review',
      tier: 'full-review',
      wouldAutoMerge: false,
      autoMergeBlockers: ['not-approve-merge', 'required-status-not-green'],
    });

    // Absent: full review too.
    const absent = await w.accepted('Add a --tsv flag');
    await w.tick();
    await w.ci(absent.key, 'success');
    await w.ci(absent.key, 'success', DIFF_COVERAGE_STATUS);
    await w.tick();
    expect((await w.item(absent.key)).run).toMatchObject({
      waitKind: 'review',
      tier: 'full-review',
      wouldAutoMerge: false,
      autoMergeBlockers: ['not-approve-merge', 'required-status-missing'],
    });
    const status = await factory(w, ['status', absent.key]);
    expect(status.stdout).toContain('required-status-missing');

    // The job runs again on the red run's head and fails; the owner approves and merges on the
    // forge over red (the bypass). The service records the merge and reports it at merge.
    w.forge.setCheck(w.repo, head, CODE_HEALTH_STATUS, 'failure');
    await w.review(red.key, 'approved');
    const pr = await w.pr(red.key);
    await w.forge.mergeByOwner(w.repo, pr.number, pr.headSha, 'over red');
    await w.tick();
    expect((await w.item(red.key)).item.state).toBe('merged');
    expect(w.forge.mergeGuardTrips).toEqual([]);
    const reports = (await w.events()).filter((e) => e.event === 'automerge.report').map((e) => e.data);
    expect(reports).toContainEqual({
      would: false,
      blockers: ['not-approve-merge', 'required-status-not-green'],
      at: 'merge',
    });

    // Number 8: one trip (the merged head's `code-health` failed), marked as a merge over red.
    const digest = await w.client.digest({});
    expect(digest.heartbeat.find((h) => h.n === 8)).toMatchObject({ count: 1, note: 'includes merges over red' });
  }, 180_000);
});
