// Per-path counts (context "The numbers"; CUR-1). Numbers only: a row's text never survives,
// and a private row is dropped whole.

import type { ContextCountEvent, ContextCounts, ContextCountsByPath } from '@asf/api';
import { pathSegments } from '@asf/api';

const CHECK_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:/()-]{0,99}$/;

export function zeroCounts(): ContextCounts {
  return { merged: 0, rejected: 0, reverted: 0, rounds: 0, failedChecks: {}, commitsBehind: 0, citations: 0 };
}

function nonNegInt(n: unknown): number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Aggregates the service's rows into per-path counts. Private rows, rows with an unsafe path and
 * check names outside a plain charset are left out; only the listed numeric fields are read.
 * `commitsBehind` is the per-file number from the staleness script.
 */
export function aggregateCounts(
  events: readonly ContextCountEvent[],
  commitsBehind: Readonly<Record<string, number>> = {},
): ContextCountsByPath {
  const out = new Map<string, ContextCounts & { failedChecks: Record<string, number> }>();
  const get = (path: string) => {
    let c = out.get(path);
    if (!c) {
      c = { ...zeroCounts(), failedChecks: {} };
      out.set(path, c);
    }
    return c;
  };
  for (const e of events) {
    if (e.private !== false) continue;
    if (typeof e.path !== 'string' || pathSegments(e.path) === null) continue;
    const c = get(e.path);
    switch (e.kind) {
      case 'merged':
        c.merged += 1;
        c.rounds += nonNegInt(e.rounds);
        break;
      case 'rejected':
        c.rejected += 1;
        c.rounds += nonNegInt(e.rounds);
        break;
      case 'reverted':
        c.reverted += 1;
        break;
      case 'citation':
        c.citations += 1;
        break;
      case 'failed-check':
        if (typeof e.check === 'string' && CHECK_NAME_RE.test(e.check)) {
          c.failedChecks[e.check] = (c.failedChecks[e.check] ?? 0) + 1;
        }
        break;
    }
  }
  for (const [path, n] of Object.entries(commitsBehind)) {
    if (pathSegments(path) === null) continue;
    get(path).commitsBehind = nonNegInt(n);
  }
  const sorted: Record<string, ContextCounts> = {};
  for (const path of [...out.keys()].sort()) {
    const c = out.get(path) as ContextCounts;
    const checks: Record<string, number> = {};
    for (const k of Object.keys(c.failedChecks).sort()) checks[k] = c.failedChecks[k] as number;
    sorted[path] = { ...c, failedChecks: checks };
  }
  return sorted;
}

function total(c: ContextCounts): number {
  let n = c.merged + c.rejected + c.reverted + c.rounds + c.commitsBehind + c.citations;
  for (const v of Object.values(c.failedChecks)) n += v;
  return n;
}

/** CUR-2: no entry, or every entry all zero. The run then proposes nothing. */
export function countsAreEmpty(counts: ContextCountsByPath): boolean {
  return Object.values(counts).every((c) => total(c) === 0);
}

/** Pull requests rejected or reverted, and failed checks: the numbers behind "this area needs a rule". */
export function negativeSignal(c: ContextCounts): number {
  let n = c.rejected + c.reverted;
  for (const v of Object.values(c.failedChecks)) n += v;
  return n;
}
