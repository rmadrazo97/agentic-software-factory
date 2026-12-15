// `factory install --update | --frozen` for an OFS tree (plan-ofs §8.3, §8.4, WP5). Local, with the
// person's own git, as the legacy install: each pinned pack is fetched into a temporary bare
// repository (nothing is checked out or run), its tree is hashed with the legacy tree hash (which
// refuses symlinks and submodules) for `contentHash`, and its `ofs/` and `x-asf/` blobs are read.
// `@asf/factory` checks the pins and the packs and plans the change; this file reads and writes the
// files: the vendored files, the deletes, `blueprint:` in `factory.yaml` (the `yaml` Document API,
// so every comment elsewhere stays) and `factory.lock` last.
//
// A legacy tree (`apiVersion: asf.dev/v1alpha1`) goes to the legacy install, unchanged: §11.1 bumps
// the legacy pins with it before migration.
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { formatSpecProblem, mask, type SpecProblem } from '@asf/api';
import {
  blueprintIsInstalled,
  checkPins,
  type FactoryDiagnostic,
  type FactoryLockV2,
  type FetchedPack,
  frozenDifferences,
  type InstallPlan,
  LOCK_FILE,
  type PackPin,
  packsAllowOf,
  planInstall,
  readLock,
} from '@asf/factory';
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml';
import type { CliDeps, SpecLock } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import {
  type DeclaredPack,
  FACTORY_YAML,
  fetchPack,
  hashOf,
  INSTALL_RULES,
  type InstallOptions,
  installCommand,
  type PackAlias,
  problem,
  Refused,
  readSmallFile,
} from './install.js';

/** The OFS root inside the control repo. */
export const OFS_ROOT = '.factory';
/** What a fetched pack contributes to the install: its built OFS output (§8.2). */
const PACK_OUTPUT = /^(ofs|x-asf)\//;
/** Limits on the `.factory/` tree install reads (A0's are smaller; this only bounds the read). */
const MAX_TREE_FILES = 2000;
const MAX_TREE_BYTES = 32 * 1024 * 1024;

/** Whether `factory.yaml` is an OFS root (`schemaVersion`), not a legacy `kind: Factory`. */
export function isOfsFactoryYaml(text: string): boolean {
  const doc = parseDocument(text, { uniqueKeys: false, prettyErrors: false });
  return isMap(doc.contents) && doc.contents.has('schemaVersion');
}

/** A diagnostic of `@asf/factory`, as install prints it (`file:line rule message fix`). */
export function asProblem(d: FactoryDiagnostic): SpecProblem {
  const file = d.file.includes(':') ? d.file : `${OFS_ROOT}/${d.file}`;
  return { layer: d.layer, rule: d.code, file, line: null, message: mask(d.message), fix: mask(d.fix) };
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `x-asf.packs` (the pins, in file order) and `x-asf.policy.packs.allow` of `factory.yaml`. */
export function pinsOf(text: string): { pins: PackPin[]; allow: readonly string[]; blueprint: unknown } {
  const doc = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    throw new Refused([
      problem(
        INSTALL_RULES.packs,
        FACTORY_YAML,
        null,
        'factory.yaml is not one valid YAML mapping',
        'run `factory validate` and fix factory.yaml first',
      ),
    ]);
  }
  const js = doc.toJS() as Rec;
  const x = isRecord(js['x-asf']) ? js['x-asf'] : {};
  const packs = isRecord(x.packs) ? x.packs : {};
  const pins: PackPin[] = Object.entries(packs).map(([alias, v]) => {
    const p = isRecord(v) ? v : {};
    return {
      alias,
      git: typeof p.git === 'string' ? p.git : '',
      ref: typeof p.ref === 'string' ? p.ref : '',
      ...(typeof p.path === 'string' ? { path: p.path } : {}),
    };
  });
  const policy = isRecord(x.policy) ? x.policy : {};
  const own = isRecord(policy.packs) && Array.isArray(policy.packs.allow) ? policy.packs.allow : undefined;
  const allow = packsAllowOf(own?.filter((a): a is string => typeof a === 'string'));
  return { pins, allow, blueprint: js.blueprint };
}

/** git's object id of a blob (`git hash-object`), SHA-1 or SHA-256 by the id's length. */
function blobId(bytes: Uint8Array, like: string): string {
  const h = createHash(like.length === 64 ? 'sha256' : 'sha1');
  h.update(`blob ${bytes.length}\0`);
  h.update(bytes);
  return h.digest('hex');
}

