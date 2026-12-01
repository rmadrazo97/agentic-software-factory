// Onboarding step 3, history analysis (onboarding §2; plan-v0.8 3.5). Fixed tools only: git
// plumbing over the service's mirror, no model. Identities are merged with the repo's
// `.mailmap`; bots and the factory's own identity are left out; authors are counted, never named,
// and no name, email, subject or pseudonym leaves this file. Paths under `dataBoundaries.deny`
// and paths outside a safe character set are left out of every number and list (inv-77: denied
// paths never reach a sandbox, and these aggregates are the `onboard` step's input).
// `dataBoundaries.history: none` skips the step (null). Read only: nothing is written.
import { git } from '@asf/seams';
import { isDenied } from '../publish/fold.js';
import { decodePath } from '../publish/git-objects.js';
import {
  AggregatePathSchema,
  HISTORY_LIMITS,
  HISTORY_NOT_COMPUTED,
  type HistoryAggregates,
  HistoryAggregatesSchema,
  type HistoryMode,
} from './proposed-contract.js';

/** One commit as `git log` printed it. Identity fields stay in this module. */
export interface LogCommit {
  sha: string;
  parents: number;
  /** Author time, seconds. */
  at: number;
  /** The mailmapped author email and name: used to count and to spot bots, never output. */
  email: string;
  name: string;
  subject: string;
  /** Changed files (no renames); a null path is not UTF-8. `lines` is added + deleted (0 for binary). */
  files: { path: string | null; lines: number }[];
}

const RS = 0x1e;
const US = '\u001f';

/**
 * Parses `git log --format=%x1e%H%x1f%P%x1f%at%x1f%aE%x1f%aN%x1f%s --numstat -z --no-renames`.
 * Tokens are NUL-separated; a header token starts with RS (after the newline git puts before a
 * numstat block); every other token is `added\tdeleted\tpath`. Pure.
 */
export function parseLog(out: Buffer): LogCommit[] {
  const commits: LogCommit[] = [];
  let at = 0;
  let current: LogCommit | null = null;
  while (at < out.length) {
    const end = out.indexOf(0, at);
    let tok = out.subarray(at, end < 0 ? out.length : end);
    at = end < 0 ? out.length : end + 1;
    while (tok.length > 0 && tok[0] === 0x0a) tok = tok.subarray(1);
    if (tok.length === 0) continue;
    if (tok[0] === RS) {
      const fields = tok.subarray(1).toString('utf8').split(US);
      const [sha = '', parents = '', time = '', email = '', name = '', ...subject] = fields;
      current = {
        sha,
        parents: parents.trim() === '' ? 0 : parents.trim().split(' ').length,
        at: Number.parseInt(time, 10) || 0,
        email,
        name,
        subject: subject.join(US),
        files: [],
      };
      commits.push(current);
      continue;
    }
    if (!current) continue;
    const t1 = tok.indexOf(0x09);
    const t2 = t1 < 0 ? -1 : tok.indexOf(0x09, t1 + 1);
    if (t2 < 0) continue;
    const added = Number.parseInt(tok.subarray(0, t1).toString('latin1'), 10);
    const deleted = Number.parseInt(tok.subarray(t1 + 1, t2).toString('latin1'), 10);
    const lines = (Number.isFinite(added) ? added : 0) + (Number.isFinite(deleted) ? deleted : 0);
    current.files.push({ path: decodePath(tok.subarray(t2 + 1)), lines });
  }
  return commits;
}

/** Bots and the factory's own identity (onboarding §2: excluded). */
export function isBot(c: Pick<LogCommit, 'email' | 'name'>): boolean {
  const both = `${c.name}\n${c.email}`;
  return (
    /\[bot\]/i.test(both) ||
    c.email.toLowerCase() === 'asf@invalid' ||
    /^(dependabot|renovate|github-actions|snyk-bot|greenkeeper)\b/i.test(c.name) ||
    /^(dependabot|renovate|github-actions)\b/i.test(c.email)
  );
}

const CONVENTIONAL = /^(feat|fix|chore|docs|refactor|test|tests|build|ci|perf|style|revert)(\([^)]*\))?!?: /i;

