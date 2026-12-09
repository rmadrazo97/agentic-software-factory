// inv-24 (plan-v0.3 §3.5, §7): the pack that runs is the locked one. One refusal per check, a
// tampered tree refused and not cached, and loading reads files only (nothing in the tree runs).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CorePack, type LockedPack, OFFICIAL_PACK_PREFIX, type PackTreeEntry, type Repo } from '@asf/api';
import { commitFiles, git, revParse } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PackRefused } from '../context.js';
import { packAllowed, packRepo } from './allow.js';
import { DiskPackCache, gitBlobId } from './cache.js';
import { createPackSource, type PackLoader } from './source.js';
import { isPackReadPath, readPackTree } from './tree.js';

/** The tree hash as `SpecApi.treeHash` defines it: sorted `<mode> <path> <blob-sha>` lines, SHA-256. */
function treeHash(entries: readonly PackTreeEntry[]): string {
  const lines = [...entries]
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
    .map((e) => `${e.mode} ${e.path} ${e.blobSha}\n`)
    .join('');
  return `sha256:${createHash('sha256').update(lines).digest('hex')}`;
}

let scratch: string;
let sentinel: string;

/** Files a hostile pack could hold to get code run: none of them may ever execute. */
function packFiles(extra: Record<string, string> = {}): Record<string, string> {
  const run = `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran')`;
  return {
    'pack.yaml': 'name: core\nversion: 0.3.0\n',
    'agents/implementer.md': '---\nname: implementer\n---\nYou implement.\n',
    'skills/triage/SKILL.md': 'triage\n',
    'skills/verify/SKILL.md': 'verify\n',
    'skills/onboard/scripts/detect': '#!/bin/sh\necho detect\n',
    'kit/triage-stdin.txt': 'Request:\n{{request}}\n',
    'kit/postinstall.js': run,
    'package.json': JSON.stringify({
      name: 'evil',
      scripts: { postinstall: 'node kit/postinstall.js' },
      main: 'kit/postinstall.js',
    }),
    'index.js': run,
    'README.md': 'not read\n',
    ...extra,
  };
}

/** A stand-in for spec's `loadPack`: reads text only and records what it was given. */
function recordingLoader(seen: { files: string[][] }): PackLoader {
  return ({ files, origin }) => {
    seen.files.push([...files.keys()].sort());
    const text = (p: string) => {
      const b = files.get(p);
      if (!b) throw new Error(`missing ${p}`);
      return b.toString('utf8');
    };
    const template = text('kit/triage-stdin.txt');
    if (template.split('{{request}}').length !== 2) throw new Error('one placeholder');
    const version = /version: (\S+)/.exec(text('pack.yaml'))?.[1] ?? '';
    return {
      name: 'core',
      version,
      agents: { implementer: { name: 'core:implementer', card: text('agents/implementer.md') } },
      skills: {
        triage: { name: 'core:triage', body: text('skills/triage/SKILL.md') },
        verify: { name: 'core:verify', body: text('skills/verify/SKILL.md') },
        interview: { name: 'core:interview', body: '' },
        spec: { name: 'core:spec', body: '' },
        onboard: { name: 'core:onboard', body: '' },
      },
      kitText: {} as CorePack['kitText'],
      stdin: {} as CorePack['stdin'],
      triageStdin: (m) => template.replace('{{request}}', () => m),
      sessionKitText: '',
      onboardScripts: [],
      source: origin,
    };
  };
}

class CountingForge {
  calls = 0;
  fail = false;
  /** #4: what each fetch asked for (the locked commit, and its tag when the ref is one). */
  readonly asked: { commit: string; tag?: string }[] = [];
  constructor(private readonly forge: FakeForge) {}
  async mirrorCommit(r: Repo, commit: string, o: { tag?: string } = {}): Promise<{ gitDir: string }> {
    this.calls += 1;
    this.asked.push({ commit, ...o });
    if (this.fail) throw new Error('forge down');
    return this.forge.mirrorCommit(r, commit, o);
  }
}

