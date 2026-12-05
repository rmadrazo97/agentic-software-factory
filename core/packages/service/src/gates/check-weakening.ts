// Autonomy AU-6 (docs/poc/plan-autonomy.md §3, §4 line 4): the check-weakening guard. In real use a
// fix step "fixed" a red lint by pinning an older toolchain and editing a shared CI script instead
// of fixing one warning. This scan of a pull request's diff flags such a change: a file in the
// `check-config` class (toolchain pins, CI, lint, format, type-check and test-runner config), a new
// suppression on an added line, a deleted test file, or a file outside the run's app root (MAP).
// Always on, and it only adds: a flag puts tier reason `check-weakening` (full review), shows in the
// review brief, and refuses `agent-reviewed` auto-merge. It never refuses a step or a publish.
// Pure: the diff text and the file lists in, the hits out.
import {
  type CheckWeakeningHit,
  type EffectiveConfig,
  isCheckConfigPath,
  isTestPath,
  type Repo,
  suppressionIn,
  type TierReason,
} from '@asf/api';
import { appRelativeFiles, outsideAppPaths } from '../mounts.js';

/** At most this many hits are kept (a large refactor can hold thousands of suppressions). */
export const CHECK_WEAKENING_HITS_MAX = 200;

/** One path of a `diff --git` header or a `---`/`+++` line, without its `a/`/`b/` prefix. */
function diffPath(raw: string): string | null {
  let p = raw.trim();
  if (p === '/dev/null') return null;
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) p = p.slice(1, -1);
  if (p.startsWith('a/') || p.startsWith('b/')) p = p.slice(2);
  return p === '' ? null : p;
}

/**
 * Every hit, one per path and kind (and per suppression pattern), in the order found: changed
 * files first (`check-config`, `outside-app`), then the diff's deleted tests and suppressions.
 * `files`: the pull request's changed paths (complete, from the forge); `diff`: the unified diff
 * (possibly cut: a cut diff is full review anyway, `diff-truncated`); `outside`: changed paths
 * outside the run's app root; `appFiles`: the changed paths relative to the app root (MAP), so an
 * anchored pattern (`scripts/ci*`) matches inside an app root too.
 */
export function checkWeakeningHits(i: {
  files: readonly string[];
  diff: string;
  outside?: readonly string[];
  appFiles?: readonly string[];
}): CheckWeakeningHit[] {
  const out: CheckWeakeningHit[] = [];
  const seen = new Set<string>();
  const add = (h: CheckWeakeningHit) => {
    const k = `${h.kind}\u0000${h.path}\u0000${h.detail ?? ''}`;
    if (seen.has(k) || out.length >= CHECK_WEAKENING_HITS_MAX) return;
    seen.add(k);
    out.push(h);
  };
  const rel = i.appFiles ?? [];
  i.files.forEach((path, n) => {
    const relPath = rel.length === i.files.length ? rel[n] : undefined;
    if (isCheckConfigPath(path) || (relPath !== undefined && isCheckConfigPath(relPath))) {
      add({ kind: 'check-config', path });
    }
  });
  for (const path of i.outside ?? []) add({ kind: 'outside-app', path });

  let current: string | null = null;
  let deleted = false;
  const endFile = () => {
    if (current !== null && deleted && isTestPath(current)) add({ kind: 'deleted-test', path: current });
  };
  for (const line of i.diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      endFile();
      // `diff --git a/x b/x`: the `b/` side names the file (renames are off in `readDiff`).
      const m = / b\/(.*)$/.exec(line) ?? / "b\/(.*)"$/.exec(line);
      current = m ? diffPath(`b/${m[1]}`) : null;
      deleted = false;
      continue;
    }
    if (line.startsWith('deleted file mode')) {
      deleted = true;
      continue;
    }
    if (line.startsWith('--- ')) {
      // A deleted file's name is on the `---` side (`+++ /dev/null`).
      const p = diffPath(line.slice(4));
      if (p !== null && current === null) current = p;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const p = diffPath(line.slice(4));
      if (p !== null) current = p;
      continue;
    }
    if (current === null || !line.startsWith('+')) continue;
    const name = suppressionIn(line.slice(1));
    if (name !== null) add({ kind: 'suppression', path: current, detail: name });
  }
  endFile();
  return out;
}

/** The check-weakening hits of one head, with the MAP facts read from the Policy. */
export function headWeakening(
  config: Pick<EffectiveConfig, 'apps' | 'policy'> | null,
  v: { app: string; repo: Repo; files: readonly string[]; diff: string },
): CheckWeakeningHit[] {
  return checkWeakeningHits({
    files: v.files,
    diff: v.diff,
    outside: outsideAppPaths(config, v.repo, [v.app], v.files),
    appFiles: appRelativeFiles(config, v.app, v.files),
  });
}

/** The tier reason the hits add (none when there is no hit). */
export function weakeningTierReasons(hits: readonly CheckWeakeningHit[]): TierReason[] {
  return hits.length > 0 ? ['check-weakening'] : [];
}
