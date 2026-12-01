// The app's merged changes as the forge mirror holds them (plan-v0.8 3.4: number 3 and the
// accepted-change denominators read every merged change, factory or not, so the same rule runs
// before and after install). Plumbing only: `git log --first-parent` on the default branch head.
// From each message only a pull request number and a reverted SHA are read (the v0.4 rule for
// reverts); the message itself is never kept, logged or returned.
import type { Repo } from '@asf/api';
import { type BranchCommit, revertedShas } from '@asf/heartbeat';
import { type Forge, git } from '@asf/seams';

/** One first-parent commit on the default branch: a merged change. */
export interface BranchChange {
  sha: string;
  at: Date;
  /** The pull request number its subject names (`… (#12)` or `Merge pull request #12`), else null. */
  prNumber: number | null;
  /** When a revert of it reached the default branch, at or before the read; null when none did. */
  revertedAt: Date | null;
}

const SUBJECT_PR = /\(#([1-9][0-9]{0,9})\)\s*$/;
const MERGE_PR = /^Merge pull request #([1-9][0-9]{0,9})\b/;

/**
 * Parses `git log -z --format=%H%n%ct%n%B` (NUL between records: a message cannot hold one, so it
 * cannot forge a record). Records that do not read are skipped.
 */
export function parseBranchLog(stdout: string): { sha: string; at: Date; message: string }[] {
  const out: { sha: string; at: Date; message: string }[] = [];
  for (const record of stdout.split('\0')) {
    const [sha = '', ct = '', ...body] = record.replace(/^\n+/, '').split('\n');
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) || !/^[0-9]{1,12}$/.test(ct)) continue;
    out.push({ sha, at: new Date(Number(ct) * 1000), message: body.join('\n') });
  }
  return out;
}

/** The pull request number a squash or merge commit's subject names; null when none. */
export function prNumberOf(message: string): number | null {
  const subject = message.split('\n', 1)[0] ?? '';
  const m = SUBJECT_PR.exec(subject) ?? MERGE_PR.exec(subject);
  return m ? Number(m[1]) : null;
}

/** Changes merged in `[from, asOf)`, each with its revert as seen by `asOf`. Throws when the mirror cannot be read. */
export async function readBranchChanges(
  forge: Pick<Forge, 'mirror' | 'defaultBranch'>,
  repo: Repo,
  from: Date,
  asOf: Date,
): Promise<BranchChange[]> {
  const { gitDir } = await forge.mirror(repo);
  const { sha: head } = await forge.defaultBranch(repo);
  const res = await git(
    [
      'log',
      '-z',
      '--first-parent',
      '--no-color',
      `--since=${new Date(from.getTime() - 86_400_000).toISOString()}`,
      '--format=%H%n%ct%n%B',
      head,
    ],
    { gitDir },
  );
  const commits = parseBranchLog(res.stdout).filter((c) => c.at.getTime() <= asOf.getTime());
  const reverted = revertedShas(commits.map((c): BranchCommit => ({ message: c.message, at: c.at })));
  return commits
    .filter((c) => c.at.getTime() >= from.getTime() && c.at.getTime() < asOf.getTime())
    .map((c) => ({ sha: c.sha, at: c.at, prNumber: prNumberOf(c.message), revertedAt: reverted.get(c.sha) ?? null }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}
