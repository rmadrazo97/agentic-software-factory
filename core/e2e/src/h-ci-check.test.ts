// Scenario (h), plan §15 and invariant 14: the CI credential check (§11) passes before any
// unattended run. A workflow at the protected head that reads a repository secret fails it: the
// accepted run stays queued (no sandbox, no step) and `status` shows the failing rule as
// `file:line rule fix`. Once the owner fixes the workflow on the default branch, the run starts.
import { START_REFUSED_HOLD_MS } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { GOOD_WORKFLOW, OWNER, REPO, SECRET_WORKFLOW } from './support/repo.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(h) CI credential check fails', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('keeps the run queued while the check fails, and starts it once the workflow is fixed', async () => {
    w = await World.create('h', { files: { '.github/workflows/ci.yml': SECRET_WORKFLOW } });
    const { key, runId } = await w.accepted();
    const triageExecs = w.sandbox.execs.length;

    await w.tick();
    await w.tick();
    const s = await w.item(key);
    expect(s.item.state).toBe('queued');
    expect(s.run).toMatchObject({ id: runId, state: 'queued' });
    expect(s.step?.kind).toBe('triage');
    expect(w.sandbox.execs.length).toBe(triageExecs);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused');
    // Logged once, not once per tick.
    expect(refused).toHaveLength(1);
    expect(refused[0]?.data).toMatchObject({ check: 'ci-check' });
    expect((refused[0]?.data as { rules?: string[] } | undefined)?.rules?.length).toBeGreaterThan(0);

    // `status` shows the failing workflow line and its fix.
    const health = await w.client.status({});
    if (health.kind !== 'factory') throw new Error('factory status expected');
    const ci = health.health.ciCheck.find((c) => c.app === w.app);
    expect(ci?.status).toBe('fail');
    expect(ci?.failures.some((f) => f.file === '.github/workflows/ci.yml' && f.line !== null)).toBe(true);

    // The owner fixes the workflow on the default branch (a new `.github` tree): the run starts.
    await w.forge.pushAs(w.repo, 'main', { authorId: OWNER.id, files: { '.github/workflows/ci.yml': GOOD_WORKFLOW } });
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const results = (await w.events()).filter((e) => e.event === 'ci_check.result').map((e) => e.data);
    expect(results.at(-1)).toMatchObject({ app: w.app, passed: true, failures: 0 });
    expect(results.some((r) => (r as { passed: boolean }).passed === false)).toBe(true);
  }, 60_000);

  it('a CI check broken in the App settings (workflows permission) keeps the run queued too', async () => {
    w = await World.create('h', {
      prepare: (forge) =>
        forge.setInstallation(REPO, {
          permissions: { contents: 'write', pull_requests: 'write', workflows: 'write', metadata: 'read' },
        }),
    });
    const { key } = await w.accepted();
    await w.tick();
    expect((await w.item(key)).run?.state).toBe('queued');
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toMatchObject([{ check: 'ci-check' }]);
    expect(w.sandbox.of('build-or-fix')).toEqual([]);
  }, 60_000);
});
