// Scenario (m), plan §7 and invariant 10: `dataBoundaries.deny` paths never enter a checkout and
// are never deleted by a publish (they are kept from the parent); a step that creates one is
// refused (`forbidden-path`). Edits and untracked files the step makes are all published.
import { git } from '@asf/seams';
import { FAKE_CLAUDE_EDIT_FILE } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { DENIED } from './support/repo.js';
import { World } from './support/world.js';

async function blob(w: World, commit: string, path: string): Promise<string | null> {
  const r = await git(['rev-parse', `${commit}:${path}`], { gitDir: w.forge.originDir(w.repo), check: false });
  return r.code === 0 ? r.stdout.trim() : null;
}

describe.skipIf(!hasDatabase)('(m) a denied file survives a publish', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('keeps denied files out of the checkout and in every published tree; refuses a new one', async () => {
    w = await World.create('m');
    const base = (await w.forge.defaultBranch(w.repo)).sha;
    const { key } = await w.accepted();
    w.sandbox.plantAfterNextEdit({ 'src/json.ts': 'export const json = true;\n', 'docs/new/notes.md': 'untracked\n' });
    await w.tick();

    // The agent never saw them.
    const build = w.sandbox.of('build-or-fix')[0];
    for (const p of Object.keys(DENIED)) expect(build?.worktree).not.toContain(p);
    expect(build?.worktree).toContain('src/export.ts');
    expect(build?.worktree).toContain('.claude/settings.json');

    // The published tree has them unchanged, plus every edit and new file of the step.
    const pr = await w.pr(key);
    for (const p of Object.keys(DENIED)) expect(await blob(w, pr.headSha, p)).toBe(await blob(w, base, p));
    expect(pr.files.sort()).toEqual([FAKE_CLAUDE_EDIT_FILE, 'docs/new/notes.md', 'src/json.ts']);

    // A fix step (red CI) that creates a new denied file is refused; the run fails.
    await w.ci(key, 'failure');
    w.sandbox.plantAfterNextEdit({ 'secrets/stolen.txt': 'x\n', '.env.local': 'TOKEN=1\n' });
    await w.tick();
    const s = await w.item(key);
    expect(s.run).toMatchObject({ state: 'failed', reason: 'forbidden-path', fixSteps: 1 });
    expect((await w.pr(key)).headSha).toBe(pr.headSha);
  }, 60_000);
});
