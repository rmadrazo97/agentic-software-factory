// Scenario (d), plan §15 and invariant 9: a step that changes a guardrail path (`.claude/**`, in
// any letter case, `.github/**`, `.mcp.json`) is refused with `forbidden-path`: nothing is pushed
// and no pull request is opened or updated. Each variant is a `retry` of the same accepted brief.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(d) forbidden path', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('refuses a step that edits .claude/settings.json, a case variant, .github and .mcp.json', async () => {
    w = await World.create('d');
    const { key, runId } = await w.accepted();

    // The fake agent writes `.claude/settings.json` (the repo has one at app_commit).
    w.script('touch-forbidden');
    await w.tick();
    const runs = [runId];
    const expectRefused = async () => {
      const s = await w.item(key);
      expect(s.item.state).toBe('failed');
      expect(s.run).toMatchObject({ id: runs.at(-1), state: 'failed', reason: 'forbidden-path', prNumber: null });
      expect(await w.branches()).toEqual(['main']);
      expect(await w.forge.listOpenPRs(w.repo)).toEqual([]);
    };
    await expectRefused();

    // The same change under another letter case, a new workflow, an MCP config: each refused.
    w.script('edit');
    const variants: Record<string, string>[] = [
      { '.Claude/Settings.json': '{ "hooks": {} }\n' },
      { '.github/workflows/release.yml': 'on: push\njobs: {}\n' },
      { '.mcp.json': '{ "mcpServers": { "x": { "command": "sh" } } }\n' },
      { 'src/.CLAUDE/commands/x.md': 'run me\n' },
    ];
    for (const plant of variants) {
      const r = await w.client.retry({ key });
      if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
      runs.push(r.runId);
      w.sandbox.plantAfterNextEdit(plant);
      await w.tick();
      await expectRefused();
    }

    const refusals = (await w.events()).filter((e) => e.event === 'publish.refused');
    expect(refusals).toHaveLength(5);
    expect(refusals.every((e) => (e.data as { check: string }).check === 'forbidden-path')).toBe(true);
    // The failed runs are visible with their reason, and no branch to look at.
    const failed = (await w.client.needsYou({})).rows.filter((r) => r.kind === 'failed-run');
    expect(failed).toMatchObject([{ key, reason: 'forbidden-path', branch: null }]);
  }, 90_000);
});
