// The `ask` mount (ASK-1; design service invariant 1): `AGENTS.md` and `context/**` at the
// protected-branch commit, from the control repo and from each app repo the asker can read on the
// forge, minus `dataBoundaries.deny`. Never code. Read from the service's own bare mirror with
// plumbing only (`ls-tree`, `cat-file`), so nothing in a repo can run.
//
// Forge down means refused (ASK-4): any failed access check or read throws `MountError`
// `forge-unavailable`; the handler never answers from part of what the asker may read.
import { findHiddenText, type Repo } from '@asf/api';
import { git, streamToBuffer, tarFromFiles } from '@asf/seams';
import { ASK_LIMITS, type ForgeReadAccess, MOUNT_LAYOUT } from './contract.js';
import { isMountable } from './paths.js';

/** The forge calls the mount needs: the seam's two reads plus the proposed access check. */
export interface MountForge extends ForgeReadAccess {
  defaultBranch(r: Repo): Promise<{ name: string; sha: string }>;
  mirror(r: Repo): Promise<{ gitDir: string }>;
}

export interface MountSource {
  /** `control` or `apps/<app>`: the folder in the sandbox and the claim's `scope`. */
  folder: string;
  repo: Repo;
  /** False for the control repo: shared context every member reads (design "Rule for owners"). */
  needsAccess: boolean;
}

export interface MountRepo {
  folder: string;
  repo: Repo;
  /** The protected-branch commit every file was read at. */
  commit: string;
  /** The service's mirror (for the "behind" count). Never enters the sandbox. */
  gitDir: string;
  /** Mounted path → text (strict UTF-8). Only paths `isMountable` admits. */
  files: Map<string, string>;
}

export interface Mount {
  repos: MountRepo[];
  /** Repos left out because the asker cannot read them (a count, never a name, ASK-5). */
  unreadable: number;
  /** Files left out by the size, encoding and hidden-text rules (ours), by reason. */
  excluded: { oversize: number; notUtf8: number; hiddenText: number; notBlob: number };
}

export class MountError extends Error {
  override readonly name = 'MountError';
  constructor(
    readonly rule: 'forge-unavailable' | 'mount-too-large',
    detail: string,
  ) {
    super(`ask mount: ${detail}`);
  }
}

function repoKey(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

/**
 * The repos to mount, control first. An app whose repo is the control repo is not mounted twice
 * (its files are the control folder's). App folders are `apps/<name>`; names are already
 * validated app names (`AppNameSchema`), and anything else is left out (fail closed).
 */
export function mountSources(i: { controlRepo: Repo; apps: Record<string, { repo: Repo }> }): MountSource[] {
  const out: MountSource[] = [{ folder: MOUNT_LAYOUT.control, repo: i.controlRepo, needsAccess: false }];
  const seen = new Set([repoKey(i.controlRepo)]);
  for (const name of Object.keys(i.apps).sort()) {
    const app = i.apps[name];
    if (!app || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(name)) continue;
    if (seen.has(repoKey(app.repo))) continue;
    seen.add(repoKey(app.repo));
    out.push({ folder: `${MOUNT_LAYOUT.appsDir}/${name}`, repo: app.repo, needsAccess: true });
  }
  return out;
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

interface TreeEntry {
  mode: string;
  type: string;
  sha: string;
  size: number;
  path: string;
}

/** `git ls-tree -r -l -z --full-tree <commit>`: every entry, sizes included, names as bytes. */
async function listTree(gitDir: string, commit: string): Promise<TreeEntry[]> {
  const r = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit], { gitDir });
  const out: TreeEntry[] = [];
  for (const rec of r.stdoutBuffer.toString('utf8').split('\0')) {
    if (rec.length === 0) continue;
    const tab = rec.indexOf('\t');
    const head = rec.slice(0, tab).trim().split(/\s+/);
    const [mode, type, sha, size] = head;
    if (!mode || !type || !sha) continue;
    out.push({
      mode,
      type,
      sha,
      size: size === '-' || size === undefined ? -1 : Number(size),
      path: rec.slice(tab + 1),
    });
  }
  return out;
}

