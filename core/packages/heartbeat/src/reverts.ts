// Reverts for number 3 (v0.4 3.2's rule, kept): a default-branch commit whose message holds git's
// `This reverts commit <sha>.` reverts that commit. Only the SHA is read from the message; nothing
// else of the text leaves this function.

/** A default-branch commit as the forge mirror lists it. */
export interface BranchCommit {
  message: string;
  at: Date;
}

const REVERT_RE = /This reverts commit ([0-9a-f]{40}|[0-9a-f]{64})\b/g;

/** Reverted SHA → when it was first reverted. */
export function revertedShas(commits: readonly BranchCommit[]): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const c of commits) {
    for (const m of c.message.matchAll(REVERT_RE)) {
      const sha = m[1] as string;
      const seen = out.get(sha);
      if (!seen || c.at.getTime() < seen.getTime()) out.set(sha, c.at);
    }
  }
  return out;
}
