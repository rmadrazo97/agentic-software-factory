// `factory install --frozen | --update [path]` (v0.3 §3.5; spec "Packs", "CLI"). Local, with the
// person's own git: nothing is applied, and nothing from the pack is checked out or run (the pack
// is fetched into a temporary bare repository, read with `ls-tree`, and the folder is removed).
// `--frozen` fails on each of the spec's three faults: the lock is missing, it disagrees with
// `factory.yaml`, or the fetched content does not match it. `--update` rewrites the lock from
// `factory.yaml` for a pull request (a lock change is always a person's merge).
// P-L (visual pack): every pack `factory.yaml` declares is locked, `core` and each add-on alias the
// service loads (`ADD_ON_PACKS`), each from its own git, ref and optional folder. So an add-on pack
// can be pinned from the factory checkout's own `packs/<alias>` folder, as setup pins the core pack,
// with no pack repo of the owner's. An alias the service does not load is refused before any fetch.
import type { Stats } from 'node:fs';
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  ADD_ON_PACKS,
  type AddOnPack,
  FACTORY_LOCK_FILE,
  type FactoryLock,
  formatSpecProblem,
  isAddOnPack,
  isPackPath,
  type LockedPack,
  mask,
  type PackTreeEntry,
  type SpecProblem,
} from '@asf/api';
import { isMap, isScalar, LineCounter, parseDocument, type YAMLMap } from 'yaml';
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

export type PackAlias = 'core' | AddOnPack;

/** One `packs.<alias>` as `factory.yaml` declares it. */
export interface DeclaredPack {
  alias: PackAlias;
  git: string;
  ref: string;
  /** AU-11: the pack's folder inside the repo (e.g. `packs/core` of the factory repo); absent: the root. */
  path?: string;
  line: number | null;
}

export class Refused extends Error {
  constructor(readonly problems: SpecProblem[]) {
    super(problems.map(formatSpecProblem).join('; '));
  }
}

export function problem(rule: string, file: string, ln: number | null, message: string, fix: string): SpecProblem {
  return { layer: 'resolve', rule, file, line: ln, message: mask(message), fix: mask(fix) };
}

export async function readSmallFile(path: string, rel: string): Promise<Buffer | null> {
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

/**
 * `spec.packs` of `factory.yaml`: `core` (required) and any add-on pack the service loads
 * (`ADD_ON_PACKS`), each with a valid git URL, a tag or full commit, and an optional folder. Core
 * first, then the add-ons in `ADD_ON_PACKS` order.
 */
export function declaredPacks(bytes: Buffer): DeclaredPack[] {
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
  if (!isMap(packs) || !packs.items.some((p) => isScalar(p.key) && p.key.value === 'core')) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(isMap(packs) ? packs : specNode),
        'factory.yaml declares no packs.core',
        'add spec.packs.core with git and ref (a tag vX.Y.Z)',
      ),
    ]);
  }
  const aliases = packs.items.map((p) => (isScalar(p.key) ? String(p.key.value) : '?'));
  const others = aliases.filter((a) => a !== 'core' && !isAddOnPack(a));
  if (others.length > 0) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(packs),
        `the service loads the core pack and the add-on packs ${ADD_ON_PACKS.join(', ')}; found ${others.slice(0, 5).join(', ')}`,
        'remove the other packs',
      ),
    ]);
  }
  const order: PackAlias[] = ['core', ...ADD_ON_PACKS];
  return order.filter((a) => aliases.includes(a)).map((alias) => declaredPack(packs, alias, lineOf));
}

/** One declared pack, checked (git, ref, folder) before anything is fetched. */
function declaredPack(packs: YAMLMap, alias: PackAlias, lineOf: (node: unknown) => number | null): DeclaredPack {
  const pair = packs.items.find((p) => isScalar(p.key) && p.key.value === alias);
  const node = packs.get(alias, true);
  const at = lineOf(pair?.key) ?? lineOf(packs);
  const git = isMap(node) ? node.get('git') : undefined;
  const ref = isMap(node) ? node.get('ref') : undefined;
  if (!isMap(node) || typeof git !== 'string' || typeof ref !== 'string' || !PACK_GIT.test(git)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        at,
        `packs.${alias} needs git (an https URL) and ref`,
        `set packs.${alias}.git and packs.${alias}.ref`,
      ),
    ]);
  }
  if (!PACK_TAG.test(ref) && !FULL_SHA.test(ref)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(node.get('ref', true)) ?? at,
        `packs.${alias}.ref is not a tag vX.Y.Z or a full commit SHA`,
        'pin a tag; branches are not allowed',
      ),
    ]);
  }
  // AU-11: an optional folder of the repo (the factory repo's own packs/<alias>): relative segments,
  // none starting with a dot, so `..`, `.` and hidden folders are refused before any fetch.
  const path = node.get('path');
  if (path !== undefined && (typeof path !== 'string' || !isPackPath(path))) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        lineOf(node.get('path', true)) ?? at,
        `packs.${alias}.path is not a folder of the repo (relative segments, no "." or ".." and no leading dot)`,
        `set packs.${alias}.path to a folder such as packs/${alias}, or remove it for the repo root`,
      ),
    ]);
  }
  return { alias, git, ref, ...(typeof path === 'string' ? { path } : {}), line: at };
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
export interface Fetched {
  commit: string;
  entries: PackTreeEntry[];
}

