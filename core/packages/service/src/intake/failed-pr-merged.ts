// A `failed-run` row's `prMerged`: whether the run's pull request was merged on the forge all the
// same (the owner decided such rows stay listed, marked, so they can be cleared quickly). One
// `closedPRs` read per run branch (a conditional list: a 304 costs no rate limit), cached per forge
// as the session branches are (`MergedHeads`: "merged" for good, "not merged" for a few minutes),
// and at most `FAILED_PR_LOOKUPS_MAX` reads per answer: rows past the cap are filled on later polls.
// A failed read leaves the row as it was and never marks the answer missing. It is logged, and the
// branch is not read again for `FAILED_PR_RETRY_MS`, so rows the forge cannot read (an installation
// removed) do not take the cap on every poll and starve the rows after them.
import type { Repo } from '@asf/api';
import type { Forge } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { MERGED_HEADS_MAX, MergedHeads } from './session-rows.js';

/** Most forge reads one `needsYou` answer makes for failed rows (`needsYou` is polled every 15 s). */
export const FAILED_PR_LOOKUPS_MAX = 10;
/** How long a branch whose read failed is skipped (it takes no slot of the cap meanwhile). */
export const FAILED_PR_RETRY_MS = 60_000;

/** One cache per forge object, so each service (and each test world) keeps its own. */
const byForge = new WeakMap<object, { heads: MergedHeads; failedAt: Map<string, number> }>();
function cacheOf(forge: object): { heads: MergedHeads; failedAt: Map<string, number> } {
  let c = byForge.get(forge);
  if (!c) {
    c = { heads: new MergedHeads(), failedAt: new Map() };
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
 * when it is not known (past the cap, or the read failed now or in the last `FAILED_PR_RETRY_MS`).
 */
export async function failedPrsMerged(
  forge: Pick<Forge, 'closedPRs'>,
  prs: readonly FailedPr[],
  now: number,
  log: Pick<ServiceLogger, 'warn'>,
): Promise<(boolean | undefined)[]> {
  const { heads, failedAt } = cacheOf(forge);
  let reads = 0;
  let failed = 0;
  const answers = await Promise.all(
    prs.map(async ({ repo, branch, prNumber }) => {
      const repoKey = `${repo.owner}/${repo.name}`.toLowerCase();
      const k = `${repoKey}\n${branch}\n#${prNumber}`;
      const known = heads.get(k, now);
      if (known !== undefined) return known;
      const at = failedAt.get(k);
      if (at !== undefined && now - at < FAILED_PR_RETRY_MS) return undefined;
      if (reads >= FAILED_PR_LOOKUPS_MAX) return undefined;
      reads += 1;
      try {
        const yes = (await forge.closedPRs(repo, branch)).some((p) => p.number === prNumber && p.merged);
        heads.set(k, yes, now);
        failedAt.delete(k);
        return yes;
      } catch {
        failed += 1;
        failedAt.delete(k);
        failedAt.set(k, now);
        if (failedAt.size > MERGED_HEADS_MAX) {
          const oldest = failedAt.keys().next().value;
          if (oldest !== undefined) failedAt.delete(oldest);
        }
        return undefined;
      }
    }),
  );
  if (failed > 0) log.warn('intake.needs-you.pr-merged-unreadable', { failed });
  return answers;
}
