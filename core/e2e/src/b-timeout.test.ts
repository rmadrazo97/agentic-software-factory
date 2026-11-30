// Scenario (b), plan §15 and invariant 8: a step that runs past the run's wall clock is ended by
// the sandbox timeout; the service still takes the worktree, publishes what exists (branch
// pushed), then fails the run with `limit`. Nothing retries with a higher limit.
import { git } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(b) timeout', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('times out, pushes the branch with what exists, fails `limit`, and shows it in needs-you', async () => {
    w = await World.create('b', { timeoutMinutes: 1 });
    const { key, runId } = await w.accepted();
    // The agent edits, then never ends. 1.5 s of the run's 60 s are left.
    w.script('sleep');
    w.sandbox.plantAfterNextEdit({ 'src/partial.ts': 'export const partial = true;\n' });
    await w.store.updateRun(runId, { wallMs: 58_500 });

    const t0 = Date.now();
    await w.tick();
    expect(Date.now() - t0).toBeLessThan(25_000);

    const s = await w.item(key);
    expect(s.item.state).toBe('failed');
    expect(s.run).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(s.run?.elapsedMs).toBeGreaterThanOrEqual(60_000);
    // The branch is pushed with what existed; no verify ran and factory/verify is unset.
    const branch = `factory/${key}-${runId}`;
    expect(await w.branches()).toContain(branch);
    const head = (await w.forge.listBranches(w.repo)).find((b) => b.name === branch)?.sha as string;
    const files = await git(['ls-tree', '-r', '--name-only', head], { gitDir: w.forge.originDir(w.repo) });
    expect(files.stdout.split('\n')).toContain('src/partial.ts');
    expect(w.sandbox.of('verify')).toEqual([]);
    expect(await w.forge.checks(w.repo, head)).toEqual([]);
    const ended = (await w.events()).filter((e) => e.event === 'step.ended').at(-1);
    expect(ended?.data).toMatchObject({ kind: 'build', state: 'failed', timedOut: true });

    const row = (await w.client.needsYou({})).rows.find((r) => r.kind === 'failed-run');
    expect(row).toMatchObject({ kind: 'failed-run', key, runId, reason: 'limit', branch });
    // Every process of the step is gone (invariant 7).
    expect(await w.fakeSandbox.list()).toEqual([]);
  }, 60_000);
});
