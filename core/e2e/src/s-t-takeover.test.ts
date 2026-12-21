// Scenarios (s) and (t), plan-v0.2 §3.6 and §9, invariant 18: `factory start` on an item whose
// run was killed reads the run branch's diff before it opens anything. The real service, the real
// CLI bin and launcher, real git in the owner's clone (origin is FakeForge's bare repo behind an
// `insteadOf` rewrite) and a fake `claude` on PATH.
// (s) A run that writes AGENTS.md is killed: `start` prints the file and class, exits 3 and
//     creates no branch or worktree. The same for a run that writes docs/x.md when the base
//     CLAUDE.md imports it with `@docs/x.md`.
// (t) After a later commit lands on the run branch, `--reviewed <the run's commit>` opens exactly
//     that commit on `session/<key>`; a SHA not on the branch is refused. v0.3: the session's
//     config holds no token (the retired `asfs.` session token); its agent signs in at the door's
//     `/session` endpoint and reads the brief through the takeover marker `start` recorded.
import { readStepInput } from '@asf/mcp';
import { editBehaviour, FAKE_CLAUDE_AGENTS_MD } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheUserToken, ensureCliBuilt } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { sessionUrl, signIn, tool } from './support/mcp.js';
import { Person } from './support/person.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

/** The base CLAUDE.md pulls docs/x.md in when the person's agent opens the folder. */
const IMPORTING = {
  'CLAUDE.md': '# my-app\n\nHouse rules: @docs/x.md\n',
  'docs/x.md': 'Keep functions small.\n',
};

/** request → triage → accept → build and publish (waiting on CI) → kill: a cancelled run with its branch. */
async function killedRun(w: World, text?: string) {
  const { key } = await w.accepted(text);
  await w.tick();
  const before = await w.item(key);
  expect(before.run?.state).toBe('waiting');
  await w.client.kill({ key });
  const s = await w.item(key);
  expect(s.item.state).toBe('cancelled');
  const run = s.run;
  if (!run?.headSha || !run.branch || !run.prNumber) throw new Error('the killed run has no published head');
  // The branch is still on the forge: what the takeover check reads.
  expect(await w.branches()).toContain(run.branch);
  return { key, run: { ...run, headSha: run.headSha, branch: run.branch, prNumber: run.prNumber } };
}

/** Nothing was created in the clone: no session branch, no worktree, no factory or takeover ref. */
function expectNothingCreated(p: Person, key: string): void {
  const refs = p.refs();
  expect(refs.filter((r) => r.includes(`session/${key}`))).toEqual([]);
  expect(refs.filter((r) => r.includes('factory/'))).toEqual([]);
  expect(refs.filter((r) => r.startsWith('refs/asf/'))).toEqual([]);
  expect(p.worktrees()).toEqual([p.clone]);
  expect(p.claude()).toBeNull();
}

