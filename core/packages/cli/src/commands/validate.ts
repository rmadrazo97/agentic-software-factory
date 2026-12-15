// `factory validate [path]` (plan §10): the service's own spec code (`@asf/spec`) over a local
// tree. As WP-2's loader asks, the whole `.factory/` folder is passed (not only the three files
// the service reads), so local agents, skills and extra policies are refused rather than unseen.
// A folder with `pack.yaml` and no `.factory/` is validated as a pack.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, join, posix, resolve } from 'node:path';
import { FACTORY_FILES, formatSpecProblem, type Repo } from '@asf/api';
import { loadFactory } from '@asf/factory';
import { repoFromRemote } from '../app.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import { isOfsFactoryYaml, readOfsTree } from './install-ofs.js';

/** The largest file `validate` reads (spec refuses anything over its own, smaller, limit). */
export const MAX_TREE_FILE_BYTES = 1024 * 1024;
/** The most files `validate` reads from one tree. */
export const MAX_TREE_FILES = 1000;
const MAX_DEPTH = 8;
/** Placeholder commit for a folder that is not a git repo (validation only; nothing is applied). */
const NO_COMMIT = '0'.repeat(40);
const PACK_DIRS = ['agents', 'policies', 'skills'] as const;

async function kind(p: string): Promise<'dir' | 'file' | 'link' | 'other' | null> {
  try {
    const st = await lstat(p);
    if (st.isSymbolicLink()) return 'link';
    if (st.isDirectory()) return 'dir';
    return st.isFile() ? 'file' : 'other';
  } catch {
    return null;
  }
}

/** Reads every regular file under `root/rel` into `files` under its `/`-separated relative key. */
async function walk(root: string, rel: string, files: Map<string, Buffer | null>, depth: number): Promise<void> {
  if (depth > MAX_DEPTH) throw new CliError(`${join(root, rel)}: folders nest too deep`);
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const key = rel ? posix.join(rel, e.name) : e.name;
    const full = join(root, key);
    if (e.isSymbolicLink()) {
      // The service reads a git tree, where a link is never followed; locally it is refused.
      throw new CliError(`${full} is a symbolic link; .factory/ must hold plain files`, EXIT.refused);
    }
    if (e.isDirectory()) {
      await walk(root, key, files, depth + 1);
      continue;
    }
    if (!e.isFile()) continue;
    if (files.size >= MAX_TREE_FILES) throw new CliError(`more than ${MAX_TREE_FILES} files under ${root}`);
    const st = await lstat(full);
    if (st.size > MAX_TREE_FILE_BYTES) throw new CliError(`${full} is larger than ${MAX_TREE_FILE_BYTES} bytes`);
    files.set(key, await readFile(full));
  }
}

export async function readFactoryTree(
  root: string,
): Promise<{ mode: 'factory' | 'pack'; files: Map<string, Buffer | null> }> {
  const files = new Map<string, Buffer | null>();
  const factoryDir = await kind(join(root, '.factory'));
  if (factoryDir === 'link') throw new CliError(`${join(root, '.factory')} is a symbolic link`, EXIT.refused);
  if (factoryDir !== 'dir' && (await kind(join(root, 'pack.yaml'))) === 'file') {
    files.set('pack.yaml', await readFile(join(root, 'pack.yaml')));
    for (const d of PACK_DIRS) if ((await kind(join(root, d))) === 'dir') await walk(root, d, files, 1);
    return { mode: 'pack', files };
  }
  for (const f of FACTORY_FILES) files.set(f, null);
  if (factoryDir === 'dir') await walk(root, '.factory', files, 1);
  return { mode: 'factory', files };
}

/** Whether `root/.factory/factory.yaml` is a plain file holding an OFS tree's root (`schemaVersion`). */
export async function isOfsRoot(root: string): Promise<boolean> {
  const p = join(root, '.factory', 'factory.yaml');
  if ((await kind(join(root, '.factory'))) !== 'dir' || (await kind(p)) !== 'file') return false;
  const st = await lstat(p);
  if (st.size > MAX_TREE_FILE_BYTES) return false;
  return isOfsFactoryYaml(await readFile(p, 'utf8'));
}

/** `validate [path]`: a repo root holding `.factory/`, the `.factory` folder itself, or a pack folder. Exit 0 valid, 1 refused, 2 error. */
export async function validateCommand(deps: CliDeps, path: string | undefined): Promise<ExitCode> {
  let root = resolve(deps.cwd, path ?? '.');
  if (basename(root) === '.factory' && (await kind(join(root, '.factory'))) !== 'dir') root = resolve(root, '..');
  if ((await kind(root)) !== 'dir') throw new CliError(`${root} is not a folder`);

  const commit = (await deps.readHead(root)) ?? NO_COMMIT;
  const origin = await deps.readOrigin(root);
  const controlRepo: Repo = (origin ? repoFromRemote(origin) : null) ?? { owner: 'local', name: 'local' };
  // plan-ofs WP8b: an OFS tree is checked as profile 1 by the service's own reader (O1-O5, A1-A4;
  // no host half: the CLI has none), as apply checks it. Its vendored files nest deeper than a
  // legacy tree, so it is read as install reads it.
  if (await isOfsRoot(root)) {
    const r = loadFactory({ files: await readOfsTree(root), commit, controlRepo });
    if (!r.ok) {
      for (const p of r.problems) deps.io.out(line(formatSpecProblem(p)));
      const n = r.problems.length;
      deps.io.err(`${root}: refused, ${n} problem${n === 1 ? '' : 's'}`);
      return EXIT.refused;
    }
    for (const n of r.loaded.notices) deps.io.out(line(formatSpecProblem(n)));
    const apps = Object.keys(r.loaded.config.apps);
    deps.io.out(
      `${root}: valid (OFS profile 1; ${apps.length} app${apps.length === 1 ? '' : 's'}: ${apps.map(line).join(', ') || 'none'}; harness ${line(r.loaded.config.runner.harness.version)}${r.loaded.lock ? '' : '; no factory.lock'})`,
    );
    return EXIT.ok;
  }
  const { mode, files } = await readFactoryTree(root);

  const validate = await deps.loadValidator();
  const report = validate(files, { commit, controlRepo });
  for (const p of report.problems) deps.io.out(line(formatSpecProblem(p)));
  for (const n of report.notices) deps.io.out(line(`${n.file}:${n.line ?? 0} ${n.rule} ${n.message}`));
  if (report.problems.length > 0) {
    const n = report.problems.length;
    deps.io.err(`${root}: refused, ${n} problem${n === 1 ? '' : 's'}`);
    return EXIT.refused;
  }
  if (mode === 'pack' || !report.config) {
    deps.io.out(`${root}: valid (${mode})`);
    return EXIT.ok;
  }
  const apps = Object.keys(report.config.apps);
  deps.io.out(
    `${root}: valid (${apps.length} app${apps.length === 1 ? '' : 's'}: ${apps.map(line).join(', ') || 'none'}; harness ${line(report.config.runner.harness.version)})`,
  );
  return EXIT.ok;
}
