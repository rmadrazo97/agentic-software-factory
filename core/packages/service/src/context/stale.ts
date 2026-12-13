// v1.x CUR, the git half (plan-v1.x §4 "CUR"; context "How context learns"; wave 2 wiring). Reads one
// repo's certified context at the protected-branch commit from the service's mirror: the tracked
// paths (`git ls-tree`), each context file's text and when it last changed, and the staleness count
// (commits behind: how many commits the branch moved since the file last changed; the same number
// `packs/core/scripts/staleness.sh` prints for a person). Plumbing only, read only: nothing here
// writes to the mirror, and no file text leaves this module but as the curator's own snapshot.
import { git } from '@asf/seams';

/** Paths a curator reads at most (a huge monorepo is read in part, never all: the scan is bounded). */
export const CURATOR_MAX_TRACKED = 20_000;
/** Context files read at most per run. */
export const CURATOR_MAX_FILES = 200;
/** Largest context file read (bytes); a bigger one is skipped. */
export const CURATOR_MAX_FILE_BYTES = 64 * 1024;

/**
 * `AGENTS.md` anywhere, or a Markdown file under a `context/` folder (the curator's guard narrows
 * further). Never what the service keeps in `context/recent/` for a while: the curator does not read it.
 */
export function looksLikeContext(path: string): boolean {
  if (/(^|\/)context\/recent\//i.test(path)) return false;
  if (path === 'AGENTS.md' || path.endsWith('/AGENTS.md')) return true;
  return /(^|\/)context\/.+\.md$/.test(path);
}

export interface RepoRead {
  trackedPaths: string[];
  files: { path: string; content: string; mergedAt?: string }[];
  /** Per context file: commits on the branch since the file last changed. */
  commitsBehind: Record<string, number>;
}

async function out(gitDir: string, args: string[]): Promise<string | null> {
  const r = await git(args, { gitDir, check: false });
  return r.code === 0 ? r.stdout : null;
}

/** Commits since `path` last changed at `commit` (0 when it changed in `commit`, null when unknown). */
export async function commitsBehindOf(gitDir: string, commit: string, path: string): Promise<number | null> {
  // Security review w23 (info): a tracked name is a literal path, never pathspec magic
  // (`:(glob)**` would widen the match and skew the count).
  const last = (await out(gitDir, ['--literal-pathspecs', 'log', '-1', '--format=%H', commit, '--', path]))?.trim();
  if (!last || !/^[0-9a-f]{40,64}$/.test(last)) return null;
  const n = (await out(gitDir, ['rev-list', '--count', `${last}..${commit}`]))?.trim();
  return n !== undefined && /^\d+$/.test(n) ? Number(n) : null;
}

/** One repo's context at `commit`, from the service's mirror. */
export async function readRepoContext(gitDir: string, commit: string): Promise<RepoRead> {
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error('curator: not a commit');
  const listed = await out(gitDir, ['ls-tree', '-r', '-z', '--name-only', commit]);
  if (listed === null) throw new Error('curator: the commit is not in the mirror');
  const trackedPaths = listed
    .split('\0')
    .filter((p) => p !== '')
    .slice(0, CURATOR_MAX_TRACKED);
  const files: RepoRead['files'] = [];
  const commitsBehind: Record<string, number> = {};
  for (const path of trackedPaths.filter(looksLikeContext).slice(0, CURATOR_MAX_FILES)) {
    const size = (await out(gitDir, ['cat-file', '-s', `${commit}:${path}`]))?.trim();
    if (!size || !/^\d+$/.test(size) || Number(size) > CURATOR_MAX_FILE_BYTES) continue;
    const content = await out(gitDir, ['cat-file', 'blob', `${commit}:${path}`]);
    if (content === null) continue;
    const at = (await out(gitDir, ['--literal-pathspecs', 'log', '-1', '--format=%cI', commit, '--', path]))?.trim();
    files.push({
      path,
      content,
      ...(at && !Number.isNaN(Date.parse(at)) ? { mergedAt: new Date(at).toISOString() } : {}),
    });
    const behind = await commitsBehindOf(gitDir, commit, path);
    if (behind !== null && behind > 0) commitsBehind[path] = behind;
  }
  return { trackedPaths, files, commitsBehind };
}
