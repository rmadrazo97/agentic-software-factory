// Number 3's numerator (plan-v0.4 §3.2, §13 call 9): default-branch commits in the window whose
// message holds git's `This reverts commit <sha>`, read from `Forge.mirror` with plumbing only.
// Only that SHA is taken from the message; the message itself is never kept, logged or returned.
import type { Repo } from '@asf/api';
import { git, type Forge } from '@asf/seams';

/** One revert commit on a default branch: the SHA it reverts and the commit's committer time. */
export interface RevertCommit {
  reverted: string;
  at: Date;
}

const RECORD = '\x1e';
const FIELD = '\x1f';
const REVERTS = /This reverts commit ([0-9a-f]{64}|[0-9a-f]{40})\b/g;

/**
 * Parses `git log --format=%x1e%H%x1f%ct%x1f%B` output into revert commits with `from <= at < to`.
 * A commit that reverts several commits yields one entry per SHA.
 */
export function parseReverts(stdout: string, from: Date, to: Date): RevertCommit[] {
  const out: RevertCommit[] = [];
  for (const record of stdout.split(RECORD)) {
    const [, ct, body] = record.split(FIELD);
    if (ct === undefined || body === undefined) continue;
    const at = new Date(Number(ct.trim()) * 1000);
    if (Number.isNaN(at.getTime()) || at < from || at >= to) continue;
    for (const m of body.matchAll(REVERTS)) out.push({ reverted: m[1] as string, at });
  }
  return out;
}

/**
 * Revert commits reachable from each repo's default-branch head, committed in `[from, to)`. Each
 * repo is read once. Throws when a mirror cannot be read: the caller shows number 3 as not
 * measured rather than as zero reverts (missing data fails closed).
 */
export async function readReverts(
  forge: Pick<Forge, 'mirror' | 'defaultBranch'>,
  repos: readonly Repo[],
  from: Date,
  to: Date,
): Promise<RevertCommit[]> {
  const seen = new Set<string>();
  const out: RevertCommit[] = [];
  for (const repo of repos) {
    const k = `${repo.owner}/${repo.name}`.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const { gitDir } = await forge.mirror(repo);
    const { sha } = await forge.defaultBranch(repo);
    // `--since` only bounds the walk; the exact window is applied on the committer time.
    const res = await git(
      ['log', '--no-color', `--since=${new Date(from.getTime() - 86_400_000).toISOString()}`, `--format=${RECORD}%H${FIELD}%ct${FIELD}%B`, sha],
      { gitDir },
    );
    out.push(...parseReverts(res.stdout, from, to));
  }
  return out;
}
