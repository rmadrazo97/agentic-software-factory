// `factory install --frozen | --update [path]` (v0.3 §3.5; spec "Packs", "CLI"). Local, with the
// person's own git: nothing is applied, and nothing from the pack is checked out or run (the pack
// is fetched into a temporary bare repository, read with `ls-tree`, and the folder is removed).
// `--frozen` fails on each of the spec's three faults: the lock is missing, it disagrees with
// `factory.yaml`, or the fetched content does not match it. `--update` rewrites the lock from
// `factory.yaml` for a pull request (a lock change is always a person's merge).
import type { Stats } from 'node:fs';
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  FACTORY_LOCK_FILE,
  type FactoryLock,
  formatSpecProblem,
  isPackPath,
  type LockedPack,
  mask,
  type PackTreeEntry,
  type SpecProblem,
} from '@asf/api';
import { isMap, isScalar, LineCounter, parseDocument } from 'yaml';
import type { CliDeps, GitRunner, SpecLock } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

export const FACTORY_YAML = '.factory/factory.yaml';
/** Larger files are refused before parsing (spec's own limit is smaller). */
const MAX_FILE_BYTES = 1024 * 1024;

/** The spec's `packSource` patterns (factory and lock schemas): an HTTPS URL with no user info. */
const PACK_GIT = /^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/;
const PACK_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

/** The rules `install` reports, as `file:line rule message fix`. */
export const INSTALL_RULES = {
  /** Fault 1: no lock. */
  missing: 'install.lock-missing',
  /** Fault 2: the lock disagrees with `factory.yaml` (or is not a valid lock). */
  stale: 'install.lock-stale',
  /** Fault 3: the fetched pack is not the locked one (moved tag, other commit, other tree). */
  tampered: 'install.lock-tampered',
  /** The pack could not be fetched at its ref: fails closed. */
  fetch: 'install.fetch',
  /** `factory.yaml` has no usable `packs.core`. */
  packs: 'install.packs',
  /** The pack's tree cannot be hashed (a link, a submodule, an unsafe path): nothing is locked. */
  tree: 'install.pack-tree',
} as const;

export interface InstallOptions {
  frozen?: boolean;
  update?: boolean;
}

/** `packs.core` as `factory.yaml` declares it. */
interface DeclaredPack {
  git: string;
  ref: string;
  /** AU-11: the pack's folder inside the repo (e.g. `packs/core` of the factory repo); absent: the root. */
  path?: string;
  line: number | null;
}

class Refused extends Error {
  constructor(readonly problems: SpecProblem[]) {
    super(problems.map(formatSpecProblem).join('; '));
  }
}

function problem(rule: string, file: string, ln: number | null, message: string, fix: string): SpecProblem {
  return { layer: 'resolve', rule, file, line: ln, message: mask(message), fix: mask(fix) };
}

async function readSmallFile(path: string, rel: string): Promise<Buffer | null> {
  let st: Stats;
  try {
    st = await lstat(path);
  } catch {
    return null;
  }
  if (st.isSymbolicLink()) throw new CliError(`${rel} is a symbolic link; refusing to follow it`, EXIT.refused);
  if (!st.isFile()) throw new CliError(`${rel} is not a file`, EXIT.refused);
  if (st.size > MAX_FILE_BYTES) throw new CliError(`${rel} is larger than ${MAX_FILE_BYTES} bytes`, EXIT.refused);
  return readFile(path);
}

