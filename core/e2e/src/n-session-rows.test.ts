// Scenario (n), plan §10 "Attended slice" and §15: `needs-you` adds rows read from the forge for
// the owner's own work: open pull requests not authored by the App (with their state) and pushed
// branches with no pull request, each with the files it shares with other open PRs (factory PRs
// included). Nothing of it is stored. Read through the real CLI bin and the API client.

import { FAKE_CLAUDE_EDIT_FILE } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER, STRANGER } from './support/repo.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(n) session rows and overlap in needs-you', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it("lists the owner's session PRs and branches with states and shared files, next to the factory's", async () => {
    w = await World.create('n');
    const { key } = await w.accepted();
    await w.tick();
    await w.ci(key, 'success');
    await w.tick();
    const factoryPr = await w.pr(key);
    expect(factoryPr.files).toEqual([FAKE_CLAUDE_EDIT_FILE]);

    // The owner's own work, pushed and opened by hand.
    const repo = w.repo;
    const red = await w.forge.pushAs(repo, 'session/ASF-1', {
      authorId: OWNER.id,
      files: { [FAKE_CLAUDE_EDIT_FILE]: 'mine\n', 'src/b.ts': 'export const b = 1;\n' },
    });
    const sessionPr = await w.forge.openPrAs(repo, { branch: 'session/ASF-1', title: 'My take', authorId: OWNER.id });
    w.forge.setCheck(repo, red, 'ci', 'failure');
    await w.forge.pushAs(repo, 'session/draft', { authorId: OWNER.id, files: { 'src/b.ts': 'export const b = 2;\n' } });
    const draftPr = await w.forge.openPrAs(repo, {
      branch: 'session/draft',
      title: 'Draft idea',
      authorId: OWNER.id,
      draft: true,
    });
    await w.forge.pushAs(repo, 'session/ASF-7', { authorId: OWNER.id, files: { 'src/c.ts': 'c\n' } });
    // Someone else's PR and branch are not the owner's work: not listed (but they still overlap).
    await w.forge.pushAs(repo, 'feature/theirs', { authorId: STRANGER.id, files: { 'src/b.ts': 'theirs\n' } });
    const theirs = await w.forge.openPrAs(repo, { branch: 'feature/theirs', title: 'Theirs', authorId: STRANGER.id });

    const cli = await factory(w, ['needs-you', '--json']);
    expect(cli.code).toBe(0);
    const out = JSON.parse(cli.stdout) as Awaited<ReturnType<typeof w.client.needsYou>>;
    expect(out).toEqual(await w.client.needsYou({}));
    expect(out.forgeUnavailable).toBe(false);
    expect(out.openSessionPrs).toBe(2);

    const kinds = out.rows.map((r) => `${r.kind}:${'prNumber' in r ? r.prNumber : 'branch' in r ? r.branch : ''}`);
    expect(kinds.sort()).toEqual(
      [
        `run-pr:${factoryPr.number}`,
        `session-pr:${sessionPr.number}`,
        `session-pr:${draftPr.number}`,
        'session-branch:session/ASF-7',
      ].sort(),
    );
    const byPr = (n: number) => out.rows.find((r) => r.kind === 'session-pr' && r.prNumber === n);
    expect(byPr(sessionPr.number)).toMatchObject({
      key: 'ASF-1',
      title: 'My take',
      branch: 'session/ASF-1',
      states: expect.arrayContaining(['checks_red']),
      sharedFiles: [
        { path: FAKE_CLAUDE_EDIT_FILE, prNumbers: [factoryPr.number] },
        { path: 'src/b.ts', prNumbers: [draftPr.number, theirs.number] },
      ],
    });
    expect(byPr(draftPr.number)).toMatchObject({
      key: null,
      states: expect.arrayContaining(['draft']),
      sharedFiles: [{ path: 'src/b.ts', prNumbers: [sessionPr.number, theirs.number] }],
    });
    expect(out.rows.find((r) => r.kind === 'session-branch')).toMatchObject({ key: 'ASF-7', branch: 'session/ASF-7' });
    expect(out.rows.find((r) => r.kind === 'run-pr')).toMatchObject({ key, prNumber: factoryPr.number });

    // Rows are read live, never stored: the owner merges the session PR by hand and it is gone.
    await w.forge.closePr(repo, draftPr.number);
    const after = await w.client.needsYou({});
    expect(after.rows.some((r) => r.kind === 'session-pr' && r.prNumber === draftPr.number)).toBe(false);
    expect(after.openSessionPrs).toBe(1);
    const stored = JSON.stringify(await w.events());
    expect(stored).not.toContain('session/ASF-1');
    expect(stored).not.toContain('My take');
  }, 60_000);
});
