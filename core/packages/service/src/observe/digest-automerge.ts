// The digest's auto-merge block (plan-v0.5 3.6, decision 46's calibration input). Report only:
// nothing here merges or changes a tier. Over the run pull requests with an `automerge.report`
// row in the window, each read at its latest report there: `would` of `total`, the count per
// blocker, and how many `would` changes later got "changes requested", a fix step or a revert.
// Codes and counts only: no reviewer, author or text is read.
import { AUTO_MERGE_BLOCKERS, type AutoMergeBlocker, type DigestView, type RunLogEntry } from '@asf/api';
import type { RevertCommit } from './digest-reverts.js';

type AutoMergeBlock = NonNullable<DigestView['autoMerge']>;

/** One run's report in the window. */
export interface AutoMergeRun {
  runId: string;
  /** The latest report in the window. */
  would: boolean;
  blockers: readonly AutoMergeBlocker[];
  /** The run's first `would` report (ID and time) in `rows`, from which "later" is counted; null when never `would`. */
  firstWould: { id: number; at: Date } | null;
  /** The run's factory merge SHA (lower case), when the run log holds one. */
  mergeSha: string | null;
}

/** The window's runs, each at its latest report with `from <= at < to`, in first-seen order. */
export function autoMergeRuns(rows: readonly RunLogEntry[], from: Date, to: Date): AutoMergeRun[] {
  type Latest = { id: number; at: Date; would: boolean; blockers: readonly AutoMergeBlocker[] };
  const latest = new Map<string, Latest>();
  const firstWould = new Map<string, { id: number; at: Date }>();
  const mergeSha = new Map<string, string>();
  for (const r of rows) {
    if (r.runId === null) continue;
    if (r.event === 'merge.decision' && r.data.merged && r.data.mergeSha !== null && !mergeSha.has(r.runId)) {
      mergeSha.set(r.runId, r.data.mergeSha.toLowerCase());
    }
    if (r.event !== 'automerge.report' || r.at >= to) continue;
    const first = firstWould.get(r.runId);
    if (r.data.would && (first === undefined || before(r, first))) firstWould.set(r.runId, { id: r.id, at: r.at });
    if (r.at < from) continue;
    const prev = latest.get(r.runId);
    if (prev !== undefined && before(r, prev)) continue;
    latest.set(r.runId, { id: r.id, at: r.at, would: r.data.would, blockers: r.data.blockers });
  }
  return [...latest].map(([runId, l]) => ({
    runId,
    would: l.would,
    blockers: l.blockers,
    firstWould: l.would ? (firstWould.get(runId) ?? null) : null,
    mergeSha: mergeSha.get(runId) ?? null,
  }));
}

/** Row order: by time, a tie by ID (the later write). */
function before(r: { id: number; at: Date }, other: { id: number; at: Date }): boolean {
  return r.at.getTime() < other.at.getTime() || (r.at.getTime() === other.at.getTime() && r.id < other.id);
}

/** A run log row that counts as "later changed" (the owner asked for changes, or a fix step ran). */
export function isLaterChange(r: RunLogEntry): boolean {
  return (r.event === 'review.received' && r.data.state === 'changes_requested') || r.event === 'fix.started';
}

/** Whether a `would` run's merge was reverted by a commit at or after its first `would` report. */
export function revertedAfter(run: AutoMergeRun, reverts: readonly RevertCommit[] | null, until: Date): boolean {
  if (reverts === null || run.mergeSha === null || run.firstWould === null) return false;
  const since = run.firstWould.at;
  return reverts.some((r) => r.reverted.toLowerCase() === run.mergeSha && r.at >= since && r.at < until);
}

/**
 * The block. `laterChanged`: the `would` runs that later changed (only those count, so
 * `laterChanged ≤ would`). Blockers are counted once per run, most first, ties in report order.
 */
export function autoMergeBlock(runs: readonly AutoMergeRun[], laterChanged: ReadonlySet<string>): AutoMergeBlock {
  const counts = new Map<AutoMergeBlocker, number>();
  let would = 0;
  let changed = 0;
  for (const run of runs) {
    if (run.would) {
      would += 1;
      if (laterChanged.has(run.runId)) changed += 1;
      continue;
    }
    for (const b of new Set(run.blockers)) counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  const order = (b: AutoMergeBlocker): number => AUTO_MERGE_BLOCKERS.indexOf(b);
  return {
    would,
    total: runs.length,
    byBlocker: [...counts]
      .map(([blocker, count]) => ({ blocker, count }))
      .sort((a, b) => b.count - a.count || order(a.blocker) - order(b.blocker)),
    laterChanged: changed,
  };
}
