// A `failed-run` row's `prMerged`: whether the run's pull request was merged on the forge all the
// same (the owner decided such rows stay listed, marked, so they can be cleared quickly). One
// `closedPRs` read per run branch (a conditional list: a 304 costs no rate limit), cached per forge
// as the session branches are (`MergedHeads`: "merged" for good, "not merged" for a few minutes),
// and at most `FAILED_PR_LOOKUPS_MAX` reads per answer: rows past the cap are filled on later polls.
// A failed read is not kept and leaves the row as it was; it never marks the answer missing.
import type { Repo } from '@asf/api';
import type { Forge } from '@asf/seams';
import { MergedHeads } from './session-rows.js';

/** Most forge reads one `needsYou` answer makes for failed rows (`needsYou` is polled every 15 s). */
export const FAILED_PR_LOOKUPS_MAX = 10;

/** One cache per forge object, so each service (and each test world) keeps its own. */
const byForge = new WeakMap<object, MergedHeads>();
function cacheOf(forge: object): MergedHeads {
  let c = byForge.get(forge);
  if (!c) {
    c = new MergedHeads();
    byForge.set(forge, c);
  }
  return c;
}

export interface FailedPr {
  repo: Repo;
  branch: string;
  prNumber: number;
}

/**
 * For each pull request, in order: true when it was merged, false when it was not, and undefined
 * when it is not known (past the cap, or the read failed).
 */
export async function failedPrsMerged(
  forge: Pick<Forge, 'closedPRs'>,
  prs: readonly FailedPr[],
  now: number,
): Promise<(boolean | undefined)[]> {
  const cache = cacheOf(forge);
  let reads = 0;
  return Promise.all(
    prs.map(async ({ repo, branch, prNumber }) => {
      const repoKey = `${repo.owner}/${repo.name}`.toLowerCase();
      const k = `${repoKey}\n${branch}\n#${prNumber}`;
      const known = cache.get(k, now);
      if (known !== undefined) return known;
      if (reads >= FAILED_PR_LOOKUPS_MAX) return undefined;
      reads += 1;
      try {
        const yes = (await forge.closedPRs(repo, branch)).some((p) => p.number === prNumber && p.merged);
        cache.set(k, yes, now);
        return yes;
      } catch {
        return undefined;
      }
    }),
  );
}
