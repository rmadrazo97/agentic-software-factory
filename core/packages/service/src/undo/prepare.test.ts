// Undo on real throwaway git repositories: changes land as squash and merge commits made by git
// itself, and a change taken back is compared with what `git revert` makes of it.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, readTar, tarFromEntries } from '@asf/seams';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitSpecial, type Env, REPO, type SpecialEntry, setup } from '../publish/testing/helpers.js';
import { goBackTo, takeBack, type Undo } from './prepare.js';

let dir: string;
let gitDir: string;
let env: Env | null = null;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-undo-'));
  gitDir = join(dir, '.git');
  await run('init', '-q', '-b', 'main');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await env?.cleanup();
  env = null;
});

const run = async (...args: string[]): Promise<string> => (await git(args, { cwd: dir })).stdout.trim();
const tree = (commit: string) => run('rev-parse', `${commit}^{tree}`);
const show = (commit: string, path: string) => run('show', `${commit}:${path}`);
const input = async (o: { deny?: string[]; exclude?: (p: string) => boolean } = {}) => ({
  gitDir,
  head: await run('rev-parse', 'main'),
  deny: o.deny ?? ['.env*'],
  exclude: o.exclude ?? null,
});

/** Files to write; null deletes. */
type Edit = Record<string, string | null>;

async function commit(title: string, edit: Edit): Promise<string> {
  for (const [path, content] of Object.entries(edit)) {
    if (content === null) {
      await rm(join(dir, path));
    } else {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), content);
    }
  }
  await run('add', '-A', '-f');
  await run('commit', '-q', '-m', title);
  return run('rev-parse', 'HEAD');
}

/** A change made in one commit per edit on its own branch, then landed on main by git. */
async function land(how: 'squash' | 'merge', title: string, edits: Edit[]): Promise<string> {
  await run('checkout', '-q', '-b', 'change');
  for (const [n, e] of edits.entries()) await commit(`${title}, part ${n + 1}`, e);
  await run('checkout', '-q', 'main');
  if (how === 'merge') {
    await run('merge', '-q', '--no-ff', '-m', title, 'change');
  } else {
    await run('merge', '-q', '--squash', 'change');
    await run('commit', '-q', '-m', title);
  }
  await run('branch', '-q', '-D', 'change');
  return run('rev-parse', 'main');
}

/** Puts an undo on main, as the squash merge of its pull request does. */
async function ship(u: Undo, title: string): Promise<string> {
  const sha = await run('commit-tree', ready(u).tree, '-p', 'main', '-m', title);
  await run('reset', '-q', '--hard', sha);
  return sha;
}

/** The tree `git revert` gives for `change` on main. */
async function reverted(change: string, ...args: string[]): Promise<string> {
  await run('checkout', '-q', '--detach', 'main');
  await run('revert', '--no-edit', ...args, change);
  const out = await tree('HEAD');
  await run('checkout', '-q', 'main');
  return out;
}

function ready(u: Undo): Extract<Undo, { kind: 'ready' }> {
  if (u.kind !== 'ready') throw new Error(`not ready: ${JSON.stringify(u)}`);
  return u;
}

const LINES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const lines = (o: Record<number, string> = {}) => `${LINES.map((l, n) => o[n + 1] ?? l).join('\n')}\n`;