/** `spec.packs` of `factory.yaml`: exactly `core` in v0.3, with a valid git URL and ref. */
export function declaredCorePack(bytes: Buffer): DeclaredPack {
  const lc = new LineCounter();
  const doc = parseDocument(bytes.toString('utf8'), { lineCounter: lc, uniqueKeys: true, prettyErrors: false });
  const fix = 'run `factory validate` and fix factory.yaml first';
  if (doc.errors.length > 0) {
    throw new Refused([problem(INSTALL_RULES.packs, FACTORY_YAML, null, 'factory.yaml is not valid YAML', fix)]);
  }
  const lineOf = (node: unknown): number | null => {
    const r = (node as { range?: [number, number, number] } | null)?.range;
    return r ? lc.linePos(r[0]).line : null;
  };
  const specNode = isMap(doc.contents) ? doc.contents.get('spec', true) : undefined;
  const packs = isMap(specNode) ? specNode.get('packs', true) : undefined;
  if (!isMap(packs)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(specNode),
        'factory.yaml declares no packs.core',
        'add spec.packs.core with git and ref (a tag vX.Y.Z)',
      ),
    ]);
  }
  const aliases = packs.items.map((p) => (isScalar(p.key) ? String(p.key.value) : '?'));
  const others = aliases.filter((a) => a !== 'core');
  if (others.length > 0) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(packs),
        `only the core pack is supported; found ${others.slice(0, 5).join(', ')}`,
        'remove the other packs',
      ),
    ]);
  }
  const corePair = packs.items.find((p) => isScalar(p.key) && p.key.value === 'core');
  const core = packs.get('core', true);
  const coreLine = lineOf(corePair?.key) ?? lineOf(packs);
  const git = isMap(core) ? core.get('git') : undefined;
  const ref = isMap(core) ? core.get('ref') : undefined;
  if (!isMap(core) || typeof git !== 'string' || typeof ref !== 'string' || !PACK_GIT.test(git)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        coreLine,
        'packs.core needs git (an https URL) and ref',
        'set packs.core.git and packs.core.ref',
      ),
    ]);
  }
  if (!PACK_TAG.test(ref) && !FULL_SHA.test(ref)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(isMap(core) ? core.get('ref', true) : null) ?? coreLine,
        'packs.core.ref is not a tag vX.Y.Z or a full commit SHA',
        'pin a tag; branches are not allowed',
      ),
    ]);
  }
  // AU-11: an optional folder of the repo (the factory repo's own packs/core): relative segments,
  // none starting with a dot, so `..`, `.` and hidden folders are refused before any fetch.
  const path = isMap(core) ? core.get('path') : undefined;
  if (path !== undefined && (typeof path !== 'string' || !isPackPath(path))) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(isMap(core) ? core.get('path', true) : null) ?? coreLine,
        'packs.core.path is not a folder of the repo (relative segments, no "." or ".." and no leading dot)',
        'set packs.core.path to a folder such as packs/core, or remove it for the repo root',
      ),
    ]);
  }
  return { git, ref, ...(typeof path === 'string' ? { path } : {}), line: coreLine };
}

async function gitOk(git: GitRunner, cwd: string, args: readonly string[]): Promise<string | null> {
  const r = await git(cwd, args);
  return r.code === 0 ? r.stdout : null;
}

function firstErrorLine(stderr: string): string {
  return line(
    stderr
      .split('\n')
      .find((l) => l.trim() !== '')
      ?.trim() ?? 'git failed',
  ).slice(0, 200);
}

/** Parses `git ls-tree -r -z --full-tree`: `<mode> <type> <sha>\t<path>\0`. Every entry is kept. */
export function parseTree(out: string): PackTreeEntry[] {
  const entries: PackTreeEntry[] = [];
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const m = /^([0-7]{6}) [a-z]+ ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(rec);
    if (!m?.[1] || !m[2] || !m[3]) throw new CliError(`unexpected git ls-tree entry: ${line(rec.slice(0, 80))}`);
    entries.push({ mode: m[1], path: m[3], blobSha: m[2] });
  }
  return entries;
}

/** The pack at `pack.ref`: the commit it names now, and that commit's tree entries. */
interface Fetched {
  commit: string;
  entries: PackTreeEntry[];
}

/**
 * Fetches `ref` of `gitUrl` into a temporary bare repository (no checkout, so no hook, filter or
 * pack file runs) and reads the commit and tree. Refuses with `install.fetch` when it cannot.
 */
