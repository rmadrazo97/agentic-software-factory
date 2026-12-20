// When each listed context file last changed and when it was added: one `git log` per repo, along the
// protected branch's first parents (a merge counts as one change), over the context paths only.
import { git } from '@asf/seams';

/** Commits read at most *(ours)*: a file not named in them has no date (and the answer says so). */
export const DATES_MAX_COMMITS = 2_000;

export interface FileDates {
  /** Newest commit time that names the file, ISO. */
  modifiedAt: string;
  /** The commit that added it (the newest add), ISO; absent when not seen within the cap. */
  addedAt?: string;
}

export interface Dates {
  of: Map<string, FileDates>;
  /** The cap was reached: a file with no date may have one further back. */
  capped: boolean;
}

/**
 * The dates of the files under `paths` (folders or files, literal) at `commit`. Throws when git
 * fails. Renames read as a delete and an add (`--no-renames`), so `addedAt` is the current name's.
 */
export async function readDates(gitDir: string, commit: string, paths: readonly string[]): Promise<Dates> {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit)) throw new Error('dates: not a commit');
  const r = await git(
    [
      'log',
      '--first-parent',
      '-m',
      '--no-renames',
      '--name-status',
      '-z',
      '--format=%x01%H %cI',
      '-n',
      String(DATES_MAX_COMMITS),
      commit,
      '--',
      ...paths,
    ],
    // The paths are data: no pathspec magic, the literal names only.
    { gitDir, env: { GIT_LITERAL_PATHSPECS: '1' } },
  );
  const of = new Map<string, FileDates>();
  let commits = 0;
  for (const chunk of r.stdout.split('\x01')) {
    if (chunk === '') continue;
    const parts = chunk.split('\0');
    const at = /^[0-9a-f]+ (\S+)$/u.exec(parts[0] ?? '')?.[1];
    if (at === undefined || Number.isNaN(Date.parse(at))) continue;
    commits += 1;
    const iso = new Date(at).toISOString();
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const status = (parts[i] as string).trim();
      const path = parts[i + 1] as string;
      if (status === '' || path === '') continue;
      let d = of.get(path);
      if (d === undefined) {
        // Newest first: the first commit seen is the last change (a delete too: then it is gone).
        d = { modifiedAt: iso };
        of.set(path, d);
      }
      if (status === 'A' && d.addedAt === undefined) d.addedAt = iso;
    }
  }
  return { of, capped: commits >= DATES_MAX_COMMITS };
}