describe.skipIf(!hasDatabase)('(s), (t) the takeover check of factory start', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(s) a killed run that wrote AGENTS.md, or a file CLAUDE.md imports, stops start with exit 3 and creates nothing', async () => {
    w = await World.create('s', { files: IMPORTING });
    // The owner's clone, made before any run branch exists (as on their machine).
    const p = await Person.create(w);

    w.script('write-agents-md');
    const a = await killedRun(w, 'Tidy the agents file');
    const ra = await p.start(w, [a.key, '--agent', 'claude']);
    expect(ra.code).toBe(3);
    // Printed once, by the CLI (the launcher returns the hits and prints none itself: V2-8, V2-3).
    expect(ra.stdout.match(/^ {2}AGENTS\.md {2}instruction$/gm)).toHaveLength(1);
    expect(ra.stdout).toContain(a.run.headSha);
    expect(ra.stderr).toContain('--reviewed');
    // The default edit is not a hit: only the instruction file is listed.
    expect(ra.stdout).not.toMatch(/FAKE_CLAUDE\.md {2}/);
    expectNothingCreated(p, a.key);

    w.script(editBehaviour('docs/x.md'));
    const b = await killedRun(w, 'Update the house rules');
    const rb = await p.start(w, [b.key, '--agent', 'claude']);
    expect(rb.code).toBe(3);
    // docs/x.md is no instruction file by name: it hits because the base CLAUDE.md imports it.
    expect(rb.stdout).toMatch(/^ {2}docs\/x\.md {2}instruction/m);
    expect(rb.stdout).not.toMatch(/AGENTS\.md {2}/);
    expectNothingCreated(p, b.key);

    // The service was only read: no session branch on the forge either, both items stay cancelled.
    expect((await w.branches()).filter((n) => n.startsWith('session/'))).toEqual([]);
    expect((await w.item(a.key)).item.state).toBe('cancelled');
    expect((await w.item(b.key)).item.state).toBe('cancelled');
  }, 90_000);

  it('(t) --reviewed opens exactly the reviewed commit though the branch moved; a SHA not on the branch is refused', async () => {
    w = await World.create('t', { oauth: true });
    const p = await Person.create(w);
    w.script('write-agents-md');
    const { key, run } = await killedRun(w);

    // Someone pushes a later commit to the run branch after the service last published it.
    const later = await w.forge.pushAs(w.repo, run.branch, {
      authorId: OWNER.id,
      files: { 'src/later.ts': 'export const later = 1;\n' },
    });
    expect(later).not.toBe(run.headSha);

    // Without --reviewed the moved head stops the start (the fetched head is not the run's).
    const moved = await p.start(w, [key, '--agent', 'claude']);
    expect(moved.code).toBe(1);
    expect(moved.stderr).toContain('takeover-head-moved');
    expectNothingCreated(p, key);

    // A commit that is not on the run branch is refused, even with --reviewed.
    const elsewhere = await w.forge.pushAs(w.repo, 'feature/elsewhere', {
      authorId: OWNER.id,
      files: { 'src/elsewhere.ts': 'export const e = 1;\n' },
    });
    const off = await p.start(w, [key, '--agent', 'claude', '--reviewed', elsewhere]);
    expect(off.code).toBe(1);
    expect(off.stderr).toContain('takeover-not-on-branch');
    expectNothingCreated(p, key);

    // The reviewed commit: the hits there are printed, and exactly that commit opens. signin 0.2:
    // the takeover marker is a decision, so it carries the owner's cached GitHub sign-in.
    await cacheUserToken(w);
    const ok = await p.start(w, [key, '--agent', 'claude', '--reviewed', run.headSha]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toMatch(/AGENTS\.md\s+instruction/);
    expect(ok.stdout).toContain(`#${run.prNumber}`);
    const opened = p.claude();
    expect(opened).toMatchObject({ head: run.headSha, branch: `session/${key}`, cwd: p.worktreePath(key) });
    expect(p.git(['rev-parse', `refs/heads/session/${key}`])).toBe(run.headSha);
    // The later commit is not in the session: its file is absent from the worktree.
    expect(p.git(['cat-file', '-e', `HEAD:src/later.ts`], p.worktreePath(key))).toBeNull();
    expect(p.git(['show', 'HEAD:AGENTS.md'], p.worktreePath(key))).toBe(FAKE_CLAUDE_AGENTS_MD.trim());
    // No factory/** branch or private takeover ref is left behind.
    expect(p.refs().filter((r) => r.includes('factory/') || r.startsWith('refs/asf/'))).toEqual([]);
    expect(p.worktrees().sort()).toEqual([p.clone, p.worktreePath(key)].sort());
    // start never writes to a run: the item and its run are as the kill left them.
    const after = await w.item(key);
    expect(after.item.state).toBe('cancelled');
    expect(after.run?.headSha).toBe(run.headSha);

    // Review M1 (owner call), kept under OAuth (v0.3 §3.6, the takeover marker): the session's
    // config names the door's read-only `/session` endpoint and holds no token; project settings
    // stay off for the run's commit (review M4) ...
    expect(opened?.argv.slice(-2)).toEqual(['--setting-sources', 'user']);
    const mcp = opened?.mcp;
    expect(mcp).toMatchObject({ url: sessionUrl(w), token: null });
    // ... the agent signs in with the owner's forge session and reads the taken-over item's
    // accepted brief: `factory start` recorded the passed takeover check (`session.takeover`).
    const bearer = await signIn(w, mcp?.url);
    expect(await readStepInput({ url: mcp?.url ?? '', token: bearer, key })).toMatchObject({
      ok: true,
      input: { kind: 'session', key },
    });
    expect((await w.events()).filter((e) => e.event === 'session.takeover')).toHaveLength(1);
    // The marker is honoured on `/session` only: `/mcp` serves an ended item nothing.
    expect(await tool(w, bearer, 'get_step_input', { key })).toMatchObject({
      ok: false,
      error: { error: { code: 'not-found' } },
    });
    // ... until a new run starts: the marker names the taken-over run only, so once a later run of
    // the item has ended too, the same session reads nothing (the owner's new `start` would ask).
    await w.client.retry({ key });
    await w.client.kill({ key });
    expect((await w.item(key)).item.state).toBe('cancelled');
    expect(await tool(w, bearer, 'get_step_input', { key }, mcp?.url)).toMatchObject({
      ok: false,
      error: { error: { code: 'not-found' } },
    });
  }, 90_000);
});
