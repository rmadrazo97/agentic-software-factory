// `factory install` (v0.3 §3.5, V3-6 acceptance): temp git repos for the pack and the control
// repo. `--frozen` fails on each of its three faults (missing, stale, tampered) and writes
// nothing; `--update` writes a lock the spec's reader accepts.
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FACTORY_LOCK_FILE, SpecNotBuilt } from '@asf/api';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INSTALL_RULES, parseTree, serializeLock } from './commands/install.js';
import type { SpecLock } from './deps.js';
import { makeGit } from './git.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { testSpecLock } from './testing/spec-lock.js';

const PACK_URL = 'https://github.com/asf-packs/core';
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

let t: TestEnv;
let packsDir: string;
let packDir: string;
let control: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: { PATH: process.env.PATH, HOME: t.home, ...GIT_ENV } })
    .toString()
    .trim();
}

async function setup(specLock: SpecLock = testSpecLock): Promise<void> {
  await t?.cleanup();
  t = await makeTestEnv({ specLock });
  packsDir = join(t.home, 'packs');
  packDir = join(packsDir, 'core');
  // `https://github.com/asf-packs/<x>` is fetched from the local folder: no network.
  t.deps.git = makeGit({
    PATH: process.env.PATH,
    HOME: t.home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${packsDir}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/asf-packs/',
  });
  await mkdir(join(packDir, 'skills/spec'), { recursive: true });
  await writeFile(join(packDir, 'pack.yaml'), 'kind: Pack\nmetadata:\n  name: core\n');
  await writeFile(join(packDir, 'skills/spec/SKILL.md'), '---\nname: spec\n---\nWrite the spec.\n');
  // Never run: install reads the tree with ls-tree and checks nothing out.
  await writeFile(join(packDir, 'package.json'), '{"scripts":{"postinstall":"touch ../../ran"}}\n');
  git(packDir, 'init', '-q', '-b', 'main');
  git(packDir, 'add', '.');
  git(packDir, 'commit', '-qm', 'core pack');
  git(packDir, 'tag', '-a', 'v0.3.0', '-m', 'v0.3.0');

  control = join(t.home, 'control');
  await mkdir(join(control, '.factory'), { recursive: true });
  await writeFactoryYaml(PACK_URL, 'v0.3.0');
  git(control, 'init', '-q', '-b', 'main');
  t.deps.cwd = control;
}

async function writeFactoryYaml(gitUrl: string, ref: string): Promise<void> {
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
      `      git: ${gitUrl}`,
      `      ref: ${ref}`,
      '  policies: [local]',
      '',
    ].join('\n'),
  );
}

const lockPath = () => join(control, FACTORY_LOCK_FILE);

/** Changes one hex digit of the lock's content hash; returns the hash it had. */
async function flipLockHash(): Promise<string> {
  const text = await readFile(lockPath(), 'utf8');
  const hash = /contentHash: "sha256:([0-9a-f]{64})"/.exec(text)?.[1] ?? '';
  const flipped = `${hash.slice(0, -1)}${hash.endsWith('0') ? '1' : '0'}`;
  await writeFile(lockPath(), text.replace(hash, flipped));
  return hash;
}
const readLockText = () => readFile(lockPath(), 'utf8');
const tagCommit = (tag = 'v0.3.0') => git(packDir, 'rev-parse', `${tag}^{commit}`);

beforeEach(async () => {
  await setup();
});
afterEach(async () => {
  await t.cleanup();
});

