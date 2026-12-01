// Scenario (e), plan §15 and invariant 4: the binary in the sandbox must report exactly the
// Runner's pin at the protected head. A wrong version starts no agent and fails the run with
// `preflight` (triage: the item fails with `harness`); with the right binary, `retry` runs.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { itemFailReason, World } from './support/world.js';

describe.skipIf(!hasDatabase)('(e) wrong harness version', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('refuses the run before any agent starts; triage is refused too; retry with the pinned binary runs', async () => {
    w = await World.create('e');
    const { key, runId } = await w.accepted();

    w.script('wrong-version');
    await w.tick();
    const s = await w.item(key);
    expect(s.item.state).toBe('failed');
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'preflight', prNumber: null });
    // No agent ran: the sandbox only answered `--version`, and nothing was pushed.
    expect(w.sandbox.of('build-or-fix')).toEqual([]);
    expect(await w.branches()).toEqual(['main']);
    expect(await w.fakeSandbox.list()).toEqual([]);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused');
    expect(refused.map((e) => e.data)).toEqual([{ check: 'harness-version', rules: ['version-mismatch'] }]);

    // Triage runs in the same sandbox under the same pin: a wrong binary fails the item.
    const other = await w.client.request({ app: w.app, text: 'Another change' });
    await w.tick();
    // A triage failure has no run: the item carries the reason, in status and in needs-you.
    expect((await w.item(other.key)).item).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(await itemFailReason(w, other.key)).toBe('harness');
    expect((await w.client.needsYou({})).rows).toContainEqual({
      kind: 'failed-triage',
      id: `failed-triage:${other.key}`,
      key: other.key,
      app: w.app,
      reason: 'harness',
    });
    expect(w.sandbox.of('triage')).toHaveLength(1);

    // The pinned binary is back: a retry of the first item runs to its PR.
    w.script('edit');
    await w.client.retry({ key });
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'ci', harnessVersion: '2.1.7' });
  }, 60_000);
});