async function readRepo(
  forge: MountForge,
  src: MountSource,
  deny: readonly string[],
  mount: Mount,
  scope: readonly string[],
): Promise<MountRepo> {
  const { sha } = await forge.defaultBranch(src.repo);
  const { gitDir } = await forge.mirror(src.repo);
  // The head the forge reported must be in the mirror; otherwise the mirror is stale (fail closed).
  const has = await git(['cat-file', '-e', `${sha}^{commit}`], { gitDir, check: false });
  if (has.code !== 0) throw new MountError('forge-unavailable', 'protected head not in the mirror');
  const files = new Map<string, string>();
  for (const e of await listTree(gitDir, sha)) {
    // A name that is not valid UTF-8 decodes with U+FFFD and cannot be named exactly: left out.
    if (e.path.includes('\uFFFD') || !isMountable(e.path, deny, scope)) continue;
    // Regular files only: no symlink (120000), no gitlink (160000).
    if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) {
      mount.excluded.notBlob += 1;
      continue;
    }
    if (e.size < 0 || e.size > ASK_LIMITS.fileMaxBytes) {
      mount.excluded.oversize += 1;
      continue;
    }
    const blob = await git(['cat-file', 'blob', e.sha], { gitDir });
    let text: string;
    try {
      text = STRICT_UTF8.decode(blob.stdoutBuffer);
    } catch {
      mount.excluded.notUtf8 += 1;
      continue;
    }
    // (ours) A file with invisible or bidi text is left out: what the agent reads is what a
    // person reviewing the file saw. The publish-time check refuses such lines in context paths.
    if (findHiddenText(text).length > 0) {
      mount.excluded.hiddenText += 1;
      continue;
    }
    files.set(e.path, text);
  }
  return { folder: src.folder, repo: src.repo, commit: sha, gitDir, files };
}

/**
 * Builds the mount for one asker. Access is checked for every app repo before anything of it is
 * read; a repo the asker cannot read contributes nothing, not even its name. Every forge or git
 * failure refuses the whole ask (`forge-unavailable`).
 */
export async function buildMount(i: {
  forge: MountForge;
  sources: readonly MountSource[];
  asker: { login: string; id: number };
  deny: readonly string[];
  /** v1.x MAP (fix round): a repo's context-review globs (app roots' `context/`); absent: none. */
  scopeOf?: (repo: Repo) => readonly string[];
}): Promise<Mount> {
  const mount: Mount = { repos: [], unreadable: 0, excluded: { oversize: 0, notUtf8: 0, hiddenText: 0, notBlob: 0 } };
  for (const src of i.sources) {
    let readable = true;
    if (src.needsAccess) {
      try {
        readable = (await i.forge.canRead(src.repo, i.asker)) === true;
      } catch {
        throw new MountError('forge-unavailable', 'read-access check failed');
      }
    }
    if (!readable) {
      mount.unreadable += 1;
      continue;
    }
    try {
      mount.repos.push(await readRepo(i.forge, src, i.deny, mount, i.scopeOf?.(src.repo) ?? []));
    } catch (e) {
      if (e instanceof MountError) throw e;
      throw new MountError('forge-unavailable', 'protected-branch read failed');
    }
  }
  let count = 0;
  let bytes = 0;
  for (const r of mount.repos) {
    for (const t of r.files.values()) {
      count += 1;
      bytes += Buffer.byteLength(t, 'utf8');
    }
  }
  if (count > ASK_LIMITS.mountMaxFiles || bytes > ASK_LIMITS.mountMaxBytes) {
    throw new MountError('mount-too-large', `${count} files, ${bytes} bytes`);
  }
  return mount;
}

/** Every mounted file as `<folder>/<path>` → text: what the sandbox receives, and nothing else. */
export function mountFiles(m: Mount): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of m.repos) for (const [p, t] of r.files) out[`${r.folder}/${p}`] = t;
  return out;
}

/** The mount as a tar for `Sandbox.putFiles`. */
export async function mountTar(m: Mount): Promise<Buffer> {
  return streamToBuffer(tarFromFiles(mountFiles(m)));
}