describe('factory install --update', () => {
  it('writes a lock the spec reader accepts: the tag’s commit and its tree hash', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    const read = testSpecLock.readLock(Buffer.from(await readLockText()));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const core = read.lock.packs.core;
    expect(core).toMatchObject({ git: PACK_URL, ref: 'v0.3.0', commit: tagCommit() });
    const entries = parseTree(git(packDir, 'ls-tree', '-r', '-z', '--full-tree', tagCommit()));
    expect(entries.map((e) => e.path).sort()).toEqual(['pack.yaml', 'package.json', 'skills/spec/SKILL.md']);
    expect(core.contentHash).toBe(testSpecLock.treeHash(entries));
    expect(t.stdout()).toContain('written (core v0.3.0 at');
    expect(t.stdout()).toContain('open a pull request');
    // Nothing from the pack ran.
    await expect(access(join(t.home, 'ran'))).rejects.toThrow();
  });

  it('a second run leaves the lock unchanged; --frozen then passes', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    const first = await readLockText();
    expect(await t.run('install', '--update')).toBe(0);
    expect(await readLockText()).toBe(first);
    expect(t.stdout()).toContain('unchanged');
    expect(await t.run('install', '--frozen')).toBe(0);
    expect(t.stdout()).toContain('.factory/factory.lock: matches (core v0.3.0');
  });

  it('takes a repo root or the .factory folder as its path', async () => {
    t.deps.cwd = t.home;
    expect(await t.run('install', '--update', join(control, '.factory'))).toBe(0);
    expect(await t.run('install', '--frozen', control)).toBe(0);
  });

  it('follows factory.yaml to a new tag', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    await writeFile(join(packDir, 'pack.yaml'), 'kind: Pack\nmetadata:\n  name: core\n# 0.4\n');
    git(packDir, 'commit', '-qam', 'next');
    git(packDir, 'tag', '-a', 'v0.4.0', '-m', 'v0.4.0');
    await writeFactoryYaml(PACK_URL, 'v0.4.0');
    expect(await t.run('install', '--update')).toBe(0);
    expect(await readLockText()).toContain(`commit: "${tagCommit('v0.4.0')}"`);
  });

  it('refuses a tag that does not exist, and writes nothing', async () => {
    await writeFactoryYaml(PACK_URL, 'v9.9.9');
    expect(await t.run('install', '--update')).toBe(1);
    expect(t.stdout()).toContain(INSTALL_RULES.fetch);
    await expect(access(lockPath())).rejects.toThrow();
  });
});

// P-L: an add-on pack pinned from a folder of a repo (the factory checkout's packs/visual), as
// setup pins the core pack: locked beside core, checked by --frozen, its own stale and tamper faults.
describe('factory install: add-on packs from a folder of the repo', () => {
  async function withVisual(path = 'visual'): Promise<void> {
    await mkdir(join(packDir, 'visual/skills/flow'), { recursive: true });
    await writeFile(join(packDir, 'visual/pack.yaml'), 'kind: Pack\nmetadata:\n  name: visual\n');
    await writeFile(join(packDir, 'visual/skills/flow/SKILL.md'), '---\nname: flow\n---\nDraw it.\n');
    git(packDir, 'add', '.');
    git(packDir, 'commit', '-qm', 'visual');
    git(packDir, 'tag', '-a', 'v0.4.0', '-m', 'v0.4.0');
    await visualYaml(path);
  }
  async function visualYaml(path = 'visual'): Promise<void> {
    await writeFile(
      join(control, '.factory/factory.yaml'),
      [
        'apiVersion: asf.dev/v1alpha1',
        'kind: Factory',
        'spec:',
        '  packs:',
        `    visual: { git: ${PACK_URL}, ref: v0.4.0, path: ${path} }`,
        `    core: { git: ${PACK_URL}, ref: v0.4.0 }`,
        '',
      ].join('\n'),
    );
  }

  it('--update locks core and the add-on (core first, the add-on with its folder); --frozen passes', async () => {
    await withVisual();
    expect(await t.run('install', '--update')).toBe(0);
    const read = testSpecLock.readLock(Buffer.from(await readLockText()));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const commit = tagCommit('v0.4.0');
    expect(read.lock.packs.core).toMatchObject({ ref: 'v0.4.0', commit });
    expect(read.lock.packs.visual).toMatchObject({ git: PACK_URL, ref: 'v0.4.0', commit, path: 'visual' });
    // The add-on's hash covers its folder only.
    const sub = git(packDir, 'rev-parse', `${commit}:visual`);
    expect(read.lock.packs.visual?.contentHash).toBe(
      testSpecLock.treeHash(parseTree(git(packDir, 'ls-tree', '-r', '-z', '--full-tree', sub))),
    );
    expect((await readLockText()).indexOf('  core:')).toBeLessThan((await readLockText()).indexOf('  visual:'));
    expect(t.stdout()).toContain(`written (core v0.4.0 at ${commit}`);
    expect(t.stdout()).toContain(`; visual v0.4.0 at ${commit}`);
    expect(await t.run('install', '--frozen')).toBe(0);
    expect(t.stdout()).toContain('matches (core v0.4.0');
  });

  it('--frozen: an add-on declared but not locked, or locked but no longer declared, is stale', async () => {
    await withVisual();
    expect(await t.run('install', '--update')).toBe(0);
    await writeFactoryYaml(PACK_URL, 'v0.4.0');
    t.out.length = 0;
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain('visual is locked but factory.yaml does not declare it');
    expect(await t.run('install', '--update')).toBe(0);
    expect(await readLockText()).not.toContain('visual');
    await visualYaml();
    t.out.length = 0;
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain('visual is not locked (factory.yaml declares it)');
  });

  it('refuses an add-on folder that is not a folder of the repo, before any fetch', async () => {
    await withVisual('../visual');
    expect(await t.run('install', '--update')).toBe(1);
    expect(t.stdout()).toContain('packs.visual.path is not a folder of the repo');
    await expect(access(lockPath())).rejects.toThrow();
  });
});