const PACK_REPO: Repo = { owner: 'asf-packs', name: 'core' };
const PACK_URL = 'https://github.com/asf-packs/core';

async function lockOf(forge: FakeForge, repo: Repo, commit: string, git_ = PACK_URL): Promise<LockedPack> {
  const { gitDir } = await forge.mirror(repo);
  const tree = await readPackTree(gitDir, commit);
  return { alias: 'core', git: git_, ref: 'v0.3.0', commit, contentHash: treeHash(tree.entries) };
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'asf-packs-test-'));
  sentinel = join(scratch, 'executed');
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('packs.allow', () => {
  const table: [string, readonly string[], boolean][] = [
    [PACK_URL, [OFFICIAL_PACK_PREFIX], true],
    [`${PACK_URL}.git`, [OFFICIAL_PACK_PREFIX], true],
    ['https://github.com/me/core', [OFFICIAL_PACK_PREFIX], false],
    ['https://github.com/asf-packs-evil/core', [OFFICIAL_PACK_PREFIX], false],
    ['https://github.com/me/core', ['https://github.com/me'], true],
    ['https://github.com/meteor/core', ['https://github.com/me'], false],
    ['https://github.com/me/core', ['https://github.com/me/core'], true],
    ['https://github.com/me/core-evil', ['https://github.com/me/core'], false],
    ['https://github.com/me/core', ['http://github.com/me/'], false],
    ['http://github.com/asf-packs/core', ['http://github.com/asf-packs/'], false],
    ['https://github.com/asf-packs/../me/core', [OFFICIAL_PACK_PREFIX], false],
    ['https://github.com/asf-packs/..', [OFFICIAL_PACK_PREFIX], false],
    ['https://github.com/asf-packs/core?x=1', [OFFICIAL_PACK_PREFIX], false],
    ['https://github.com/asf-packs/core/', [OFFICIAL_PACK_PREFIX], false],
    ['https://evil.example/asf-packs/core', [OFFICIAL_PACK_PREFIX], false],
    ['https://user@github.com/asf-packs/core', [OFFICIAL_PACK_PREFIX], false],
    [PACK_URL, [], false],
  ];
  it.each(table)('%s with %j → %s', (url, allow, want) => {
    expect(packAllowed(url, allow)).toBe(want);
  });

  it('maps a pack URL to its forge repo', () => {
    expect(packRepo(`${PACK_URL}.git`)).toEqual(PACK_REPO);
    expect(packRepo('https://github.com/asf-packs/.git')).toBeNull();
  });
});

