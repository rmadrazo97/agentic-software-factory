// AU-11 (#4): the core pack pinned from a folder of a repo (the factory repo's own packs/core),
// with no pack repo and no tag of its own. The lock records `path` and hashes that subtree only;
// `..`, hidden folders, a link or a file at `path`, and a link inside the subtree all refuse; the
// integrity checks are the root pin's. Each case runs on the test double and on the real spec.
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FACTORY_LOCK_FILE, SpecNotBuilt } from '@asf/api';
import { spec } from '@asf/spec';
import { afterEach, describe, expect, it } from 'vitest';
import { INSTALL_RULES, parseTree } from './commands/install.js';
import type { SpecLock } from './deps.js';
import { makeGit } from './git.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { testSpecLock } from './testing/spec-lock.js';

const FACTORY_URL = 'https://github.com/asf-packs/factory';
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

let t: TestEnv | undefined;
let factory: string;
let control: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: { PATH: process.env.PATH, HOME: t?.home, ...GIT_ENV } })
    .toString()
    .trim();
}

/** A factory repo (code at the root, the core pack in packs/core, no tag) and a control repo. */
async function setup(specLock: SpecLock): Promise<TestEnv> {
  await t?.cleanup();
  const env = await makeTestEnv({ specLock });
  t = env;
  const packsDir = join(env.home, 'packs');
  factory = join(packsDir, 'factory');
  env.deps.git = makeGit({
    PATH: process.env.PATH,
    HOME: env.home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${packsDir}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/asf-packs/',
  });
  await mkdir(join(factory, 'packs/core/skills/spec'), { recursive: true });
  await mkdir(join(factory, 'core/scripts'), { recursive: true });
  await writeFile(join(factory, 'README.md'), 'the factory\n');
  await writeFile(join(factory, 'core/scripts/poc.sh'), '#!/bin/sh\n');
  await writeFile(join(factory, 'packs/core/pack.yaml'), 'kind: Pack\nmetadata:\n  name: core\n');
  await writeFile(join(factory, 'packs/core/skills/spec/SKILL.md'), '---\nname: spec\n---\nWrite the spec.\n');
  git(factory, 'init', '-q', '-b', 'main');
  git(factory, 'add', '.');
  git(factory, 'commit', '-qm', 'factory');
  git(factory, 'tag', '-a', 'v0.9.0', '-m', 'v0.9.0');

  control = join(env.home, 'control');
  await mkdir(join(control, '.factory'), { recursive: true });
  git(control, 'init', '-q', '-b', 'main');
  env.deps.cwd = control;
  return env;
}

async function writeFactoryYaml(ref: string, path?: string): Promise<void> {
  await writeFile(
    join(control, '.factory/factory.yaml'),
    [
      'apiVersion: asf.dev/v1alpha1',
      'kind: Factory',
      'metadata:',
      '  name: owner',
      'spec:',
      '  packs:',
      '    core:',
      `      git: ${FACTORY_URL}`,
      `      ref: ${ref}`,
      ...(path === undefined ? [] : [`      path: ${path}`]),
      '  policies: [local]',
      '',
    ].join('\n'),
  );
}

const lockPath = () => join(control, FACTORY_LOCK_FILE);
const readLockText = () => readFile(lockPath(), 'utf8');
const head = () => git(factory, 'rev-parse', 'HEAD');

function realSpecBuilt(): boolean {
  try {
    spec.treeHash([]);
    return true;
  } catch (e) {
    if (e instanceof SpecNotBuilt) return false;
    throw e;
  }
}

const specs: [string, SpecLock][] = [['the test double', testSpecLock]];
if (realSpecBuilt()) specs.push(['the real spec', spec]);

afterEach(async () => {
  await t?.cleanup();
  t = undefined;
});