/**
 * plan-ofs WP5: reads blobs of the fetched pack before its temporary repository is removed
 * (`git cat-file blob <sha>` inside it). Used by the OFS install to read `ofs/` and `x-asf/`.
 */
export type ReadFetched = (catBlob: (blobSha: string) => Promise<string | null>, f: Fetched) => Promise<void>;

/**
 * Fetches `ref` of `gitUrl` into a temporary bare repository (no checkout, so no hook, filter or
 * pack file runs) and reads the commit and tree. Refuses with `install.fetch` when it cannot.
 */
export async function fetchPack(deps: CliDeps, pack: DeclaredPack, read?: ReadFetched): Promise<Fetched> {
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
            `point packs.${pack.alias}.path at the folder holding pack.yaml`,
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
    const fetched = { commit, entries: parseTree(tree) };
    if (read) await read((sha) => gitOk(deps.git, dir, ['--git-dir', dir, 'cat-file', 'blob', sha]), fetched);
    return fetched;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The spec's tree hash; a tree it refuses (e.g. a symbolic link in the pack) refuses install. */
export function hashOf(s: SpecLock, pack: DeclaredPack, fetched: Fetched): string {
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

function lockedOf(pack: DeclaredPack, fetched: Fetched, s: SpecLock): LockedPack<PackAlias> {
  return {
    alias: pack.alias,
    git: pack.git,
    ref: pack.ref,
    commit: fetched.commit,
    contentHash: hashOf(s, pack, fetched),
    ...(pack.path === undefined ? {} : { path: pack.path }), // AU-11
  };
}

/** The lock of the fetched packs (core first; `declaredPacks` refuses a tree without it). */
function lockOf(entries: readonly LockedPack<PackAlias>[]): FactoryLock {
  const core = entries.find((e): e is LockedPack => e.alias === 'core');
  if (!core) throw new CliError('factory.yaml declares no packs.core');
  const addOns: { [K in AddOnPack]?: LockedPack<K> } = {};
  for (const e of entries) {
    if (e.alias !== 'core') (addOns as Record<string, LockedPack<AddOnPack>>)[e.alias] = e as LockedPack<AddOnPack>;
  }
  return { lockVersion: 1, packs: { core, ...addOns } };
}

/** The lock's entries in file order: core, then the add-on packs in `ADD_ON_PACKS` order. */
function lockEntries(l: FactoryLock): LockedPack<PackAlias>[] {
  const out: LockedPack<PackAlias>[] = [l.packs.core];
  for (const alias of ADD_ON_PACKS) {
    const e = l.packs[alias];
    if (e) out.push(e);
  }
  return out;
}

/** The lock file's text (the spec's layout; `alias` is the map key, not a field). */
export function serializeLock(l: FactoryLock): string {
  const lines = ['lockVersion: 1', 'packs:'];
  for (const c of lockEntries(l)) {
    lines.push(
      `  ${c.alias}:`,
      // Quoted: a commit of only digits would otherwise read back as a number.
      `    git: ${JSON.stringify(c.git)}`,
      `    ref: ${JSON.stringify(c.ref)}`,
      `    commit: ${JSON.stringify(c.commit)}`,
      `    contentHash: ${JSON.stringify(c.contentHash)}`,
      // AU-11: only a pack pinned from a folder carries `path`; a root pin's lock is as before.
      ...(c.path === undefined ? [] : [`    path: ${JSON.stringify(c.path)}`]),
    );
  }
  lines.push('');
  return lines.join('\n');
}

/** `core v0.3.0 at <commit>` and the same for each add-on pack, for the one-line summary. */
function summary(entries: readonly LockedPack<PackAlias>[], withHash: boolean): string {
  return entries
    .map((c) => `${c.alias} ${line(c.ref)} at ${c.commit}${withHash ? `, ${c.contentHash}` : ''}`)
    .join('; ');
}

/** P-H1: the core pack's review agent kit (`core:review`), whose absence the review agent cannot run without. */
export const REVIEW_SKILL_FILE = 'skills/review/SKILL.md';

/**
 * P-H1: a note when the locked core pack predates the review agent (AU-4): every agent review would
 * be refused, so autopilot's agent-reviewed auto-merge would merge nothing. A note, never a refusal.
 */
function reviewKitNote(deps: CliDeps, pack: DeclaredPack, fetched: Fetched): void {
  if (pack.alias !== 'core' || fetched.entries.some((e) => e.path === REVIEW_SKILL_FILE)) return;
  deps.io.out(
    `note: core ${line(pack.ref)} has no review agent kit (${REVIEW_SKILL_FILE}): with reviewAgent or autopilot on, no agent review runs and nothing auto-merges; pin a newer packs.core.ref (guide 08 §2)`,
  );
}

async function frozen(deps: CliDeps, s: SpecLock, root: string, packs: readonly DeclaredPack[]): Promise<ExitCode> {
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
  const lockedAll = lockEntries(read.lock);
  const stale: string[] = [];
  for (const pack of packs) {
    // The core pack's lines read as before; an add-on pack's name it.
    const who = pack.alias === 'core' ? '' : `${pack.alias} `;
    const locked = lockedAll.find((l) => l.alias === pack.alias);
    if (!locked) {
      stale.push(`${pack.alias} is not locked (factory.yaml declares it)`);
      continue;
    }
    if (locked.git !== pack.git) stale.push(`${who}git ${locked.git} (factory.yaml: ${pack.git})`);
    if (locked.ref !== pack.ref) stale.push(`${who}ref ${locked.ref} (factory.yaml: ${pack.ref})`);
    // AU-11
    if ((locked.path ?? null) !== (pack.path ?? null)) {
      stale.push(`${who}path ${locked.path ?? '(root)'} (factory.yaml: ${pack.path ?? '(root)'})`);
    }
  }
  for (const l of lockedAll) {
    if (!packs.some((p) => p.alias === l.alias))
      stale.push(`${l.alias} is locked but factory.yaml does not declare it`);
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
  const matched: LockedPack<PackAlias>[] = [];
  for (const pack of packs) {
    const locked = lockedAll.find((l) => l.alias === pack.alias) as LockedPack<PackAlias>;
    const fetched = await fetchPack(deps, pack);
    if (fetched.commit !== locked.commit) {
      throw new Refused([
        problem(
          INSTALL_RULES.tampered,
          FACTORY_LOCK_FILE,
          null,
          `${pack.alias === 'core' ? '' : `${pack.alias} `}${pack.ref} now names commit ${fetched.commit}; the lock says ${locked.commit}`,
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
    reviewKitNote(deps, pack, fetched);
    matched.push(locked);
  }
  deps.io.out(`${FACTORY_LOCK_FILE}: matches (${summary(matched, true)})`);
  return EXIT.ok;
}

async function update(deps: CliDeps, s: SpecLock, root: string, packs: readonly DeclaredPack[]): Promise<ExitCode> {
  const path = join(root, FACTORY_LOCK_FILE);
  const before = await readSmallFile(path, FACTORY_LOCK_FILE);
  const entries: LockedPack<PackAlias>[] = [];
  for (const pack of packs) {
    const fetched = await fetchPack(deps, pack);
    entries.push(lockedOf(pack, fetched, s));
    reviewKitNote(deps, pack, fetched);
  }
  const text = serializeLock(lockOf(entries));
  // What is written must read back as a valid lock with the spec's own reader.
  const check = s.readLock(Buffer.from(text, 'utf8'));
  if (!check.ok) throw new Refused(check.problems);
  if (before?.toString('utf8') === text) {
    deps.io.out(`${FACTORY_LOCK_FILE}: unchanged (${summary(entries, false)})`);
    return EXIT.ok;
  }
  const tmp = join(root, '.factory', `.factory.lock.${process.pid}.tmp`);
  await writeFile(tmp, text, { mode: 0o644, flag: 'wx' });
  await rename(tmp, path);
  deps.io.out(`${FACTORY_LOCK_FILE}: written (${summary(lockEntries(check.lock), true)})`);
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
    const packs = declaredPacks(yamlBytes);
    return o.frozen ? await frozen(deps, s, root, packs) : await update(deps, s, root, packs);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    for (const p of e.problems) deps.io.out(line(formatSpecProblem(p)));
    deps.io.err(`${root}: install ${o.frozen ? '--frozen' : '--update'} refused`);
    return EXIT.refused;
  }
}