async function fetchPack(deps: CliDeps, pack: DeclaredPack): Promise<Fetched> {
  const dir = await mkdtemp(join(tmpdir(), 'asf-install-'));
  try {
    const g = (args: readonly string[]) => deps.git(dir, ['--git-dir', dir, ...args]);
    const init = await g(['init', '--bare', '--quiet']);
    if (init.code !== 0) throw new CliError(`git init failed: ${firstErrorLine(init.stderr)}`);
    const tag = PACK_TAG.test(pack.ref);
    const want = tag ? `+refs/tags/${pack.ref}:refs/tags/${pack.ref}` : pack.ref;
    const f = await g(['fetch', '--no-tags', '--depth=1', '--quiet', '--', pack.git, want]);
    if (f.code !== 0) {
      throw new Refused([
        problem(
          INSTALL_RULES.fetch,
          FACTORY_YAML,
          pack.line,
          `cannot fetch ${pack.ref} from ${pack.git}: ${firstErrorLine(f.stderr)}`,
          'check the URL, the tag and your git access, then repeat',
        ),
      ]);
    }
    const name = tag ? `refs/tags/${pack.ref}^{commit}` : `${pack.ref}^{commit}`;
    const commit = (
      await gitOk(deps.git, dir, ['--git-dir', dir, 'rev-parse', '--verify', '--end-of-options', name])
    )?.trim();
    if (!commit || !FULL_SHA.test(commit)) throw new CliError(`${pack.ref} does not name a commit in ${pack.git}`);
    let treeish = commit;
    if (pack.path !== undefined) {
      // AU-11: the subtree at `path`, resolved through tree objects only (a link is never
      // followed); anything but a folder there refuses, so the lock hashes exactly that subtree.
      const kind = (await gitOk(deps.git, dir, ['--git-dir', dir, 'cat-file', '-t', `${commit}:${pack.path}`]))?.trim();
      if (kind !== 'tree') {
        throw new Refused([
          problem(
            INSTALL_RULES.tree,
            FACTORY_YAML,
            pack.line,
            `${pack.path} is not a folder at ${pack.ref} (${commit})${kind ? `: it is a ${kind}` : ''}`,
            'point packs.core.path at the folder holding pack.yaml',
          ),
        ]);
      }
      const id = (
        await gitOk(deps.git, dir, ['--git-dir', dir, 'rev-parse', '--verify', '--quiet', `${commit}:${pack.path}`])
      )?.trim();
      if (!id || !/^[0-9a-f]{40,64}$/.test(id)) throw new CliError(`cannot read ${pack.path} at ${commit}`);
      treeish = id;
    }
    const tree = await gitOk(deps.git, dir, ['--git-dir', dir, 'ls-tree', '-r', '-z', '--full-tree', treeish]);
    if (tree === null) throw new CliError(`cannot read the tree of ${commit}`);
    return { commit, entries: parseTree(tree) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The spec's tree hash; a tree it refuses (e.g. a symbolic link in the pack) refuses install. */
function hashOf(s: SpecLock, pack: DeclaredPack, fetched: Fetched): string {
  try {
    return s.treeHash(fetched.entries);
  } catch (e) {
    throw new Refused([
      problem(
        INSTALL_RULES.tree,
        FACTORY_YAML,
        pack.line,
        `the tree of ${pack.ref} (${fetched.commit}) cannot be locked: ${e instanceof Error ? e.message : 'refused'}`,
        'a pack holds regular files only: fix the pack, tag it again, then repeat',
      ),
    ]);
  }
}

function lockOf(pack: DeclaredPack, fetched: Fetched, s: SpecLock): FactoryLock {
  const core: LockedPack = {
    alias: 'core',
    git: pack.git,
    ref: pack.ref,
    commit: fetched.commit,
    contentHash: hashOf(s, pack, fetched),
    ...(pack.path === undefined ? {} : { path: pack.path }), // AU-11
  };
  return { lockVersion: 1, packs: { core } };
}

/** The lock file's text (the spec's layout; `alias` is the map key, not a field). */
export function serializeLock(l: FactoryLock): string {
  const c = l.packs.core;
  return [
    'lockVersion: 1',
    'packs:',
    '  core:',
    // Quoted: a commit of only digits would otherwise read back as a number.
    `    git: ${JSON.stringify(c.git)}`,
    `    ref: ${JSON.stringify(c.ref)}`,
    `    commit: ${JSON.stringify(c.commit)}`,
    `    contentHash: ${JSON.stringify(c.contentHash)}`,
    // AU-11: only a pack pinned from a folder carries `path`; a root pin's lock is as before.
    ...(c.path === undefined ? [] : [`    path: ${JSON.stringify(c.path)}`]),
    '',
  ].join('\n');
}

async function frozen(deps: CliDeps, s: SpecLock, root: string, pack: DeclaredPack): Promise<ExitCode> {
  const bytes = await readSmallFile(join(root, FACTORY_LOCK_FILE), FACTORY_LOCK_FILE);
  if (bytes === null) {
    throw new Refused([
      problem(
        INSTALL_RULES.missing,
        FACTORY_LOCK_FILE,
        null,
        'there is no factory.lock',
        'run `factory install --update` and merge the lock in a pull request',
      ),
    ]);
  }
  const read = s.readLock(bytes);
  if (!read.ok) {
    throw new Refused([
      ...read.problems,
      problem(
        INSTALL_RULES.stale,
        FACTORY_LOCK_FILE,
        null,
        'factory.lock is not a valid lock',
        'run `factory install --update`; never edit the lock by hand',
      ),
    ]);
  }
  const locked = read.lock.packs.core;
  const stale: string[] = [];
  if (locked.git !== pack.git) stale.push(`git ${locked.git} (factory.yaml: ${pack.git})`);
  if (locked.ref !== pack.ref) stale.push(`ref ${locked.ref} (factory.yaml: ${pack.ref})`);
  // AU-11
  if ((locked.path ?? null) !== (pack.path ?? null)) {
    stale.push(`path ${locked.path ?? '(root)'} (factory.yaml: ${pack.path ?? '(root)'})`);
  }
  if (stale.length > 0) {
    throw new Refused([
      problem(
        INSTALL_RULES.stale,
        FACTORY_LOCK_FILE,
        null,
        `the lock disagrees with factory.yaml: ${stale.join(', ')}`,
        'run `factory install --update` and merge the lock in a pull request',
      ),
    ]);
  }
  const fetched = await fetchPack(deps, pack);
  if (fetched.commit !== locked.commit) {
    throw new Refused([
      problem(
        INSTALL_RULES.tampered,
        FACTORY_LOCK_FILE,
        null,
        `${pack.ref} now names commit ${fetched.commit}; the lock says ${locked.commit}`,
        'the pack changed under its ref: find out why before you run `factory install --update`',
      ),
    ]);
  }
  const hash = hashOf(s, pack, fetched);
  if (hash !== locked.contentHash) {
    throw new Refused([
      problem(
        INSTALL_RULES.tampered,
        FACTORY_LOCK_FILE,
        null,
        `the fetched tree of ${locked.commit} hashes to ${hash}; the lock says ${locked.contentHash}`,
        'the pack content differs from the lock: find out why before you run `factory install --update`',
      ),
    ]);
  }
  deps.io.out(`${FACTORY_LOCK_FILE}: matches (core ${line(pack.ref)} at ${locked.commit}, ${locked.contentHash})`);
  return EXIT.ok;
}

async function update(deps: CliDeps, s: SpecLock, root: string, pack: DeclaredPack): Promise<ExitCode> {
  const path = join(root, FACTORY_LOCK_FILE);
  const before = await readSmallFile(path, FACTORY_LOCK_FILE);
  const fetched = await fetchPack(deps, pack);
  const text = serializeLock(lockOf(pack, fetched, s));
  // What is written must read back as a valid lock with the spec's own reader.
  const check = s.readLock(Buffer.from(text, 'utf8'));
  if (!check.ok) throw new Refused(check.problems);
  if (before?.toString('utf8') === text) {
    deps.io.out(`${FACTORY_LOCK_FILE}: unchanged (core ${line(pack.ref)} at ${fetched.commit})`);
    return EXIT.ok;
  }
  const tmp = join(root, '.factory', `.factory.lock.${process.pid}.tmp`);
  await writeFile(tmp, text, { mode: 0o644, flag: 'wx' });
  await rename(tmp, path);
  const c = check.lock.packs.core;
  deps.io.out(`${FACTORY_LOCK_FILE}: written (core ${line(c.ref)} at ${c.commit}, ${c.contentHash})`);
  deps.io.out('Commit it on a branch and open a pull request: a lock change is merged by a person.');
  return EXIT.ok;
}

export async function installCommand(deps: CliDeps, path: string | undefined, o: InstallOptions): Promise<ExitCode> {
  if (o.frozen === o.update) {
    throw new CliError(
      o.frozen
        ? 'install takes --frozen or --update, not both'
        : 'install needs --frozen (check) or --update (rewrite)',
    );
  }
  let root = resolve(deps.cwd, path ?? '.');
  if (basename(root) === '.factory') root = resolve(root, '..');
  const yamlBytes = await readSmallFile(join(root, FACTORY_YAML), FACTORY_YAML);
  if (yamlBytes === null) throw new CliError(`${join(root, FACTORY_YAML)} not found`);
  const s = await deps.loadSpecLock();
  try {
    const pack = declaredCorePack(yamlBytes);
    return o.frozen ? await frozen(deps, s, root, pack) : await update(deps, s, root, pack);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    for (const p of e.problems) deps.io.out(line(formatSpecProblem(p)));
    deps.io.err(`${root}: install ${o.frozen ? '--frozen' : '--update'} refused`);
    return EXIT.refused;
  }
}
