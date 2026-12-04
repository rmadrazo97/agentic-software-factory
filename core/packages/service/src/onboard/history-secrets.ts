// The history secret scan (onboarding §3; plan-v0.8 3.5; inv-77's third clause). Before any
// model call and before any pull request opens, the service runs the fixed rules of `secrets.ts`
// over every blob the repo's history ever added, oldest commit first, each distinct blob once.
// Findings are rule, commit, path and line count; a matched value is never kept, logged or
// returned. Past fixed bounds the scan is `truncated`, which needs the same acknowledgement as a
// finding (nothing unscanned is called clean). The fingerprint binds an acknowledgement to
// exactly this result.
// Issue 24: with the repo's declared fixtures (`Policy.onboarding.secretScan`), a finding in a
// fixture path that does not always block is counted in `fixtures` (per rule and path) instead: it
// needs no acknowledgement and is not in the fingerprint. Each blob is read once, but every path
// that ever held it is kept: its content findings are fixtures only when every one of those paths
// is a fixture path and none always blocks (content first committed under `test/` and later copied
// to `.env.production` or `src/config.txt` blocks), and the name rules run on every path. Every caller (the estimate, the step's gate, the
// control publisher) passes the applied config's list, so a list changed between the estimate and
// the publish changes the fingerprint and the acknowledgement no longer holds (fail closed).
import { createHash } from 'node:crypto';
import { isFixtureHit, type ScanFindingLike } from '@asf/api';
import { git } from '@asf/seams';
import { BlobReader, decodePath, MODE_GITLINK } from '../publish/git-objects.js';
import { HISTORY_ACK_PREFIX, HISTORY_SCAN_LIMITS, type HistoryFinding } from './constants.js';
import { nameFinding, scanBytes } from './secrets.js';

export interface HistoryScanLimits {
  maxBlobs: number;
  maxBytes: number;
}

export type HistoryScan =
  | {
      ok: true;
      /** The findings that need an acknowledgement: outside the declared fixtures, or always blocking. */
      findings: HistoryFinding[];
      /** Issue 24: findings in declared fixture paths, by rule and path (counts only), first path of each blob. */
      fixtures: ScanFindingLike[];
      /** The bounds stopped the scan: blobs were left unread. Acknowledged like a finding. */
      truncated: boolean;
      blobs: number;
      commits: number;
    }
  | { ok: false };

interface Added {
  commit: string;
  mode: string;
  blob: string;
  /** Null: the path is not UTF-8 (fails the scan closed). */
  path: string | null;
}

/**
 * Parses `git log --reverse --format=%x1e%H --raw --no-abbrev -z --no-renames
 * --diff-merges=first-parent`: the blobs each commit added or changed. Pure.
 */
export function parseRaw(out: Buffer): { commits: number; added: Added[] } {
  const added: Added[] = [];
  let commits = 0;
  let commit = '';
  let meta: string | null = null;
  let at = 0;
  while (at < out.length) {
    const end = out.indexOf(0, at);
    const tok = out.subarray(at, end < 0 ? out.length : end);
    at = end < 0 ? out.length : end + 1;
    if (meta !== null) {
      // `:<old mode> <new mode> <old id> <new id> <status>`, then the path token.
      const [, mode = '', , blob = '', status = ''] = meta.slice(1).split(' ');
      meta = null;
      if (status !== 'D' && mode !== MODE_GITLINK && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(blob)) {
        added.push({ commit, mode, blob, path: decodePath(tok) });
      }
      continue;
    }
    let s = 0;
    while (s < tok.length && tok[s] === 0x0a) s += 1;
    const t = tok.subarray(s);
    if (t.length === 0) continue;
    if (t[0] === 0x1e) {
      commit = t.subarray(1).toString('latin1').trim();
      commits += 1;
    } else if (t[0] === 0x3a) {
      meta = t.toString('latin1');
    }
  }
  return { commits, added };
}

/**
 * Scans every blob history added up to `head`. `{ ok: false }` when history or a blob cannot be
 * read, or a path is not UTF-8: nothing is then known to be clean (the caller refuses).
 */
export async function scanHistory(
  gitDir: string,
  head: string,
  limits: HistoryScanLimits = HISTORY_SCAN_LIMITS,
  fixtures: readonly string[] = [],
): Promise<HistoryScan> {
  let parsed: ReturnType<typeof parseRaw>;
  try {
    const out = await git(
      [
        'log',
        head,
        '--reverse',
        '--no-color',
        '--format=%x1e%H',
        '--raw',
        '--no-abbrev',
        '-z',
        '--no-renames',
        '--diff-merges=first-parent',
      ],
      { gitDir },
    );
    parsed = parseRaw(out.stdoutBuffer);
  } catch {
    return { ok: false };
  }
  const reader = new BlobReader(gitDir);
  /** Content findings per blob read (each distinct blob once). */
  const content = new Map<string, { rule: string; count: number }[]>();
  /** Every place a blob was added, in history order (paths are checked UTF-8 below). */
  const places: { blob: string; commit: string; path: string }[] = [];
  let bytes = 0;
  let truncated = false;
  let stopped = false;
  try {
    for (const a of parsed.added) {
      if (a.path === null) return { ok: false };
      if (!content.has(a.blob)) {
        // Past the bounds, blobs are left unread (truncated) but every path is still kept, so a
        // blob read earlier is classified by all the paths that held it.
        if (stopped || content.size >= limits.maxBlobs) {
          truncated = true;
          places.push({ blob: a.blob, commit: a.commit, path: a.path });
          continue;
        }
        const bytesOf = await reader.read(a.blob);
        bytes += bytesOf.length;
        content.set(a.blob, scanBytes(bytesOf));
        if (bytes >= limits.maxBytes) stopped = true;
      }
      places.push({ blob: a.blob, commit: a.commit, path: a.path });
    }
  } catch {
    return { ok: false };
  } finally {
    reader.close();
  }
  return { ok: true, ...classify(content, places, fixtures), truncated, blobs: content.size, commits: parsed.commits };
}

