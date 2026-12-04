// The history secret scan (onboarding §3; plan-v0.8 3.5; inv-77's third clause). Before any
// model call and before any pull request opens, the service runs the fixed rules of `secrets.ts`
// over every blob the repo's history ever added, oldest commit first, each distinct blob once.
// Findings are rule, commit, path and line count; a matched value is never kept, logged or
// returned. Past fixed bounds the scan is `truncated`, which needs the same acknowledgement as a
// finding (nothing unscanned is called clean). The fingerprint binds an acknowledgement to
// exactly this result.
// Issue 24: with the repo's declared fixtures (`Policy.onboarding.secretScan`), a finding in a
// fixture path that does not always block is counted in `fixtures` (per rule) instead: it needs no
// acknowledgement and is not in the fingerprint. Every caller (the estimate, the step's gate, the
// control publisher) passes the applied config's list, so a list changed between the estimate and
// the publish changes the fingerprint and the acknowledgement no longer holds (fail closed).
import { createHash } from 'node:crypto';
import { type FixtureHit, fixtureHits, splitFindings } from '@asf/api';
import { git } from '@asf/seams';
import { BlobReader, decodePath, MODE_GITLINK } from '../publish/git-objects.js';
import { HISTORY_ACK_PREFIX, HISTORY_SCAN_LIMITS, type HistoryFinding } from './constants.js';
import { scanContent } from './secrets.js';

export interface HistoryScanLimits {
  maxBlobs: number;
  maxBytes: number;
}

export type HistoryScan =
  | {
      ok: true;
      /** The findings that need an acknowledgement: outside the declared fixtures, or always blocking. */
      findings: HistoryFinding[];
      /** Issue 24: findings in declared fixture paths, summed per rule (counts only). */
      fixtures: FixtureHit[];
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
  const seen = new Set<string>();
  const findings: HistoryFinding[] = [];
  let bytes = 0;
  let truncated = false;
  try {
    for (const a of parsed.added) {
      if (a.path === null) return { ok: false };
      if (seen.has(a.blob)) continue;
      if (seen.size >= limits.maxBlobs) {
        truncated = true;
        break;
      }
      seen.add(a.blob);
      const content = await reader.read(a.blob);
      bytes += content.length;
      for (const f of scanContent(a.path, content)) {
        findings.push({ rule: f.rule, commit: a.commit, path: a.path, count: f.count });
      }
      if (bytes >= limits.maxBytes) {
        truncated = parsed.added.some((x) => !seen.has(x.blob));
        break;
      }
    }
  } catch {
    return { ok: false };
  } finally {
    reader.close();
  }
  const split = splitFindings(findings, fixtures);
  return {
    ok: true,
    findings: split.blocking,
    fixtures: fixtureHits(split.fixtures),
    truncated,
    blobs: seen.size,
    commits: parsed.commits,
  };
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