export interface AggregateInput {
  head: string;
  commits: readonly LogCommit[];
  /** Blob sizes at `head` by path (files deleted since are not hotspots). */
  sizes: ReadonlyMap<string, number>;
  deny: readonly string[];
  truncated: boolean;
  months?: number;
}

/** The aggregates of parsed commits. Pure; the result is checked against the schema. */
export function aggregate(i: AggregateInput): HistoryAggregates {
  const skipped = new Set<string>();
  let undecodable = 0;
  const keep = (p: string | null): p is string => {
    if (p === null) {
      undecodable += 1;
      return false;
    }
    if (isDenied(p, i.deny) || !AggregatePathSchema.safeParse(p).success) {
      skipped.add(p);
      return false;
    }
    return true;
  };

  const people = i.commits.filter((c) => !isBot(c));
  const botCommits = i.commits.length - people.length;
  const plain = people.filter((c) => c.parents <= 1);
  const ids = new Set(people.map((c) => c.email.toLowerCase()));

  const linesPer: number[] = [];
  const filesPer: number[] = [];
  const changes = new Map<string, number>();
  const pairs = new Map<string, number>();
  const areaCommits = new Map<string, Map<string, number>>();
  for (const c of plain) {
    const paths = [...new Set(c.files.filter((f) => keep(f.path)).map((f) => f.path as string))].sort();
    linesPer.push(c.files.filter((f) => f.path !== null && paths.includes(f.path)).reduce((n, f) => n + f.lines, 0));
    filesPer.push(paths.length);
    for (const p of paths) changes.set(p, (changes.get(p) ?? 0) + 1);
    if (paths.length >= 2 && paths.length <= HISTORY_LIMITS.couplingMaxFiles) {
      for (let a = 0; a < paths.length; a += 1) {
        for (let b = a + 1; b < paths.length; b += 1) {
          const k = `${paths[a]}\n${paths[b]}`;
          pairs.set(k, (pairs.get(k) ?? 0) + 1);
        }
      }
    }
    const who = c.email.toLowerCase();
    for (const area of new Set(paths.map(areaOf))) {
      const m = areaCommits.get(area) ?? new Map<string, number>();
      m.set(who, (m.get(who) ?? 0) + 1);
      areaCommits.set(area, m);
    }
  }

  const hotspots = [...changes]
    .filter(([p]) => i.sizes.has(p))
    .map(([path, n]) => ({ path, changes: n, bytes: i.sizes.get(path) ?? 0 }))
    .sort((a, b) => b.changes - a.changes || b.bytes - a.bytes || cmp(a.path, b.path))
    .slice(0, HISTORY_LIMITS.hotspots);
  const risky = new Set(
    hotspots
      .slice(0, 3)
      .filter((h) => h.bytes >= HISTORY_LIMITS.riskyHotspotBytes)
      .map((h) => areaOf(h.path)),
  );
  const coupling = [...pairs]
    .filter(([, n]) => n >= HISTORY_LIMITS.couplingMinTogether)
    .map(([k, together]) => {
      const [a = '', b = ''] = k.split('\n');
      return { a, b, together };
    })
    .sort((x, y) => y.together - x.together || cmp(x.a, y.a) || cmp(x.b, y.b))
    .slice(0, HISTORY_LIMITS.couplings);
  const areas = [...areaCommits]
    .map(([area, by]) => {
      const counts = [...by.values()];
      const total = counts.reduce((n, x) => n + x, 0);
      const minor = counts.filter((x) => x / total < HISTORY_LIMITS.minorShare).length;
      return {
        area,
        commits: total,
        contributors: counts.length,
        topShare: share(Math.max(...counts), total),
        minor,
        fullReview: minor >= HISTORY_LIMITS.riskyMinorContributors || risky.has(area),
      };
    })
    .sort((a, b) => b.commits - a.commits || cmp(a.area, b.area))
    .slice(0, HISTORY_LIMITS.areas);

  const times = people.map((c) => c.at).filter((t) => t > 0);
  const spanWeeks = times.length > 1 ? Math.max(1, (Math.max(...times) - Math.min(...times)) / (7 * 24 * 3600)) : 1;
  const ratio = (f: (c: LogCommit) => boolean) => share(people.filter(f).length, people.length);
  const result: HistoryAggregates = {
    head: i.head,
    window: {
      months: i.months ?? HISTORY_LIMITS.windowMonths,
      commits: people.length,
      truncated: i.truncated,
      botCommits,
    },
    contributors: ids.size,
    conventions: {
      medianLines: quantile(linesPer, 0.5),
      p90Lines: quantile(linesPer, 0.9),
      medianFiles: quantile(filesPer, 0.5),
      mergeShare: ratio((c) => c.parents >= 2),
      revertShare: ratio((c) => /^revert\b/i.test(c.subject)),
      hotfixShare: ratio((c) => /\bhot-?fix\b/i.test(c.subject)),
      conventionalShare: ratio((c) => CONVENTIONAL.test(c.subject)),
      commitsPerWeek: round(people.length / spanWeeks),
    },
    hotspots,
    coupling,
    areas,
    skippedPaths: skipped.size + undecodable,
    notComputed: [...HISTORY_NOT_COMPUTED],
  };
  return HistoryAggregatesSchema.parse(result);
}

