// Autonomy AU-6 (docs/poc/plan-autonomy.md §3, §4 line 4): the check-weakening guard. In real use a
// fix step "fixed" a red lint by pinning an older toolchain and editing a shared CI script instead
// of fixing one warning. This scan of a pull request's diff flags such a change: a file in the
// `check-config` class (toolchain pins, CI, lint, format, type-check and test-runner config), a new
// suppression on an added line, a deleted test file, or a file outside the run's app root (MAP).
// Always on, and it only adds: a flag puts tier reason `check-weakening` (full review), shows in the
// review brief, and refuses `agent-reviewed` auto-merge. It never refuses a step or a publish.
// Pure: the diff text and the file lists in, the hits out.
//
// AU fixes S-M2: also a test file whose edit removes an assertion or a test declaration, or leaves
// it shorter (`weakened-test`), and a `pyproject.toml` change inside one of its check tables
// (`[tool.pytest|coverage|ruff|mypy]`; a change whose table the diff does not show is flagged too,
// fail closed: the file is a dependency manifest, full review anyway).
//
// Also a file whose content the diff leaves out (`hidden-content`): git shows a file with a NUL byte,
// or one an attribute makes binary, as `Binary files … differ`. The review agent reads the same diff,
// so neither it nor this scan saw what changed. Known assets (`isBinaryAssetPath`) and deletions pass.
import {
  type CheckWeakeningHit,
  type EffectiveConfig,
  isBinaryAssetPath,
  isCheckConfigPath,
  isTestPath,
  PYPROJECT_CHECK_TABLE_RE,
  PYPROJECT_PATH,
  type Repo,
  removesAssertion,
  suppressionIn,
  type TierReason,
  TOML_TABLE_RE,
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
  // AU fixes S-M2: per file, inside its hunks: lines added and removed, a removed assertion, and
  // (pyproject.toml) the TOML table each changed line sits in (null: not shown by the diff).
  let inHunk = false;
  let added = 0;
  let removed = 0;
  let assertionRemoved = false;
  let table: string | null = null;
  let pyTableHit: string | null = null;
  const isPyproject = (p: string | null): boolean =>
    p !== null && (p === PYPROJECT_PATH || p.endsWith(`/${PYPROJECT_PATH}`));
  const startFile = (p: string | null) => {
    current = p;
    deleted = false;
    inHunk = false;
    added = 0;
    removed = 0;
    assertionRemoved = false;
    table = null;
    pyTableHit = null;
  };
  const endFile = () => {
    if (current === null) return;
    if (deleted && isTestPath(current)) add({ kind: 'deleted-test', path: current });
    if (!deleted && isTestPath(current) && (assertionRemoved || removed > added)) {
      add({ kind: 'weakened-test', path: current, detail: assertionRemoved ? 'assertion-removed' : 'fewer-lines' });
    }
    if (isPyproject(current) && pyTableHit !== null) add({ kind: 'check-config', path: current, detail: pyTableHit });
  };
  for (const line of i.diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      endFile();
      // `diff --git a/x b/x`: the `b/` side names the file (renames are off in `readDiff`).
      const m = / b\/(.*)$/.exec(line) ?? / "b\/(.*)"$/.exec(line);
      startFile(m ? diffPath(`b/${m[1]}`) : null);
      continue;
    }
    if (line.startsWith('@@')) {
      inHunk = true;
      // A hunk header's trailing context may name the table (a `diff=toml` driver); else unknown.
      const ctx = /^@@[^@]*@@ ?(.*)$/.exec(line)?.[1] ?? '';
      table = TOML_TABLE_RE.test(ctx) ? ctx.trim() : null;
      continue;
    }
    // Header lines come before a file's first hunk only: inside a hunk, a removed `-- x` line is
    // `--- x`, not a file name.
    if (!inHunk) {
      if (line.startsWith('deleted file mode')) deleted = true;
      else if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
        if (current !== null && !deleted && !isBinaryAssetPath(current)) {
          add({ kind: 'hidden-content', path: current });
        }
      } else if (line.startsWith('--- ')) {
        // A deleted file's name is on the `---` side (`+++ /dev/null`).
        const p = diffPath(line.slice(4));
        if (p !== null && current === null) current = p;
      } else if (line.startsWith('+++ ')) {
        const p = diffPath(line.slice(4));
        if (p !== null) current = p;
      }
      continue;
    }
    if (current === null) continue;
    const sign = line[0];
    if (sign !== '+' && sign !== '-' && sign !== ' ') continue;
    const body = line.slice(1);
    if (isPyproject(current)) {
      if (TOML_TABLE_RE.test(body)) table = body.trim();
      if (sign !== ' ' && pyTableHit === null) {
        if (table === null) pyTableHit = 'unknown-table';
        else if (PYPROJECT_CHECK_TABLE_RE.test(table)) pyTableHit = table.slice(0, 40);
      }
    }
    if (sign === '-') {
      removed += 1;
      if (removesAssertion(body)) assertionRemoved = true;
      continue;
    }
    if (sign !== '+') continue;
    added += 1;
    const name = suppressionIn(body);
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