/**
 * Issue 24: findings by place, in history order. A blob's content finding is a fixture hit (counted
 * once, at its first path) only when every path that held the blob is a fixture hit for that rule;
 * otherwise it is a finding at each place that is not. The name rules run on every place and
 * always block. Pure.
 */
export function classify(
  content: ReadonlyMap<string, readonly { rule: string; count: number }[]>,
  places: readonly { blob: string; commit: string; path: string }[],
  globs: readonly string[],
): { findings: HistoryFinding[]; fixtures: ScanFindingLike[] } {
  const pathsOf = new Map<string, string[]>();
  for (const p of places) pathsOf.set(p.blob, [...(pathsOf.get(p.blob) ?? []), p.path]);
  const fixtureOnly = (blob: string, rule: string) =>
    (pathsOf.get(blob) ?? []).every((path) => isFixtureHit(globs, rule, path));
  const findings: HistoryFinding[] = [];
  const hits = new Map<string, ScanFindingLike>();
  const counted = new Set<string>();
  for (const p of places) {
    for (const f of content.get(p.blob) ?? []) {
      if (fixtureOnly(p.blob, f.rule)) {
        const once = `${p.blob}\u0000${f.rule}`;
        if (counted.has(once)) continue;
        counted.add(once);
        const k = `${f.rule}\u0000${p.path}`;
        hits.set(k, { rule: f.rule, path: p.path, count: (hits.get(k)?.count ?? 0) + f.count });
      } else if (!isFixtureHit(globs, f.rule, p.path)) {
        findings.push({ rule: f.rule, commit: p.commit, path: p.path, count: f.count });
      }
    }
    const named = nameFinding(p.path);
    if (named) findings.push({ rule: named, commit: p.commit, path: p.path, count: 1 });
  }
  return { findings, fixtures: [...hits.values()] };
}

/** True when the scan needs an acknowledgement before any pull request opens. */
export function needsAck(scan: Extract<HistoryScan, { ok: true }>): boolean {
  return scan.findings.length > 0 || scan.truncated;
}

/**
 * The fingerprint an acknowledgement is bound to: SHA-256 over the sorted findings (rule, commit,
 * path, count) and the truncated flag. A new finding, commit or path changes it.
 */
export function scanFingerprint(scan: Pick<Extract<HistoryScan, { ok: true }>, 'findings' | 'truncated'>): string {
  const rows = scan.findings
    .map((f) => [f.rule, f.commit, f.path, String(f.count)].join('\u0000'))
    .sort()
    .join('\n');
  return createHash('sha256').update(`truncated=${scan.truncated}\n${rows}`, 'utf8').digest('hex');
}

/**
 * The estimate brief's fixed acceptance line for the scan (`HISTORY_ACK_PREFIX`): what accepting
 * the brief acknowledges. At most 300 characters; numbers and the fingerprint only.
 */
export function ackLine(scan: Extract<HistoryScan, { ok: true }>): string {
  if (!needsAck(scan)) return `${HISTORY_ACK_PREFIX} no findings in ${scan.commits} commits.`;
  const n = scan.findings.reduce((s, f) => s + f.count, 0);
  const commits = new Set(scan.findings.map((f) => f.commit)).size;
  const cut = scan.truncated ? '; the scan stopped at its bounds' : '';
  return `${HISTORY_ACK_PREFIX} ${n} likely secret(s) in ${commits} commit(s)${cut}; fingerprint ${scanFingerprint(scan)}. Accepting acknowledges them: rotate them first.`;
}

/**
 * The acknowledged state of a fresh scan against the accepted brief's acceptance lines: `clean`
 * (nothing to acknowledge), `acknowledged` (the brief holds this exact fingerprint) or
 * `unacknowledged` (no line, another fingerprint, or a brief that said "no findings").
 */
export function ackState(
  scan: Extract<HistoryScan, { ok: true }>,
  acceptance: readonly string[] | null,
): 'clean' | 'acknowledged' | 'unacknowledged' {
  if (!needsAck(scan)) return 'clean';
  const line = acceptance?.find((l) => l.startsWith(HISTORY_ACK_PREFIX));
  const m = line ? /fingerprint ([0-9a-f]{64})\b/.exec(line) : null;
  return m?.[1] === scanFingerprint(scan) ? 'acknowledged' : 'unacknowledged';
}