describe('take back one change', () => {
  it.each([
    { how: 'squash' as const, args: [] },
    { how: 'merge' as const, args: ['-m', '1'] },
  ])('a $how commit goes away whole and later work stays, as git revert does', async ({ how, args }) => {
    await commit('First', { 'src/app.ts': lines(), 'src/old.ts': 'old\n' });
    const change = await land(how, 'Export as CSV: "all" of it', [
      { 'src/csv.ts': 'csv\n', 'src/old.ts': null },
      { 'src/app.ts': lines({ 2: 'CSV' }) },
    ]);
    await commit('Later', { 'src/app.ts': lines({ 2: 'CSV', 9: 'LATER' }), 'src/later.ts': 'later\n' });

    const i = await input();
    const u = ready(await takeBack(i, change));
    expect(u.tree).toBe(await reverted(change, ...args));
    expect(await show(u.commit, 'src/app.ts')).toBe(lines({ 9: 'LATER' }).trim());
    expect(u.files).toEqual([
      { path: 'src/app.ts', change: 'changed' },
      { path: 'src/csv.ts', change: 'removed' },
      { path: 'src/old.ts', change: 'added' },
    ]);
    expect(u.commits).toEqual([
      { commit: change, at: await run('show', '-s', '--format=%cI', change), title: 'Export as CSV: "all" of it' },
    ]);
    expect(u.notUndone).toEqual([]);
    expect(u.database).toEqual([]);
    // One new commit on the head, no history rewritten, no ref moved, and the same commit each time.
    expect(await run('show', '-s', '--format=%P %T', u.commit)).toBe(`${i.head} ${u.tree}`);
    expect(await run('for-each-ref', '--format=%(objectname)')).toBe(i.head);
    expect(await takeBack(i, change)).toEqual(u);
  });

  it('stops when later work builds on the change, names the files and the version before it', async () => {
    await commit('First', { 'a.ts': lines() });
    const before = await commit('Second', { 'b.ts': 'b\n' });
    const change = await land('squash', 'Change', [{ 'a.ts': lines({ 4: 'CHANGE' }), 'new.ts': 'new\n' }]);
    await commit('Builds on it', { 'a.ts': lines({ 4: 'CHANGE AND MORE' }), 'new.ts': 'new\nand more\n' });

    const i = await input();
    expect(await takeBack(i, change)).toEqual({ kind: 'depends', paths: ['a.ts', 'new.ts'], goBackTo: before });
    const offered = ready(await goBackTo(i, before));
    expect(offered.tree).toBe(await tree(before));
    expect(offered.commits.map((c) => c.title)).toEqual(['Builds on it', 'Change']);
  });

  it.each([
    { name: 'a folder where the file was', was: 'tools', now: 'tools/b.ts' },
    { name: 'a file where the folder was', was: 'tools/b.ts', now: 'tools' },
    { name: 'the same file again', was: 'tools', now: 'tools' },
  ])('stops when later work made $name, and names the file itself', async ({ was, now }) => {
    const before = await commit('First', { 'a.ts': 'a\n', [was]: 'old\n' });
    const change = await commit('Change', { 'a.ts': 'A\n', [was]: null });
    await rm(join(dir, 'tools'), { recursive: true, force: true });
    await commit('Later', { [now]: 'new\n' });
    expect(await takeBack(await input(), change)).toEqual({ kind: 'depends', paths: [was], goBackTo: before });
  });

  it('stops when later work deleted a file the change edited', async () => {
    const before = await commit('First', { 'a.ts': 'a\n', 'b.ts': 'b\n' });
    const change = await commit('Change', { 'a.ts': 'A\n', 'b.ts': 'B\n' });
    await commit('Later', { 'a.ts': null });
    expect(await takeBack(await input(), change)).toEqual({ kind: 'depends', paths: ['a.ts'], goBackTo: before });
  });

  it('prepares nothing when git cannot merge, as a git older than 2.38', async () => {
    await commit('First', { 'a.ts': lines() });
    const change = await commit('Change', { 'a.ts': lines({ 2: 'CHANGE' }) });
    await commit('Later', { 'a.ts': lines({ 2: 'CHANGE', 9: 'LATER' }) });
    const i = await input();
    const path = process.env.PATH ?? '';
    const bin = join(dir, 'bin');
    await mkdir(bin);
    const old = `#!/bin/sh\nfor a in "$@"; do [ "$a" = merge-tree ] && exit 129; done\nPATH='${path}' exec git "$@"\n`;
    await writeFile(join(bin, 'git'), old, { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${path}`);
    try {
      expect(await takeBack(i, change)).toEqual({ kind: 'unreadable' });
    } finally {
      vi.unstubAllEnvs();
    }
    expect((await takeBack(i, change)).kind).toBe('ready');
  });

  it('merges a file whose mode later work changed, as git revert does', async () => {
    await commit('First', { 'run.sh': lines() });
    const change = await commit('Change', { 'run.sh': lines({ 4: 'CHANGE' }) });
    await run('update-index', '--chmod=+x', 'run.sh');
    await run('commit', '-q', '-m', 'Later');
    await run('reset', '-q', '--hard');
    const u = ready(await takeBack(await input(), change));
    expect(u.tree).toBe(await reverted(change));
    expect(await run('ls-tree', u.tree)).toMatch(/^100755 /u);
  });

  // Git would follow these moves: what was written to the protected file would come out in the
  // ordinary one.
  it.each([
    { name: 'denied', from: 'sample.env', to: '.env.example', why: 'denied' },
    { name: "another app's", from: 'mine/conf.txt', to: 'other/conf.txt', why: 'other-app' },
  ])('never copies what was later written to a $name file into the file it came from', async (c) => {
    await commit('First', { [c.from]: lines() });
    const change = await commit('Move', { [c.from]: null, [c.to]: lines() });
    await commit('Later', { [c.to]: `${lines()}INTERNAL_HOST=x\n` });

    const u = ready(await takeBack(await input({ exclude: (p) => p.startsWith('other/') }), change));
    expect(u.files).toEqual([{ path: c.from, change: 'added' }]);
    expect(u.notUndone).toEqual([{ path: c.to, why: c.why }]);
    expect(await show(u.commit, c.from)).toBe(lines().trim());
  });

  it('stops when later work changed a file that came out of a protected folder', async () => {
    const before = await commit('First', { '.github/x.yml': lines() });
    const change = await commit('Move', { '.github/x.yml': null, 'x.yml': lines() });
    await commit('Later', { 'x.yml': `${lines()}later\n` });
    expect(await takeBack(await input(), change)).toEqual({ kind: 'depends', paths: ['x.yml'], goBackTo: before });
  });

  it('an undo can be undone, and a change already taken back has nothing left', async () => {
    await commit('First', { 'a.ts': lines() });
    const change = await land('squash', 'Change', [{ 'a.ts': lines({ 4: 'CHANGE' }), 'new.ts': 'new\n' }]);
    const latest = await tree('main');

    const undo = await ship(await takeBack(await input(), change), 'Undo');
    expect(await takeBack(await input(), change)).toEqual({ kind: 'nothing', notUndone: [] });
    const again = ready(await takeBack(await input(), undo));
    expect(again.tree).toBe(latest);
    expect(again.commits.map((c) => c.title)).toEqual(['Undo']);
  });

  it('keeps protected, denied and excluded files as they are and lists them', async () => {
    await commit('First', { 'a.ts': 'a\n', '.github/ci.yml': 'one\n', 'other/x.ts': 'x\n' });
    const change = await land('merge', 'Change', [
      {
        'a.ts': 'A\n',
        '.github/ci.yml': 'two\n',
        '.Claude/settings.json': '{}\n',
        '.env.local': 'X=1\n',
        'docs/CODEOWNERS': '* @owner\n',
        'other/x.ts': 'X\n',
      },
    ]);
    // Later work on a protected file does not stop the undo: that file stays anyway.
    await commit('Later', { '.github/ci.yml': 'three\n' });

    const i = await input({ exclude: (p) => p.startsWith('other/') });
    const u = ready(await takeBack(i, change));
    expect(u.files).toEqual([{ path: 'a.ts', change: 'changed' }]);
    expect(u.notUndone).toEqual([
      { path: '.Claude/settings.json', why: 'harness-config' },
      { path: '.env.local', why: 'denied' },
      { path: '.github/ci.yml', why: 'forge-config' },
      { path: 'docs/CODEOWNERS', why: 'codeowners' },
      { path: 'other/x.ts', why: 'other-app' },
    ]);
    expect(await run('diff', '--name-only', i.head, u.commit)).toBe('a.ts');
  });

  it('a change to protected files only has nothing to take back, and says which', async () => {
    await commit('First', { 'a.ts': 'a\n' });
    const change = await commit('Workflow', { '.github/ci.yml': 'one\n' });
    expect(await takeBack(await input(), change)).toEqual({
      kind: 'nothing',
      notUndone: [{ path: '.github/ci.yml', why: 'forge-config' }],
    });
  });

  it('names the database changes among the files', async () => {
    await commit('First', { 'a.ts': 'a\n' });
    const change = await commit('Table', {
      'a.ts': 'A\n',
      'db/Migrations/001.ts': 'up\n',
      'prisma/schema.prisma': 'model\n',
      'store/add_column.sql': 'alter\n',
    });
    expect(ready(await takeBack(await input(), change)).database).toEqual([
      'db/Migrations/001.ts',
      'prisma/schema.prisma',
      'store/add_column.sql',
    ]);
  });
});

describe('go back to a version', () => {
  it('gives exactly that version, files added later included, and can be undone', async () => {
    await commit('First', { 'a.ts': 'a\n' });
    const version = await land('merge', 'Version', [{ 'a.ts': 'b\n', 'gone.ts': 'gone\n' }]);
    await land('squash', 'Second', [{ 'a.ts': 'c\n', 'gone.ts': null }]);
    await land('merge', 'Third', [{ 'new/x.ts': 'x\n' }, { 'new/y.ts': 'y\n' }]);
    const latest = await tree('main');

    const u = ready(await goBackTo(await input(), version));
    expect(u.tree).toBe(await tree(version));
    // Each change that goes away once, newest first: the commits inside a merge are not listed.
    expect(u.commits.map((c) => c.title)).toEqual(['Third', 'Second']);
    expect(u.files).toEqual([
      { path: 'a.ts', change: 'changed' },
      { path: 'gone.ts', change: 'added' },
      { path: 'new/x.ts', change: 'removed' },
      { path: 'new/y.ts', change: 'removed' },
    ]);

    const back = await ship(u, 'Go back');
    expect(ready(await takeBack(await input(), back)).tree).toBe(latest);
  });

  it('leaves protected files and submodules at the head and lists them', async () => {
    const version = await commit('Version', { 'a.ts': 'a\n', '.factory/app.yaml': 'old\n' });
    await commit('Later', { 'a.ts': 'b\n', '.factory/app.yaml': 'new\n', 'db/migrate/1.rb': 'up\n' });
    const head = await commitSpecial(gitDir, 'main', [{ path: 'vendor/lib', mode: '160000', content: version }]);
    const u = ready(await goBackTo({ ...(await input()), head }, version));
    expect(await show(u.commit, '.factory/app.yaml')).toBe('new');
    expect(u.files.map((f) => f.path)).toEqual(['a.ts', 'db/migrate/1.rb']);
    expect(u.database).toEqual(['db/migrate/1.rb']);
    expect(u.notUndone).toEqual([
      { path: '.factory/app.yaml', why: 'factory-config' },
      { path: 'vendor/lib', why: 'submodule' },
    ]);
  });

  it.each([
    { name: 'submodule', path: 'vendor/lib', mode: '160000' as const, why: 'submodule' },
    { name: 'link out of the repo', path: 'out', mode: '120000' as const, why: 'unexportable' },
  ])('does not bring back a $name that only the old version has, and lists it', async ({ path, mode, why }) => {
    const first = await commit('First', { 'a.ts': 'a\n' });
    const content = mode === '160000' ? first : '../../etc';
    const version = await commitSpecial(gitDir, first, [{ path, mode, content }]);
    await run('reset', '-q', '--hard', version);
    await run('rm', '-q', '-r', '--cached', path);
    await rm(join(dir, path), { recursive: true, force: true });
    const change = await commit('Change', { 'a.ts': 'A\n' });

    const i = await input();
    for (const u of [ready(await takeBack(i, change)), ready(await goBackTo(i, version))]) {
      expect(u.files).toEqual([{ path: 'a.ts', change: 'changed' }]);
      expect(u.notUndone).toEqual([{ path, why }]);
      expect(await run('ls-tree', '-r', '--name-only', u.tree)).toBe('a.ts');
    }
  });

  it('a change whose files all stay is not one that goes away', async () => {
    const version = await commit('Version', { 'a.ts': 'a\n' });
    await commit('Only a workflow', { '.github/ci.yml': 'one\n' });
    await commit('Only the other app', { 'other/x.ts': 'x\n' });
    await commit('Real', { 'a.ts': 'b\n', 'other/x.ts': 'X\n' });
    const u = ready(await goBackTo(await input({ exclude: (p) => p.startsWith('other/') }), version));
    expect(u.commits.map((c) => c.title)).toEqual(['Real']);
    expect(u.notUndone.map((n) => n.path)).toEqual(['.github/ci.yml', 'other/x.ts']);
  });

  it('prepares nothing when a path that would change cannot be read', async () => {
    const version = await commit('Version', { 'a.ts': 'a\n' });
    const blob = await run('rev-parse', `${version}:a.ts`);
    const entries = Buffer.concat([Buffer.from(`100644 blob ${blob}\t`), Buffer.from([0xff, 0])]);
    const odd = (await git(['mktree', '-z'], { gitDir, input: entries })).stdout.trim();
    const head = await run('commit-tree', odd, '-p', version, '-m', 'Odd name');
    const i = { ...(await input()), head };
    expect(await takeBack(i, head)).toEqual({ kind: 'unreadable' });
    expect(await goBackTo(i, version)).toEqual({ kind: 'unreadable' });
  });

  it('prepares nothing when an old file would push out a protected one', async () => {
    const version = await commit('Version', { tools: 'a file\n' });
    await commit('Later', { tools: null });
    await commit('Later still', { 'tools/.claude/settings.json': '{}\n' });
    expect(await goBackTo(await input(), version)).toEqual({ kind: 'unreadable' });
  });

  it('the version the app is at leaves nothing to do', async () => {
    const head = await commit('First', { 'a.ts': 'a\n' });
    expect(await goBackTo(await input(), head)).toEqual({ kind: 'nothing', notUndone: [] });
  });
});

it('only a commit of the branch itself is a version', async () => {
  const first = await commit('First', { 'a.ts': 'a\n' });
  await run('checkout', '-q', '-b', 'side');
  const inside = await commit('Inside a change', { 'b.ts': 'b\n' });
  await run('checkout', '-q', 'main');
  await run('merge', '-q', '--no-ff', '-m', 'Change', 'side');
  await run('checkout', '-q', 'side');
  const elsewhere = await commit('Elsewhere', { 'c.ts': 'c\n' });
  await run('checkout', '-q', 'main');

  const i = await input();
  for (const id of [inside, elsewhere, 'main', first.slice(0, 12), '--all', 'f'.repeat(40)]) {
    expect(await takeBack(i, id), id).toEqual({ kind: 'not-a-version' });
    expect(await goBackTo(i, id), id).toEqual({ kind: 'not-a-version' });
  }
  // The very first version has none before it.
  expect(await takeBack(i, first)).toEqual({ kind: 'not-a-version' });
  expect(await goBackTo(i, first)).toMatchObject({ kind: 'ready' });
});

describe('goes out through the existing checkout and publish', () => {
  /** Lands `files` and `special` on the forge's main; returns the commit. */
  async function push(e: Env, files: Edit, special: SpecialEntry[] = []): Promise<string> {
    const set = Object.entries(files).filter((f): f is [string, string] => f[1] !== null);
    const deletes = Object.keys(files).filter((f) => files[f] === null);
    let sha = await e.forge.pushAs(REPO, 'main', {
      authorId: e.forge.owner.id,
      files: Object.fromEntries(set),
      deletes,
    });
    if (special.length > 0) {
      const origin = e.forge.originDir(REPO);
      sha = await commitSpecial(origin, sha, special);
      await git(['update-ref', 'refs/heads/main', sha], { gitDir: origin });
    }
    e.store.runs.set(e.runId, { ...e.run(), appCommit: sha });
    return sha;
  }
  const inputOf = async (e: Env) => ({
    gitDir: (await e.forge.mirror(REPO)).gitDir,
    head: e.run().appCommit,
    deny: e.deny,
  });

  /** Publishes the undo as a step of the run: the pull request must hold it, whole. */
  async function published(e: Env, u: Extract<Undo, { kind: 'ready' }>): Promise<void> {
    await e.publisher.checkout({ repo: REPO, commit: e.run().appCommit, deny: e.deny });
    const worktree = await readTar(await e.publisher.checkout({ repo: REPO, commit: u.commit, deny: e.deny }));
    const out = await e.publisher.publishStep(e.runId, e.newStep(), tarFromEntries(worktree));
    expect(out).toMatchObject({ kind: 'published', changedPaths: u.files.map((f) => f.path) });
    const pushed = await git(['rev-parse', `refs/heads/${e.run().branch}^{tree}`], {
      gitDir: e.forge.originDir(REPO),
    });
    expect(pushed.stdout.trim()).toBe(u.tree);
  }

  it('the pull request holds the undo', async () => {
    env = await setup({ files: { 'a.ts': 'old\n', '.env': 'X=1\n', '.github/ci.yml': 'one\n' } });
    const change = await push(env, { 'a.ts': 'new\n', 'b.ts': 'b\n', '.github/ci.yml': 'two\n' });
    await push(env, { 'later.ts': 'later\n' });
    await published(env, ready(await takeBack(await inputOf(env), change)));
  });

  it('the service’s notes go with the change that brought them, or come back, as any file', async () => {
    const e = await setup({ files: { 'a.ts': 'old\n', 'context/recent/2026-01-01-GH-1.md': 'one\n' } });
    env = e;
    const version = (await e.forge.defaultBranch(REPO)).sha;
    const notes = { 'context/decisions/GH-2-1.md': 'two\n', 'context/recent/2026-12-13-GH-2.md': 'two\n' };
    const change = await push(e, { 'a.ts': 'new\n', ...notes, 'context/recent/2026-01-01-GH-1.md': null });
    const i = await inputOf(e);
    for (const u of [ready(await takeBack(i, change)), ready(await goBackTo(i, version))]) {
      expect(u.notUndone).toEqual([]);
      expect(u.files).toEqual([
        { path: 'a.ts', change: 'changed' },
        { path: 'context/decisions/GH-2-1.md', change: 'removed' },
        { path: 'context/recent/2026-01-01-GH-1.md', change: expect.any(String) },
        { path: 'context/recent/2026-12-13-GH-2.md', change: 'removed' },
      ]);
    }
    const u = ready(await takeBack(i, change));
    await e.publisher.checkout({ repo: REPO, commit: e.run().appCommit, deny: e.deny });
    const worktree = await readTar(await e.publisher.checkout({ repo: REPO, commit: u.commit, deny: e.deny }));
    const out = await e.publisher.publishStep(e.runId, e.newStep('undo'), tarFromEntries(worktree), { tree: u.tree });
    expect(out).toMatchObject({ kind: 'published', changedPaths: u.files.map((f) => f.path) });
  });

  const HIDDEN = '<!-- keep this short -->\n# Rules\n';
  it.each<{ name: string; old: Edit; special?: SpecialEntry[]; now: Edit; nowSpecial?: SpecialEntry[]; kept: object }>([
    {
      name: 'hidden text in an instruction file',
      old: { 'AGENTS.md': HIDDEN },
      now: { 'AGENTS.md': '# Rules\n' },
      kept: { path: 'AGENTS.md', why: 'hidden-text' },
    },
    {
      name: 'a link into a protected folder',
      old: { '.github/workflows/ci.yml': 'one\n' },
      special: [{ path: 'ci', mode: '120000', content: '.github/workflows' }],
      now: { ci: null },
      kept: { path: 'ci', why: 'forbidden-path' },
    },
    {
      name: 'a file that differs from a submodule only in case',
      old: { 'Vendor/Lib': 'a file\n' },
      now: { 'Vendor/Lib': null },
      nowSpecial: [{ path: 'vendor/lib', mode: '160000', content: 'a'.repeat(40) }],
      kept: { path: 'Vendor/Lib', why: 'forbidden-path' },
    },
  ])('$name, which the publisher refuses, stays as it is and is listed', async (c) => {
    const e = await setup({ files: { 'a.ts': 'old\n' } });
    env = e;
    const version = await push(e, c.old, c.special);
    const change = await push(e, { 'a.ts': 'new\n', ...c.now });
    if (c.nowSpecial) await push(e, {}, c.nowSpecial);

    const i = await inputOf(e);
    const undos = [ready(await takeBack(i, change)), ready(await goBackTo(i, version))];
    for (const u of undos) {
      expect(u.files).toEqual([{ path: 'a.ts', change: 'changed' }]);
      expect(u.notUndone).toContainEqual(c.kept);
    }
    expect(undos[0]?.tree).toBe(undos[1]?.tree);
    await published(e, undos[1] as Extract<Undo, { kind: 'ready' }>);
  });
});