/** Fetches one pin and reads its OFS output; the legacy tree hash refuses links and submodules. */
async function fetchOfsPack(deps: CliDeps, s: SpecLock, pin: PackPin): Promise<FetchedPack> {
  const declared: DeclaredPack = {
    alias: pin.alias as PackAlias,
    git: pin.git,
    ref: pin.ref,
    ...(pin.path === undefined ? {} : { path: pin.path }),
    line: null,
  };
  const files = new Map<string, Uint8Array>();
  const enc = new TextEncoder();
  const fetched = await fetchPack(deps, declared, async (cat, f) => {
    // Hash first: a link or submodule anywhere in the pack refuses it before any blob is read.
    hashOf(s, declared, f);
    for (const e of f.entries) {
      if (!PACK_OUTPUT.test(e.path)) continue;
      const text = await cat(e.blobSha);
      const bytes = text === null ? null : enc.encode(text);
      // Read as UTF-8 text: a blob that is not (its id would differ) is refused, never rewritten.
      if (bytes === null || blobId(bytes, e.blobSha) !== e.blobSha) {
        throw new Refused([
          problem(
            INSTALL_RULES.tree,
            FACTORY_YAML,
            null,
            `${pin.alias} ${pin.ref}: ${e.path} is not UTF-8 text`,
            'a pack ships text files only under ofs/ and x-asf/',
          ),
        ]);
      }
      files.set(e.path, bytes);
    }
  });
  return { pin, commit: fetched.commit, contentHash: hashOf(s, declared, fetched), files };
}

