// "Would auto-merge" (plan-v0.5 3.6), report only. `Gates.autoMergeReport` is a pass-through to
// `@asf/code-health`'s pure `autoMergeReport`, fail closed: a throw or a malformed result reads as
// `data-unavailable`, never as `would`. Nothing here merges or changes a tier (inv-43): the merge
// path stays v0.1's, the owner's approval on the head (`review/merge.ts`), and `AUTO_MERGE_MODE`
// is a constant with no setter.
import { AUTO_MERGE_BLOCKERS, type AutoMergeBlocker } from '@asf/api';
import { autoMergeReport as evaluate } from '@asf/code-health';
import { type AutoMergeReport, type AutoMergeReportInput, notBuiltAutoMergeReport } from '../context.js';

/** Each blocker once, in `AUTO_MERGE_BLOCKERS` order; `would` exactly when there is none. */
function wellFormed(r: AutoMergeReport): boolean {
  const known = r.blockers.every((b) => (AUTO_MERGE_BLOCKERS as readonly string[]).includes(b));
  const ordered = r.blockers.every(
    (b, i) =>
      i === 0 || AUTO_MERGE_BLOCKERS.indexOf(r.blockers[i - 1] as AutoMergeBlocker) < AUTO_MERGE_BLOCKERS.indexOf(b),
  );
  return known && ordered && r.would === (r.blockers.length === 0);
}

/** The report of one head under one Policy. Never throws. */
export function reportAutoMerge(i: AutoMergeReportInput): AutoMergeReport {
  try {
    const r = evaluate(i);
    return wellFormed(r) ? { would: r.would, blockers: [...r.blockers] } : notBuiltAutoMergeReport();
  } catch {
    return notBuiltAutoMergeReport();
  }
}

/**
 * Several reports of one head (the applied Policy and the merge base's, as `decideTier`), joined
 * the stricter way: the union of their blockers, so a head would auto-merge only if every report
 * says so. No report at all is `data-unavailable`.
 */
export function joinReports(reports: readonly AutoMergeReport[]): AutoMergeReport {
  if (reports.length === 0) return notBuiltAutoMergeReport();
  const all = new Set<AutoMergeBlocker>();
  for (const r of reports) {
    for (const b of r.blockers) all.add(b);
    // A report that says "no" with no reason is read as unreadable, never as "yes".
    if (!r.would && r.blockers.length === 0) all.add('data-unavailable');
  }
  const blockers = AUTO_MERGE_BLOCKERS.filter((b) => all.has(b));
  return { would: blockers.length === 0, blockers };
}

/**
 * v0.8 agentic defence (plan-v0.8-security §4, review A6; inv-86): a run whose sandbox files
 * excepted a version (`runs.cooldown_version` written) carries `cooldown-exception`, whatever else
 * the report says, so its pull request never auto-merges and a person merges it. Decision 76 is the
 * owner's answer to call 8: only a run with an exception written carries it, not every watch-opened
 * pull request, so a low-risk watch fix with no exception is judged as any other (on a
 * review-optional repo it may auto-merge if every other rule allows). Only adds a blocker.
 */
export function withCooldownException(r: AutoMergeReport, cooldownVersion: string | null): AutoMergeReport {
  if (cooldownVersion === null) return r;
  const all = new Set<AutoMergeBlocker>([...r.blockers, 'cooldown-exception']);
  // A report that said "no" with no reason stays read as unreadable (`joinReports`' rule).
  if (!r.would && r.blockers.length === 0) all.add('data-unavailable');
  const blockers = AUTO_MERGE_BLOCKERS.filter((b) => all.has(b));
  return { would: false, blockers };
}
