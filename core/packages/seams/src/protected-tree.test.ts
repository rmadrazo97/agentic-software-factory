// plan-ofs WP6b (§9): `readTreeAt`, the plumbing under `Forge.readProtectedTree`. A real git repo in
// a temp folder; the tree is read from objects only (a link is never followed on disk).
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isTreePrefix, ProtectedTreeRefused, readTreeAt } from './protected-tree.js';

const ENV = {
  PATH: process.env.PATH ?? '',
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

let dir: string;
const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, env: ENV }).toString().trim();
async function commit(files: Record<string, string>, extra?: () => Promise<void> | void): Promise<string> {
  for (const [p, t] of Object.entries(files)) {
    await mkdir(join(dir, p, '..'), { recursive: true });
    await writeFile(join(dir, p), t);
  }
  await extra?.();
  g('add', '-A');
  g('commit', '-qm', 'c', '--allow-empty');
  return g('rev-parse', 'HEAD');
}
const gitDir = () => join(dir, '.git');
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof ProtectedTreeRefused ? e.code : 'other'),
  );

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-ptree-'));
  g('init', '-q', '-b', 'main');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readTreeAt', () => {
  it('reads every file under the prefix, relative to it, with its bytes; a missing folder is empty', async () => {
    const c = await commit({
      '.factory/factory.yaml': 'a\n',
      '.factory/workers/w/worker.md': 'b\n',
      'README.md': 'r\n',
    });
    const entries = await readTreeAt(gitDir(), c, '.factory/');
    expect(entries.map((e) => [e.path, e.bytes.toString()])).toEqual([
      ['factory.yaml', 'a\n'],
      ['workers/w/worker.md', 'b\n'],
    ]);
    expect(await readTreeAt(gitDir(), c, 'missing/')).toEqual([]);
  });

  it('refuses a symbolic link under the folder, and a folder that is itself a link', async () => {
    const c = await commit({ '.factory/factory.yaml': 'a\n' }, () => symlink('/etc/hosts', join(dir, '.factory/x')));
    expect(await refusal(readTreeAt(gitDir(), c, '.factory/'))).toBe('symlink');
    await rm(join(dir, '.factory'), { recursive: true });
    await mkdir(join(dir, 'real'));
    await writeFile(join(dir, 'real/factory.yaml'), 'a\n');
    const d = await commit({}, () => symlink('real', join(dir, '.factory')));
    expect(await refusal(readTreeAt(gitDir(), d, '.factory/'))).not.toBeNull();
  });

  it('refuses a submodule (gitlink) under the folder', async () => {
    await commit({ '.factory/factory.yaml': 'a\n' });
    g('update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},.factory/sub`);
    g('commit', '-qm', 'gitlink');
    expect(await refusal(readTreeAt(gitDir(), g('rev-parse', 'HEAD'), '.factory/'))).toBe('gitlink');
  });

  it('refuses a commit it cannot read and a prefix that is not a folder prefix', async () => {
    const c = await commit({ '.factory/factory.yaml': 'a\n' });
    expect(await refusal(readTreeAt(gitDir(), 'f'.repeat(40), '.factory/'))).toBe('invalid');
    expect(await refusal(readTreeAt(gitDir(), c, '.factory'))).toBe('invalid');
    expect(await refusal(readTreeAt(gitDir(), c, '.factory/factory.yaml/'))).toBe('invalid');
    for (const bad of ['/x/', 'a/../b/', './', 'x', 'a//']) expect(isTreePrefix(bad), bad).toBe(false);
    expect(isTreePrefix('')).toBe(true);
    expect(isTreePrefix('.factory/')).toBe(true);
  });
});