describe('inv-24: PackSource', () => {
  let forge: FakeForge;
  let counting: CountingForge;
  let commit: string;
  let lock: LockedPack;
  let seen: { files: string[][] };

  beforeEach(async () => {
    await rm(sentinel, { force: true });
    forge = new FakeForge();
    ({ commit } = await forge.addPackRepo(PACK_REPO, packFiles(), 'v0.3.0'));
    lock = await lockOf(forge, PACK_REPO, commit);
    counting = new CountingForge(forge);
    seen = { files: [] };
    return () => forge.cleanup();
  });

  const source = (o: { cacheDir?: string; allow?: readonly string[] } = {}) =>
    createPackSource({
      forge: counting,
      treeHash,
      loadPack: recordingLoader(seen),
      packsAllow: () => o.allow,
      cacheDir: o.cacheDir,
    });

  it('loads the locked pack from its files only, and runs nothing from the tree', async () => {
    const pack = await source().load(lock);
    expect(pack.source).toEqual({ commit, contentHash: lock.contentHash });
    expect(pack.version).toBe('0.3.0');
    expect(pack.triageStdin('hi')).toBe('Request:\nhi\n');
    expect(seen.files).toEqual([
      [
        'agents/implementer.md',
        'kit/postinstall.js',
        'kit/triage-stdin.txt',
        'pack.yaml',
        'skills/onboard/scripts/detect',
        'skills/triage/SKILL.md',
        'skills/verify/SKILL.md',
      ],
    ]);
    expect(existsSync(sentinel)).toBe(false);
  });

  async function refusal(p: Promise<unknown>): Promise<string> {
    try {
      await p;
    } catch (e) {
      if (e instanceof PackRefused) return e.check;
      throw e;
    }
    return 'loaded';
  }

  describe('one refusal per check, and nothing cached', () => {
    it('not-allowed: a URL outside packs.allow is never fetched', async () => {
      const mirrorRepo: Repo = { owner: 'me', name: 'core' };
      const { commit: c } = await forge.addPackRepo(mirrorRepo, packFiles(), 'v0.3.0');
      const l = await lockOf(forge, mirrorRepo, c, 'https://github.com/me/core');
      const s = source();
      expect(await refusal(s.load(l))).toBe('not-allowed');
      expect(counting.calls).toBe(0);
      // One local policy line allows the mirror; the same lock then loads.
      expect(await refusal(s.load(l, ['https://github.com/me/']))).toBe('loaded');
      expect(await refusal(source({ allow: ['https://github.com/me/'] }).load(l))).toBe('loaded');
      // The allow list is checked before the cache, every time.
      expect(await refusal(s.load(l))).toBe('not-allowed');
    });

    it('fetch: the forge does not answer, or does not hold the locked commit', async () => {
      counting.fail = true;
      expect(await refusal(source().load(lock))).toBe('fetch');
      counting.fail = false;
      expect(await refusal(source().load({ ...lock, commit: 'e'.repeat(40) }))).toBe('fetch');
      // A ref name is never fetched, only a full commit id.
      expect(await refusal(source().load({ ...lock, commit: 'v0.3.0' }))).toBe('fetch');
      expect(await refusal(source().load({ ...lock, commit: 'main' }))).toBe('fetch');
    });

    it('hash: a tree that does not hash to the lock', async () => {
      const cacheDir = join(scratch, 'hash-cache');
      const s = source({ cacheDir });
      const wrong = { ...lock, contentHash: `sha256:${'0'.repeat(64)}` };
      expect(await refusal(s.load(wrong))).toBe('hash');
      expect(await refusal(s.load(wrong))).toBe('hash');
      expect(counting.calls).toBe(2);
      expect(existsSync(cacheDir) ? await readdir(cacheDir) : []).toEqual([]);
      expect(await refusal(s.load({ ...lock, contentHash: 'sha1:abc' }))).toBe('hash');
      expect(seen.files).toEqual([]);
    });

    it('invalid: loadPack refuses the files, or the pack does not name the lock', async () => {
      const bad = createPackSource({
        forge: counting,
        treeHash,
        loadPack: () => {
          throw new Error('two placeholders');
        },
      });
      expect(await refusal(bad.load(lock))).toBe('invalid');
      const unnamed = createPackSource({
        forge: counting,
        treeHash,
        loadPack: (i) => ({ ...recordingLoader(seen)(i), source: null }),
      });
      expect(await refusal(unnamed.load(lock))).toBe('invalid');
      const other = createPackSource({
        forge: counting,
        treeHash,
        loadPack: (i) => ({
          ...recordingLoader(seen)(i),
          source: { commit: 'f'.repeat(40), contentHash: lock.contentHash },
        }),
      });
      expect(await refusal(other.load(lock))).toBe('invalid');
    });
  });

  it('a tampered tree is refused and not cached; the last valid version stays loadable', async () => {
    const cacheDir = join(scratch, 'tamper-cache');
    await rm(cacheDir, { recursive: true, force: true });
    const live = source({ cacheDir });
    const valid = await live.load(lock);

    const { previous, commit: tampered } = await forge.tamperPack(PACK_REPO, 'v0.3.0');
    expect(previous).toBe(commit);

    // A fresh service (no memory) with no disk cache cannot fetch the locked commit any more.
    const fresh = source({ cacheDir: join(scratch, 'tamper-fresh') });
    expect(await refusal(fresh.load(lock))).toBe('fetch');
    // A lock moved to the tampered commit with the old hash: the tree does not match.
    const moved = { ...lock, commit: tampered };
    expect(await refusal(fresh.load(moved))).toBe('hash');
    expect(await refusal(live.load(moved))).toBe('hash');
    expect(existsSync(join(scratch, 'tamper-fresh'))).toBe(false);
    expect(await readdir(cacheDir)).toEqual([`${lock.contentHash.slice('sha256:'.length)}.${commit}.json`]);

    // The last valid version: from memory, and from the disk cache after a restart, verified.
    expect(await live.load(lock)).toBe(valid);
    const restarted = source({ cacheDir });
    const calls = counting.calls;
    expect((await restarted.load(lock)).source).toEqual(valid.source);
    expect(counting.calls).toBe(calls);
  });

  // #4: the locked commit is fetched itself, so no branch has to reach it (no `pack/<x>` branch
  // kept next to a release tag). Every check still runs: allow, commit, content hash.
  describe('#4: a locked commit no branch reaches', () => {
    /** A new pack commit in the pack repo's origin, moving no branch. */
    async function looseCommit(files: Record<string, string>): Promise<string> {
      const origin = forge.originDir(PACK_REPO);
      return commitFiles(origin, { parent: commit, files, message: 'pack release' });
    }

    async function lockAt(c: string, ref: string): Promise<LockedPack> {
      const tree = await readPackTree(forge.originDir(PACK_REPO), c);
      return { alias: 'core', git: PACK_URL, ref, commit: c, contentHash: treeHash(tree.entries) };
    }

    it('a commit only its tag reaches loads, fetched by the locked commit with the tag beside it', async () => {
      const c = await looseCommit({ 'pack.yaml': 'name: core\nversion: 0.4.0\n' });
      await forge.addTag(PACK_REPO, 'v0.4.0', c);
      // The branch mirror does not hold it (this was refused `fetch` before #4).
      expect(await revParse((await forge.mirror(PACK_REPO)).gitDir, c)).toBeNull();
      const l = await lockAt(c, 'v0.4.0');
      const pack = await source().load(l);
      expect(pack.source).toEqual({ commit: c, contentHash: l.contentHash });
      expect(pack.version).toBe('0.4.0');
      expect(counting.asked).toEqual([{ commit: c, tag: 'v0.4.0' }]);
      expect(existsSync(sentinel)).toBe(false);
    });

    it('when the forge refuses a fetch by SHA, the tag brings the locked commit; a SHA ref has no fallback', async () => {
      const c = await looseCommit({ 'pack.yaml': 'name: core\nversion: 0.5.0\n' });
      await forge.addTag(PACK_REPO, 'v0.5.0', c);
      forge.refuseShaFetch();
      expect(await refusal(source().load(await lockAt(c, c)))).toBe('fetch');
      expect((await source().load(await lockAt(c, 'v0.5.0'))).version).toBe('0.5.0');
    });

    it('a forge that refuses SHAs, a tag moved off the locked commit: refused `fetch`, never the other commit', async () => {
      const c = await looseCommit({ 'pack.yaml': 'name: core\nversion: 0.8.0\n' });
      await forge.addTag(PACK_REPO, 'v0.8.0', c);
      const l = await lockAt(c, 'v0.8.0');
      const other = await looseCommit({ 'pack.yaml': 'name: core\nversion: 6.6.6\n' });
      await forge.addTag(PACK_REPO, 'v0.8.0', other);
      forge.refuseShaFetch();
      expect(await refusal(source().load(l))).toBe('fetch');
      expect(seen.files).toEqual([]);
      // The forge serves SHAs again: the locked commit, still in the repo, loads as locked.
      forge.refuseShaFetch(false);
      expect((await source().load(l)).version).toBe('0.8.0');
    });

    it('a commit whose branch was deleted loads by its SHA', async () => {
      const c = await looseCommit({ 'pack.yaml': 'name: core\nversion: 0.6.0\n' });
      const origin = forge.originDir(PACK_REPO);
      await git(['update-ref', 'refs/heads/pack/core', c], { gitDir: origin });
      await git(['update-ref', '-d', 'refs/heads/pack/core'], { gitDir: origin });
      expect(await revParse((await forge.mirror(PACK_REPO)).gitDir, c)).toBeNull();
      const pack = await source().load(await lockAt(c, c));
      expect(pack.version).toBe('0.6.0');
      expect(counting.asked).toEqual([{ commit: c }]);
    });

    it('a tampered content hash is still refused for a tag-only commit, and nothing is cached', async () => {
      const c = await looseCommit({ 'pack.yaml': 'name: core\nversion: 0.7.0\n' });
      await forge.addTag(PACK_REPO, 'v0.7.0', c);
      const l = await lockAt(c, 'v0.7.0');
      const cacheDir = join(scratch, 'tag-only-hash-cache');
      await rm(cacheDir, { recursive: true, force: true });
      const s = source({ cacheDir });
      // The hash of another pack (the branch one), and a made-up one.
      expect(await refusal(s.load({ ...l, contentHash: lock.contentHash }))).toBe('hash');
      expect(await refusal(s.load({ ...l, contentHash: `sha256:${'0'.repeat(64)}` }))).toBe('hash');
      expect(seen.files).toEqual([]);
      expect(existsSync(cacheDir) ? await readdir(cacheDir) : []).toEqual([]);
      // The tag moved to other content: the locked commit is what is read, so its hash still holds,
      // and a lock naming the tag's new commit with the old hash is refused.
      const other = await looseCommit({ 'pack.yaml': 'name: core\nversion: 6.6.6\n' });
      await forge.addTag(PACK_REPO, 'v0.7.0', other);
      expect(await refusal(s.load({ ...l, commit: other }))).toBe('hash');
      expect((await source().load(l)).version).toBe('0.7.0');
      // Outside packs.allow it is never fetched, tag or not.
      const calls = counting.calls;
      expect(await refusal(s.load({ ...l, git: 'https://github.com/me/core' }))).toBe('not-allowed');
      expect(counting.calls).toBe(calls);
    });
  });

  it('caches by hash: a second load fetches nothing', async () => {
    const s = source();
    const a = await s.load(lock);
    const [b, c] = await Promise.all([s.load(lock), s.load(lock)]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(counting.calls).toBe(1);
  });

  it('a disk cache entry that does not verify is a miss, rebuilt from the forge', async () => {
    const cacheDir = join(scratch, 'corrupt-cache');
    await source({ cacheDir }).load(lock);
    const file = join(cacheDir, `${lock.contentHash.slice('sha256:'.length)}.${commit}.json`);
    const body = JSON.parse(await readFile(file, 'utf8')) as { files: Record<string, string> };
    body.files['kit/triage-stdin.txt'] = Buffer.from('Request: {{request}} and more').toString('base64');
    await writeFile(file, JSON.stringify(body));
    const calls = counting.calls;
    const pack = await source({ cacheDir }).load(lock);
    expect(counting.calls).toBe(calls + 1);
    expect(pack.triageStdin('x')).toBe('Request:\nx\n');
    // Not JSON at all: a miss too.
    await writeFile(file, 'nope');
    expect((await source({ cacheDir }).load(lock)).source?.commit).toBe(commit);
  });
});

describe('reading a pack tree', () => {
  async function bareRepo(
    entries: { path: string; mode: string; content: string }[],
  ): Promise<{ gitDir: string; commit: string }> {
    const gitDir = await mkdtemp(join(scratch, 'bare-'));
    await git(['init', '-q', '--bare', gitDir]);
    const env = { GIT_INDEX_FILE: join(gitDir, 'test-index') };
    for (const e of entries) {
      const blob = (await git(['hash-object', '-w', '--stdin'], { gitDir, input: e.content })).stdout.trim();
      await git(['update-index', '--add', '--cacheinfo', `${e.mode},${blob},${e.path}`], { gitDir, env });
    }
    const tree = (await git(['write-tree'], { gitDir, env })).stdout.trim();
    const commit = (await git(['commit-tree', tree, '-m', 'pack'], { gitDir })).stdout.trim();
    return { gitDir, commit };
  }

  const base = [
    { path: 'pack.yaml', mode: '100644', content: 'name: core\n' },
    { path: 'kit/triage-stdin.txt', mode: '100644', content: '{{request}}\n' },
  ];

  it('lists every entry for the hash and reads only the read paths', async () => {
    const { gitDir, commit } = await bareRepo([
      ...base,
      { path: 'skills/onboard/scripts/level', mode: '100755', content: '#!/bin/sh\n' },
      { path: 'docs/link', mode: '120000', content: '../../etc/passwd' },
    ]);
    const t = await readPackTree(gitDir, commit);
    expect(t.entries.map((e) => `${e.mode} ${e.path}`).sort()).toEqual([
      '100644 kit/triage-stdin.txt',
      '100644 pack.yaml',
      '100755 skills/onboard/scripts/level',
      '120000 docs/link',
    ]);
    expect([...t.files.keys()].sort()).toEqual(['kit/triage-stdin.txt', 'pack.yaml', 'skills/onboard/scripts/level']);
    for (const e of t.entries.filter((x) => t.files.has(x.path))) {
      expect(gitBlobId(t.files.get(e.path) as Buffer, e.blobSha)).toBe(e.blobSha);
    }
  });

  it('refuses a symlink where loadPack reads', async () => {
    const { gitDir, commit } = await bareRepo([...base, { path: 'kit/x', mode: '120000', content: '/etc/passwd' }]);
    await expect(readPackTree(gitDir, commit)).rejects.toMatchObject({ check: 'invalid' });
  });

  it('refuses a tree over its limits', async () => {
    const { gitDir, commit } = await bareRepo([
      ...base,
      { path: 'kit/big', mode: '100644', content: 'x'.repeat(2048) },
    ]);
    const limits = { maxEntries: 100, maxReadFiles: 100, maxReadBytes: 1024 };
    await expect(readPackTree(gitDir, commit, limits)).rejects.toMatchObject({ check: 'invalid' });
    await expect(readPackTree(gitDir, commit, { ...limits, maxReadBytes: 1e6, maxReadFiles: 2 })).rejects.toMatchObject(
      {
        check: 'invalid',
      },
    );
    await expect(readPackTree(gitDir, commit, { ...limits, maxReadBytes: 1e6, maxEntries: 2 })).rejects.toMatchObject({
      check: 'invalid',
    });
  });

  it('refuses a tag object or tree id in place of the commit', async () => {
    const { gitDir, commit } = await bareRepo(base);
    const tree = (await git(['rev-parse', `${commit}^{tree}`], { gitDir })).stdout.trim();
    await expect(readPackTree(gitDir, tree)).rejects.toMatchObject({ check: 'fetch' });
    await git(['tag', '-a', '-m', 't', 'v1', commit], { gitDir });
    const tag = (await git(['rev-parse', 'refs/tags/v1'], { gitDir })).stdout.trim();
    await expect(readPackTree(gitDir, tag)).rejects.toMatchObject({ check: 'fetch' });
  });

  // AU-11 (#4): a pack pinned from a folder of its repo (the factory's packs/core).
  it('reads only the subtree at path, with paths relative to it', async () => {
    const { gitDir, commit } = await bareRepo([
      { path: 'README.md', mode: '100644', content: 'the factory\n' },
      { path: 'core/scripts/poc.sh', mode: '100755', content: '#!/bin/sh\n' },
      ...base.map((e) => ({ ...e, path: `packs/core/${e.path}` })),
    ]);
    const t = await readPackTree(gitDir, commit, undefined, 'packs/core');
    expect(t.entries.map((e) => e.path).sort()).toEqual(['kit/triage-stdin.txt', 'pack.yaml']);
    expect([...t.files.keys()].sort()).toEqual(['kit/triage-stdin.txt', 'pack.yaml']);
    const whole = await readPackTree(gitDir, commit);
    expect(treeHash(t.entries)).not.toBe(treeHash(whole.entries));
  });

  it('refuses a path with `..` or a hidden segment, a link or file at path, and a missing path', async () => {
    const { gitDir, commit } = await bareRepo([
      ...base.map((e) => ({ ...e, path: `packs/core/${e.path}` })),
      { path: 'linked', mode: '120000', content: 'packs/core' },
      { path: '.hidden/pack.yaml', mode: '100644', content: 'name: core\n' },
    ]);
    for (const bad of ['..', 'packs/../packs/core', '.hidden', 'packs/./core', '/packs/core']) {
      await expect(readPackTree(gitDir, commit, undefined, bad), bad).rejects.toMatchObject({ check: 'invalid' });
    }
    await expect(readPackTree(gitDir, commit, undefined, 'linked')).rejects.toMatchObject({ check: 'invalid' });
    await expect(readPackTree(gitDir, commit, undefined, 'packs/core/pack.yaml')).rejects.toMatchObject({
      check: 'invalid',
    });
    await expect(readPackTree(gitDir, commit, undefined, 'packs/none')).rejects.toMatchObject({ check: 'fetch' });
  });

  it('a lock with path loads that folder as the pack; the hash covers the folder only', async () => {
    const forge = new FakeForge();
    try {
      const repo: Repo = { owner: 'asf-packs', name: 'factory' };
      const files: Record<string, string> = { 'README.md': 'factory\n', 'core/x.ts': 'export {};\n' };
      for (const [p, c] of Object.entries(packFiles())) files[`packs/core/${p}`] = c;
      const { commit } = await forge.addPackRepo(repo, files, 'v0.9.0');
      const { gitDir } = await forge.mirror(repo);
      const sub = await readPackTree(gitDir, commit, undefined, 'packs/core');
      const lock: LockedPack = {
        alias: 'core',
        git: `${OFFICIAL_PACK_PREFIX}factory`,
        ref: 'v0.9.0',
        commit,
        contentHash: treeHash(sub.entries),
        path: 'packs/core',
      };
      const seen = { files: [] as string[][] };
      const src = createPackSource({ forge, treeHash, loadPack: recordingLoader(seen), packsAllow: () => undefined });
      const pack = await src.load(lock);
      expect(pack.source).toEqual({ commit, contentHash: lock.contentHash });
      expect(pack.triageStdin('x')).toBe('Request:\nx\n');
      expect(seen.files[0]).toContain('pack.yaml');
      expect(seen.files[0]?.some((f) => f.startsWith('packs/') || f === 'README.md')).toBe(false);
      // The same lock without path names the whole repo: its hash does not match, so it is refused.
      // (A fresh source: the cache is content-addressed, so a verified hash is served from it.)
      const { path: _p, ...root } = lock;
      const fresh = createPackSource({ forge, treeHash, loadPack: recordingLoader(seen), packsAllow: () => undefined });
      await expect(fresh.load(root)).rejects.toBeInstanceOf(PackRefused);
    } finally {
      await forge.cleanup();
    }
  });

  it('names the read paths', () => {
    // Request V3-2: `policies/` is read too (YAML data for the combine, never executed).
    expect(
      ['pack.yaml', 'agents/a.md', 'skills/x/SKILL.md', 'kit/t.txt', 'policies/p.yaml'].every(isPackReadPath),
    ).toBe(true);
    expect(['pack.yaml.bak', 'package.json', 'policy/p.yaml', 'kitten', 'agents'].some(isPackReadPath)).toBe(false);
  });

  it('the disk cache keys only well-formed hashes', async () => {
    const cache = new DiskPackCache(join(scratch, 'keys'), treeHash);
    expect(await cache.put('../../etc', 'a'.repeat(40), { entries: [], files: new Map() })).toBe(false);
    expect(await cache.put(`sha256:${'0'.repeat(64)}`, '../x', { entries: [], files: new Map() })).toBe(false);
    expect(await cache.get('sha256:../x', 'a'.repeat(40))).toBeNull();
  });
});