describe.each(specs)('AU-11: packs.core.path (%s)', (_name, specLock) => {
  it('locks the folder only: path in the lock, the subtree’s hash, the commit; --frozen passes', async () => {
    const env = await setup(specLock);
    await writeFactoryYaml('v0.9.0', 'packs/core');
    expect(await env.run('install', '--update')).toBe(0);
    const text = await readLockText();
    expect(text).toContain('    path: "packs/core"\n');
    const read = specLock.readLock(Buffer.from(text));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.lock.packs.core).toMatchObject({ git: FACTORY_URL, ref: 'v0.9.0', commit: head(), path: 'packs/core' });
    const sub = parseTree(git(factory, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD:packs/core'));
    expect(sub.map((e) => e.path).sort()).toEqual(['pack.yaml', 'skills/spec/SKILL.md']);
    expect(read.lock.packs.core.contentHash).toBe(specLock.treeHash(sub));
    const whole = parseTree(git(factory, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD'));
    expect(read.lock.packs.core.contentHash).not.toBe(specLock.treeHash(whole));
    expect(await env.run('install', '--frozen')).toBe(0);
  });

  it('a change outside the folder does not move the hash; a change inside it does', async () => {
    const env = await setup(specLock);
    await writeFactoryYaml('v0.9.0', 'packs/core');
    expect(await env.run('install', '--update')).toBe(0);
    const hashOf = (s: string) => /contentHash: "([^"]+)"/.exec(s)?.[1];
    const first = hashOf(await readLockText());

    await writeFile(join(factory, 'README.md'), 'the factory, again\n');
    git(factory, 'commit', '-qam', 'docs');
    await writeFactoryYaml(head(), 'packs/core'); // a full commit SHA pins as well as a tag
    expect(await env.run('install', '--update')).toBe(0);
    const second = await readLockText();
    expect(second).toContain(`ref: "${head()}"`);
    expect(hashOf(second)).toBe(first);

    await writeFile(join(factory, 'packs/core/pack.yaml'), 'kind: Pack\nmetadata:\n  name: core\n# next\n');
    git(factory, 'commit', '-qam', 'pack');
    await writeFactoryYaml(head(), 'packs/core');
    expect(await env.run('install', '--update')).toBe(0);
    expect(hashOf(await readLockText())).not.toBe(first);
  });

  it('a path that disagrees with the lock is a stale lock', async () => {
    const env = await setup(specLock);
    await writeFactoryYaml('v0.9.0', 'packs/core');
    expect(await env.run('install', '--update')).toBe(0);
    await writeFactoryYaml('v0.9.0');
    expect(await env.run('install', '--frozen')).toBe(1);
    expect(env.stdout()).toContain(`${INSTALL_RULES.stale} the lock disagrees with factory.yaml: path packs/core`);
  });

  it('refuses `..`, `.`, hidden folders and absolute paths before any fetch, and writes nothing', async () => {
    const env = await setup(specLock);
    for (const bad of ['../core', 'packs/../core', './packs/core', 'packs/.git', '.hidden', '/etc', 'packs//core']) {
      await writeFactoryYaml('v0.9.0', JSON.stringify(bad));
      env.out.length = 0;
      expect(await env.run('install', '--update'), bad).toBe(1);
      expect(env.stdout()).toContain(`${INSTALL_RULES.packs} packs.core.path is not a folder of the repo`);
    }
    await expect(access(lockPath())).rejects.toThrow();
  });

  it('refuses a path that is a file, a symbolic link, or missing', async () => {
    const env = await setup(specLock);
    execFileSync('ln', ['-s', 'packs/core', join(factory, 'linked')]);
    git(factory, 'add', '.');
    git(factory, 'commit', '-qm', 'link');
    git(factory, 'tag', '-a', 'v0.9.1', '-m', 'v0.9.1');
    await writeFactoryYaml('v0.9.1', 'linked');
    expect(await env.run('install', '--update')).toBe(1);
    expect(env.stdout()).toContain(`${INSTALL_RULES.tree} linked is not a folder at v0.9.1`);
    expect(env.stdout()).toContain('it is a blob');

    await writeFactoryYaml('v0.9.1', 'README.md');
    env.out.length = 0;
    expect(await env.run('install', '--update')).toBe(1);
    expect(env.stdout()).toContain(`${INSTALL_RULES.tree} README.md is not a folder`);

    await writeFactoryYaml('v0.9.1', 'packs/none');
    env.out.length = 0;
    expect(await env.run('install', '--update')).toBe(1);
    expect(env.stdout()).toContain(`${INSTALL_RULES.tree} packs/none is not a folder`);
    await expect(access(lockPath())).rejects.toThrow();
  });
});

describe.skipIf(!realSpecBuilt())('AU-11: packs.core.path with the real spec: regular files only', () => {
  it('a symbolic link inside the folder cannot be locked', async () => {
    const env = await setup(spec);
    execFileSync('ln', ['-s', '/etc/passwd', join(factory, 'packs/core/skills/spec/link')]);
    git(factory, 'add', '.');
    git(factory, 'commit', '-qm', 'link');
    git(factory, 'tag', '-a', 'v0.9.1', '-m', 'v0.9.1');
    await writeFactoryYaml('v0.9.1', 'packs/core');
    expect(await env.run('install', '--update')).toBe(1);
    expect(env.stdout()).toContain(INSTALL_RULES.tree);
    await expect(access(lockPath())).rejects.toThrow();
  });

  it('a lock with a bad path is refused by the spec reader', () => {
    const lock = (path: string) =>
      Buffer.from(
        [
          'lockVersion: 1',
          'packs:',
          '  core:',
          `    git: "${FACTORY_URL}"`,
          '    ref: "v0.9.0"',
          `    commit: "${'1'.repeat(40)}"`,
          `    contentHash: "sha256:${'a'.repeat(64)}"`,
          `    path: ${JSON.stringify(path)}`,
          '',
        ].join('\n'),
      );
    expect(spec.readLock(lock('packs/core')).ok).toBe(true);
    for (const bad of ['../x', '.git', 'a//b', '/abs']) expect(spec.readLock(lock(bad)).ok, bad).toBe(false);
  });
});
