// Number 3's numerator (plan-v0.4 §3.2, §13 call 9): default-branch commits in the window whose
// message holds git's `This reverts commit <sha>`, read from `Forge.mirror` with plumbing only.
// Only that SHA is taken from the message; the message itself is never kept, logged or returned.
import type { Repo } from '@asf/api';
import { type Forge, git } from '@asf/seams';

/** One revert commit on a default branch: the SHA it reverts and the commit's committer time. */
export interface RevertCommit {
  reverted: string;
  at: Date;
}

const REVERTS = /This reverts commit ([0-9a-f]{64}|[0-9a-f]{40})\b/g;

/**
 * Parses `git log -z --format=%ct%n%B` output (one NUL-separated record per commit: the committer
 * time, a newline, the message) into revert commits with `from <= at < to`. A message cannot hold
 * a NUL, so it cannot forge a record. A commit that reverts several commits yields one per SHA.
 */
export function parseReverts(stdout: string, from: Date, to: Date): RevertCommit[] {
  const out: RevertCommit[] = [];
  for (const record of stdout.split('\0')) {
    const nl = record.indexOf('\n');
    if (nl < 0) continue;
    const ct = record.slice(0, nl).trim();
    const body = record.slice(nl + 1);
    if (!/^[0-9]+$/.test(ct)) continue;
    const at = new Date(Number(ct) * 1000);
    if (Number.isNaN(at.getTime()) || at < from || at >= to) continue;
    for (const m of body.matchAll(REVERTS)) out.push({ reverted: m[1] as string, at });
  }
  return out;
}

/**
 * Revert commits reachable from each repo's default-branch head, committed in `[from, to)`. Each
 * repo is read once, all at the same time. Throws when a mirror cannot be read: the caller shows
 * number 3 as not measured rather than as zero reverts (missing data fails closed).
 */
export async function readReverts(
  forge: Pick<Forge, 'mirror' | 'defaultBranch'>,
  repos: readonly Repo[],
  from: Date,
  to: Date,
): Promise<RevertCommit[]> {
  const distinct = new Map(repos.map((r) => [`${r.owner}/${r.name}`.toLowerCase(), r]));
  const read = async (repo: Repo): Promise<RevertCommit[]> => {
    const { gitDir } = await forge.mirror(repo);
    const { sha } = await forge.defaultBranch(repo);
    // `--since` only bounds the walk; the exact window is applied on the committer time.
    const res = await git(
      [
        'log',
        '-z',
        '--no-color',
        `--since=${new Date(from.getTime() - 86_400_000).toISOString()}`,
        '--format=%ct%n%B',
        sha,
      ],
      { gitDir },
    );
    return parseReverts(res.stdout, from, to);
  };
  return (await Promise.all([...distinct.values()].map(read))).flat();
}