/** Every file under `.factory/`, by path relative to it. A symbolic link anywhere refuses install. */
export async function readOfsTree(root: string): Promise<Map<string, Uint8Array>> {
  const base = join(root, OFS_ROOT);
  const top = await lstat(base).catch(() => null);
  if (top && !top.isDirectory()) {
    throw new CliError(
      `${OFS_ROOT} is ${top.isSymbolicLink() ? 'a symbolic link' : 'not a folder'}; refusing`,
      EXIT.refused,
    );
  }
  const out = new Map<string, Uint8Array>();
  let total = 0;
  const walk = async (rel: string): Promise<void> => {
    const abs = rel === '' ? base : join(base, rel);
    let names: string[];
    try {
      names = (await readdir(abs)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const r = rel === '' ? name : `${rel}/${name}`;
      const st = await lstat(join(base, r));
      if (st.isSymbolicLink()) throw new CliError(`${OFS_ROOT}/${r} is a symbolic link; refusing`, EXIT.refused);
      if (st.isDirectory()) await walk(r);
      else if (st.isFile()) {
        total += st.size;
        if (out.size >= MAX_TREE_FILES || total > MAX_TREE_BYTES) {
          throw new CliError(`${OFS_ROOT} is larger than install reads`, EXIT.refused);
        }
        out.set(r, await readFile(join(base, r)));
      } else throw new CliError(`${OFS_ROOT}/${r} is not a file or a folder`, EXIT.refused);
    }
  };
  await walk('');
  return out;
}

/**
 * `factory.yaml` with `blueprint:` set to `blueprint` (§6.4), through the Document API so comments
 * and the rest of the file are kept. A new key goes before `x-asf`. Unchanged text when equal.
 */
export function withBlueprint(text: string, blueprint: Rec): string {
  const doc = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
  const map = doc.contents as YAMLMap;
  if (map.has('blueprint')) {
    if (blueprintIsInstalled((doc.toJS() as Rec).blueprint, blueprint)) return text;
    map.set('blueprint', doc.createNode(blueprint));
  } else {
    const at = map.items.findIndex((p) => isScalar(p.key) && p.key.value === 'x-asf');
    const pair = doc.createPair('blueprint', blueprint);
    if (at < 0) map.items.push(pair);
    else map.items.splice(at, 0, pair);
  }
  // Short scalar lists (`compose`, `[request]`) in flow style, as the packs write them.
  const flow = (n: unknown): void => {
    if (isSeq(n)) {
      if (n.items.every((i) => isScalar(i))) n.flow = true;
      else for (const i of n.items) flow(i);
    } else if (isMap(n)) for (const p of n.items) flow(p.value);
  };
  flow(map.get('blueprint', true));
  return doc.toString();
}

export interface OfsInstall {
  readonly plan: InstallPlan;
  /** `factory.yaml` as install writes it. */
  readonly factoryYaml: string;
}

/**
 * Plans the OFS install of `factoryYaml` over `existing` (the `.factory/` files now): the pins are
 * checked before any fetch, each pack is fetched and checked, and nothing is written. Throws
 * `Refused` with every problem found.
 */
export async function planOfsInstall(
  deps: CliDeps,
  s: SpecLock,
  factoryYaml: string,
  existing: ReadonlyMap<string, Uint8Array>,
  frozen = false,
): Promise<OfsInstall> {
  const { pins, allow } = pinsOf(factoryYaml);
  const pinProblems = checkPins(pins, allow);
  if (pinProblems.length > 0) throw new Refused(pinProblems.map(asProblem));
  let oldLock: FactoryLockV2 | null = null;
  const lockBytes = existing.get(LOCK_FILE);
  if (lockBytes) {
    const r = readLock(new TextDecoder().decode(lockBytes));
    if (!r.ok) throw new Refused(r.diagnostics.map(asProblem));
    oldLock = r.lock;
  }
  const fetched: FetchedPack[] = [];
  for (const pin of pins) fetched.push(await fetchOfsPack(deps, s, pin));
  const r = planInstall({ pins, allow, fetched, oldLock, existing, frozen });
  if (!r.ok) throw new Refused(r.diagnostics.map(asProblem));
  return { plan: r.plan, factoryYaml: withBlueprint(factoryYaml, r.plan.blueprint) };
}

/** Creates the folders of `rel` under `.factory/`, refusing a symbolic link on the way. */
async function ensureDir(base: string, rel: string): Promise<void> {
  let at = base;
  for (const seg of rel.split('/').slice(0, -1)) {
    at = join(at, seg);
    let st: Stats | null = null;
    try {
      st = await lstat(at);
    } catch {
      await mkdir(at);
      continue;
    }
    if (!st.isDirectory()) throw new CliError(`${at} is not a folder; refusing to write under it`, EXIT.refused);
  }
}

async function writeAtomic(path: string, bytes: Uint8Array | string): Promise<void> {
  const st = await lstat(path).catch(() => null);
  if (st && !st.isFile()) throw new CliError(`${path} is not a regular file; refusing to replace it`, EXIT.refused);
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  await writeFile(tmp, bytes, { mode: 0o644, flag: 'wx' });
  await rename(tmp, path);
}

/**
 * Before the first write: `.factory/` and every folder on the way to each target must be a real
 * folder (or absent), and each target a regular file (or absent). A link anywhere refuses it all.
 */
export async function preflight(root: string, targets: readonly string[]): Promise<void> {
  const base = join(root, OFS_ROOT);
  const seen = new Set<string>();
  const check = async (abs: string, kind: 'dir' | 'file'): Promise<boolean> => {
    if (seen.has(abs)) return true;
    seen.add(abs);
    const st = await lstat(abs).catch(() => null);
    if (!st) return false;
    if (st.isSymbolicLink() || (kind === 'dir' ? !st.isDirectory() : !st.isFile())) {
      throw new CliError(
        `${abs} is not a regular ${kind === 'dir' ? 'folder' : 'file'}; refusing to write`,
        EXIT.refused,
      );
    }
    return true;
  };
  if (!(await check(base, 'dir'))) return;
  for (const rel of targets) {
    let at = base;
    let present = true;
    for (const seg of rel.split('/').slice(0, -1)) {
      at = join(at, seg);
      if (!(await check(at, 'dir'))) {
        present = false;
        break;
      }
    }
    if (present) await check(join(base, rel), 'file');
  }
}

/** Removes `rel` and then its folders that became empty, up to `.factory/`. */
async function removeVendored(base: string, rel: string): Promise<void> {
  const path = join(base, rel);
  const st = await lstat(path).catch(() => null);
  if (!st) return;
  if (!st.isFile()) throw new CliError(`${path} is not a regular file; refusing to delete it`, EXIT.refused);
  await unlink(path);
  let dir = dirname(rel);
  while (dir !== '.' && dir !== '') {
    try {
      await rmdir(join(base, dir));
    } catch {
      return; // not empty
    }
    dir = dirname(dir);
  }
}

/** Writes `files` (text, by path relative to `.factory/`), creating their folders. */
export async function writeOfsFiles(root: string, files: ReadonlyMap<string, string>): Promise<void> {
  const base = join(root, OFS_ROOT);
  await mkdir(base, { recursive: true });
  for (const [rel, text] of files) {
    await ensureDir(base, rel);
    await writeAtomic(join(base, rel), text);
  }
}

export interface ApplyResult {
  written: number;
  deleted: number;
  lockChanged: boolean;
  factoryYamlChanged: boolean;
}

/**
 * Writes a plan: the vendored files, the deletes, `factory.yaml`, and the lock last (unless
 * `writeLock` is false: `factory init --no-lock`). `oldFactoryYaml` and `oldLock` are what is on disk.
 */
export async function applyOfsInstall(
  root: string,
  r: OfsInstall,
  on: { oldFactoryYaml: string | null; oldLock: string | null; writeLock: boolean },
): Promise<ApplyResult> {
  const base = join(root, OFS_ROOT);
  await preflight(root, [...r.plan.writes.keys(), ...r.plan.deletes, 'factory.yaml', LOCK_FILE]);
  await mkdir(base, { recursive: true });
  for (const [rel, bytes] of r.plan.writes) {
    await ensureDir(base, rel);
    await writeAtomic(join(base, rel), bytes);
  }
  for (const rel of r.plan.deletes) await removeVendored(base, rel);
  const factoryYamlChanged = on.oldFactoryYaml !== r.factoryYaml;
  if (factoryYamlChanged) await writeAtomic(join(base, 'factory.yaml'), r.factoryYaml);
  const lockChanged = on.writeLock && on.oldLock !== r.plan.lockText;
  if (lockChanged) await writeAtomic(join(base, LOCK_FILE), r.plan.lockText);
  return { written: r.plan.writes.size, deleted: r.plan.deletes.length, lockChanged, factoryYamlChanged };
}

/** `core v0.9.0 at <commit>; security v0.9.0 at <commit>`. */
export function lockSummary(lock: FactoryLockV2): string {
  return Object.entries(lock.packs as Rec)
    .map(([alias, e]) => {
      const p = e as { ref: string; commit: string };
      return `${alias} ${line(p.ref)} at ${p.commit}`;
    })
    .join('; ');
}

function printRefused(deps: CliDeps, root: string, what: string, problems: readonly SpecProblem[]): ExitCode {
  for (const p of problems) deps.io.out(line(formatSpecProblem(p)));
  deps.io.err(`${root}: ${what} refused`);
  return EXIT.refused;
}

async function ofsInstall(deps: CliDeps, root: string, factoryYaml: string, o: InstallOptions): Promise<ExitCode> {
  const s = await deps.loadSpecLock();
  const what = `install ${o.frozen ? '--frozen' : '--update'}`;
  try {
    const existing = await readOfsTree(root);
    const r = await planOfsInstall(deps, s, factoryYaml, existing, o.frozen === true);
    const lockBytes = existing.get(LOCK_FILE);
    const oldLock = lockBytes ? new TextDecoder().decode(lockBytes) : null;
    if (o.frozen) {
      const diffs = frozenDifferences({
        plan: r.plan,
        existing,
        lockText: oldLock,
        blueprint: pinsOf(factoryYaml).blueprint,
      });
      if (diffs.length > 0) return printRefused(deps, root, what, diffs.map(asProblem));
      deps.io.out(
        `${OFS_ROOT}/${LOCK_FILE}: matches (${lockSummary(r.plan.lock)}), ${r.plan.vendored.size} vendored files`,
      );
      return EXIT.ok;
    }
    const done = await applyOfsInstall(root, r, { oldFactoryYaml: factoryYaml, oldLock, writeLock: true });
    if (!done.lockChanged && !done.factoryYamlChanged && done.written === 0 && done.deleted === 0) {
      deps.io.out(`${OFS_ROOT}/${LOCK_FILE}: unchanged (${lockSummary(r.plan.lock)})`);
      return EXIT.ok;
    }
    deps.io.out(
      `${OFS_ROOT}: ${done.written} vendored file${done.written === 1 ? '' : 's'} written, ${done.deleted} deleted${
        done.factoryYamlChanged ? ', blueprint written' : ''
      }; ${OFS_ROOT}/${LOCK_FILE}: ${done.lockChanged ? 'written' : 'unchanged'} (${lockSummary(r.plan.lock)})`,
    );
    deps.io.out('Commit it on a branch and open a pull request: a lock change is merged by a person.');
    return EXIT.ok;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return printRefused(deps, root, what, e.problems);
  }
}

/** `factory install`: an OFS tree's install, or the legacy install for a legacy tree. */
export async function installAnyCommand(deps: CliDeps, path: string | undefined, o: InstallOptions): Promise<ExitCode> {
  if (o.frozen === o.update) return installCommand(deps, path, o); // the legacy usage error
  let root = resolve(deps.cwd, path ?? '.');
  if (basename(root) === OFS_ROOT) root = resolve(root, '..');
  const bytes = await readSmallFile(join(root, FACTORY_YAML), FACTORY_YAML);
  if (bytes === null || !isOfsFactoryYaml(bytes.toString('utf8'))) return installCommand(deps, path, o);
  return ofsInstall(deps, root, bytes.toString('utf8'), o);
}