/** The top folder a path belongs to (`.` for a file at the root). */
export function areaOf(path: string): string {
  const i = path.indexOf('/');
  return i < 0 ? '.' : path.slice(0, i);
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function share(n: number, total: number): number {
  return total === 0 ? 0 : round(n / total);
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? 0;
}

export interface ReadHistoryInput {
  gitDir: string;
  head: string;
  now: Date;
  mode: HistoryMode;
  deny: readonly string[];
  /** Tests only: a smaller cap. */
  maxCommits?: number;
}

/**
 * Step 3 over the mirror at `head`: null when `dataBoundaries.history` is `none`. Throws when
 * the mirror cannot be read (the caller fails closed: no aggregates is not "nothing to report").
 */
export async function readHistory(i: ReadHistoryInput): Promise<HistoryAggregates | null> {
  if (i.mode === 'none') return null;
  const max = i.maxCommits ?? HISTORY_LIMITS.maxCommits;
  const since = new Date(i.now.getTime());
  since.setUTCMonth(since.getUTCMonth() - HISTORY_LIMITS.windowMonths);
  const hasMailmap =
    (await git(['cat-file', '-e', `${i.head}:.mailmap`], { gitDir: i.gitDir, check: false })).code === 0;
  const args = [
    ...(hasMailmap ? ['-c', `mailmap.blob=${i.head}:.mailmap`] : []),
    '-c',
    'mailmap.file=/dev/null',
    'log',
    i.head,
    '--no-renames',
    '--no-color',
    `--since=${since.toISOString()}`,
    `--max-count=${max + 1}`,
    '--format=%x1e%H%x1f%P%x1f%at%x1f%aE%x1f%aN%x1f%s',
    '--numstat',
    '-z',
  ];
  const commits = parseLog((await git(args, { gitDir: i.gitDir })).stdoutBuffer);
  const truncated = commits.length > max;
  return aggregate({
    head: i.head,
    commits: truncated ? commits.slice(0, max) : commits,
    sizes: await blobSizes(i.gitDir, i.head),
    deny: i.deny,
    truncated,
  });
}

/** `ls-tree -r -l` sizes at `commit`, by UTF-8 path (blobs only). */
async function blobSizes(gitDir: string, commit: string): Promise<Map<string, number>> {
  const out = (await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit], { gitDir })).stdoutBuffer;
  const sizes = new Map<string, number>();
  let at = 0;
  while (at < out.length) {
    const end = out.indexOf(0, at);
    const rec = out.subarray(at, end < 0 ? out.length : end);
    at = end < 0 ? out.length : end + 1;
    const tab = rec.indexOf(0x09);
    if (tab < 0) continue;
    const [, type, , size] = rec.subarray(0, tab).toString('latin1').trim().split(/\s+/);
    const path = decodePath(rec.subarray(tab + 1));
    const n = Number.parseInt(size ?? '', 10);
    if (type === 'blob' && path !== null && Number.isSafeInteger(n)) sizes.set(path, n);
  }
  return sizes;
}