// P-H1: a core pack pinned before the review agent says so at install, never refuses.
describe('factory install: the review agent kit note', () => {
  it('a core pack without skills/review/SKILL.md gets a note; one with it does not', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    expect(t.stdout()).toContain('note: core v0.3.0 has no review agent kit (skills/review/SKILL.md)');
    await mkdir(join(packDir, 'skills/review'), { recursive: true });
    await writeFile(join(packDir, 'skills/review/SKILL.md'), '---\nname: review\n---\nReview it.\n');
    git(packDir, 'add', '.');
    git(packDir, 'commit', '-qm', 'review');
    git(packDir, 'tag', '-a', 'v0.5.0', '-m', 'v0.5.0');
    await writeFactoryYaml(PACK_URL, 'v0.5.0');
    t.out.length = 0;
    expect(await t.run('install', '--update')).toBe(0);
    expect(t.stdout()).not.toContain('review agent kit');
  });
});

describe('factory install --frozen: the three faults (each exits 1 and writes nothing)', () => {
  it('1. a missing lock', async () => {
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toMatch(/^\.factory\/factory\.lock:0 install\.lock-missing there is no factory\.lock/m);
    expect(t.stderr()).toContain('install --frozen refused');
    await expect(access(lockPath())).rejects.toThrow();
  });

  it('2. a stale lock: another ref, another URL, or not a lock at all', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    const good = await readLockText();
    git(packDir, 'tag', '-a', 'v0.3.1', '-m', 'v0.3.1');
    await writeFactoryYaml(PACK_URL, 'v0.3.1');
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(`${INSTALL_RULES.stale} the lock disagrees with factory.yaml: ref v0.3.0`);

    await writeFactoryYaml('https://github.com/asf-packs/core-mirror', 'v0.3.0');
    t.out.length = 0;
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(`${INSTALL_RULES.stale} the lock disagrees with factory.yaml: git ${PACK_URL}`);

    await writeFactoryYaml(PACK_URL, 'v0.3.0');
    await writeFile(lockPath(), 'lockVersion: 2\n');
    t.out.length = 0;
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(INSTALL_RULES.stale);
    expect(await readLockText()).toBe('lockVersion: 2\n');
    await writeFile(lockPath(), good);
    expect(await t.run('install', '--frozen')).toBe(0);
  });

  it('3a. a tampered pack: one byte changed and the tag moved (the old commit is gone)', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    const locked = await readLockText();
    const before = tagCommit();
    // FakeForge.tamperPack's shape: one byte changed, the tag and main moved, the old commit dropped.
    await writeFile(join(packDir, 'skills/spec/SKILL.md'), '---\nname: spec\n---\nWrite the spec!\n');
    git(packDir, 'commit', '-q', '--amend', '-a', '--no-edit');
    git(packDir, 'tag', '-f', '-a', 'v0.3.0', '-m', 'v0.3.0');
    git(packDir, 'reflog', 'expire', '--expire=now', '--all');
    git(packDir, 'gc', '-q', '--prune=now');
    expect(tagCommit()).not.toBe(before);

    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(
      `${INSTALL_RULES.tampered} v0.3.0 now names commit ${tagCommit()}; the lock says ${before}`,
    );
    expect(await readLockText()).toBe(locked);
  });

  it('3b. a tampered pack: the locked commit, but a tree that does not hash to the lock', async () => {
    expect(await t.run('install', '--update')).toBe(0);
    const hash = await flipLockHash();
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(
      `${INSTALL_RULES.tampered} the fetched tree of ${tagCommit()} hashes to sha256:${hash}`,
    );
  });
});

describe('factory install: usage', () => {
  it('needs exactly one of --frozen and --update (exit 2, nothing fetched or written)', async () => {
    expect(await t.run('install')).toBe(2);
    expect(t.stderr()).toContain('install needs --frozen (check) or --update (rewrite)');
    expect(await t.run('install', '--frozen', '--update')).toBe(2);
    await expect(access(lockPath())).rejects.toThrow();
  });

  it('refuses factory.yaml without packs.core, with another pack, or with a branch ref', async () => {
    await writeFile(join(control, '.factory/factory.yaml'), 'apiVersion: asf.dev/v1alpha1\nkind: Factory\nspec: {}\n');
    expect(await t.run('install', '--update')).toBe(1);
    expect(t.stdout()).toContain(`${INSTALL_RULES.packs} factory.yaml declares no packs.core`);
    await writeFile(
      join(control, '.factory/factory.yaml'),
      `spec:\n  packs:\n    core:\n      git: ${PACK_URL}\n      ref: v0.3.0\n    extra:\n      git: ${PACK_URL}\n      ref: v0.3.0\n`,
    );
    expect(await t.run('install', '--update')).toBe(1);
    // P-L: add-on packs are locked too; an alias the service does not load is still refused.
    expect(t.stdout()).toContain(
      'the service loads the core pack and the add-on packs security, new-product, visual; found extra',
    );
    await writeFactoryYaml(PACK_URL, 'main');
    expect(await t.run('install', '--update')).toBe(1);
    expect(t.stdout()).toMatch(/factory\.yaml:9 install\.packs packs\.core\.ref is not a tag/);
    await rm(join(control, '.factory/factory.yaml'));
    expect(await t.run('install', '--frozen')).toBe(2);
  });

  it('never follows a symbolic link for the lock', async () => {
    await writeFile(join(t.home, 'elsewhere.lock'), 'lockVersion: 1\n');
    execFileSync('ln', ['-s', join(t.home, 'elsewhere.lock'), lockPath()]);
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stderr()).toContain('is a symbolic link');
  });

  it('serialises the spec example layout, with every value quoted', () => {
    const text = serializeLock({
      lockVersion: 1,
      packs: {
        core: {
          alias: 'core',
          git: PACK_URL,
          ref: 'v1.2.3',
          commit: '1'.repeat(40),
          contentHash: `sha256:${'a'.repeat(64)}`,
        },
      },
    });
    expect(testSpecLock.readLock(Buffer.from(text))).toMatchObject({
      ok: true,
      lock: { packs: { core: { commit: '1'.repeat(40) } } },
    });
  });
});

/** True once V3-2 has replaced the wave-A placeholders in `@asf/spec`. */
function realSpecBuilt(): boolean {
  try {
    spec.treeHash([]);
    return true;
  } catch (e) {
    if (e instanceof SpecNotBuilt) return false;
    throw e;
  }
}

describe.skipIf(!realSpecBuilt())('factory install with the real @asf/spec', () => {
  it('--update writes a lock spec reads; --frozen passes, then fails on a flipped hash', async () => {
    await setup(spec);
    expect(await t.run('install', '--update')).toBe(0);
    const text = await readLockText();
    expect(spec.readLock(Buffer.from(text)).ok).toBe(true);
    expect(await t.run('install', '--frozen')).toBe(0);
    await flipLockHash();
    expect(await t.run('install', '--frozen')).toBe(1);
    expect(t.stdout()).toContain(INSTALL_RULES.tampered);
  });

  it('a pack holding a symbolic link cannot be locked (the spec hashes regular files only)', async () => {
    await setup(spec);
    execFileSync('ln', ['-s', '/etc/passwd', join(packDir, 'skills/spec/link')]);
    git(packDir, 'add', '.');
    git(packDir, 'commit', '-qm', 'link');
    git(packDir, 'tag', '-a', 'v0.3.1', '-m', 'v0.3.1');
    await writeFactoryYaml(PACK_URL, 'v0.3.1');
    expect(await t.run('install', '--update')).toBe(1);
    expect(t.stdout()).toContain(INSTALL_RULES.tree);
    await expect(access(lockPath())).rejects.toThrow();
  });
});
