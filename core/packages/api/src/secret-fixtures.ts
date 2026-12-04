// Onboarding secret-scan fixtures (issue 24): the owner's declared list of paths whose
// token-shaped text is test data, `Policy.onboarding.secretScan.<repo URL>` in the control repo
// (an always-human path). A finding in a declared path is counted as a fixture hit (rule and
// count, never the text) and does not block onboarding; a finding anywhere else still blocks.
// Fail closed:
// - some findings always block, fixture or not: private-key headers, live payment keys, files that
//   are secrets by name, and anything under `ALWAYS_BLOCK_PATHS` (`.env*`, a `secrets` folder at
//   any depth, `*.pem`, `*.key`, compared case-insensitively), checked on the finding's own path at
//   scan time;
// - a glob is refused at validation unless it is narrow (`fixtureGlobProblem`): it names a test
//   marker, or a literal file, or two literal folders and a literal extension; and none of its
//   segments could name an always-blocking path.
// Globs use `matchGlob`'s semantics (paths.ts, as `dataBoundaries.deny`) over a narrow character
// set, so each compiles to one anchored extended regular expression (`fixtureGlobEre`) that the
// pack's `secret-scan` script applies with bash's `=~`: one list, the same answer in the sandbox
// and in the service. Pure.
import { matchAny, matchGlob } from './paths.js';
import { SECRET_FIXTURE_GLOB_RE, SECRET_FIXTURE_LIMITS } from './policy.js';

// In `policy.ts` (a leaf), so `steps.ts` can bound `OnboardInput.secretFixtures` without a cycle.
export { SECRET_FIXTURE_GLOB_RE, SECRET_FIXTURE_LIMITS };

/** Rules that block inside a fixture path too: a key header, a live key, files secret by name. */
export const ALWAYS_BLOCK_RULES: readonly string[] = [
  'private-key',
  'payment-live-key',
  'env-file',
  'private-key-file',
  'key-store',
];

/**
 * Paths where every finding blocks, fixture or not (`matchGlob` semantics over the lower-cased
 * path, so `.ENV` and `Secrets/` count too): any `.env*` name, a `secrets` folder at any depth,
 * `*.pem` and `*.key`.
 */
export const ALWAYS_BLOCK_PATHS: readonly string[] = ['.env*', 'secrets', '*.pem', '*.key'];

/** Names a fixture glob's segments may not match, case-insensitively (each stands for one of `ALWAYS_BLOCK_PATHS`). */
const PROTECTED_NAMES: readonly string[] = ['.env', '.env.local', '.env.test', 'secrets', 'x.pem', 'x.key'];

/**
 * Words that mark test data (case-insensitive, a whole word of a segment split at anything but a
 * letter or digit): a glob that holds one is narrow enough.
 */
export const TEST_MARKERS: readonly string[] = [
  'test',
  'tests',
  'spec',
  'fixture',
  'fixtures',
  'golden',
  'mock',
  'mocks',
  'fake',
  'fakes',
  'example',
  'examples',
  'sample',
  'samples',
  'testdata',
];

/** One repo's declared fixtures, as the combined policy holds them. */
export interface SecretScanFixtures {
  fixtures: string[];
  reason: string;
}

/** A finding as the scans report it: rule, path, count (never a value). */
export interface ScanFindingLike {
  rule: string;
  path: string;
  count: number;
}

/** Fixture hits per rule (counts only), in rule order of first appearance. */
export interface FixtureHit {
  rule: string;
  count: number;
}

function normalise(glob: string): string {
  let g = glob.startsWith('./') ? glob.slice(2) : glob;
  if (g.endsWith('/')) g = g.slice(0, -1);
  return g;
}

function segmentPattern(seg: string): RegExp {
  return new RegExp(`^${seg.replace(/[.+]/g, '\\$&').replace(/\*/g, '[^/]*')}$`, 'i');
}

const hasWildcard = (seg: string): boolean => seg.includes('*');
const hasMarker = (seg: string): boolean =>
  seg
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((w) => TEST_MARKERS.includes(w));

/**
 * Why a fixture glob is refused, or null when it is allowed. Allowed only when all of these hold:
 * - the characters are `A-Za-z0-9 . _ - @ + / *`; relative; no empty, `.` or `..` segment;
 * - not only wildcards;
 * - narrow: a segment (folder or file name) holds a test marker (`TEST_MARKERS`), or the glob is a
 *   literal file path (no wildcard, the last segment has an extension), or it has at least two
 *   literal folder segments and a file name with a literal extension (`core/.build/review/*.md`);
 * - the file name is not a wildcard around one or two literal characters (`*i*`, `*_*`, `*.c`);
 * - no segment could name `.env*`, `secrets`, `*.pem` or `*.key`, case-insensitively.
 */
export function fixtureGlobProblem(glob: string): string | null {
  if (glob.length === 0) return 'the glob is empty';
  if (glob.length > SECRET_FIXTURE_LIMITS.glob)
    return `the glob is longer than ${SECRET_FIXTURE_LIMITS.glob} characters`;
  if (!SECRET_FIXTURE_GLOB_RE.test(glob)) {
    return 'the glob may hold only letters, digits, ".", "_", "-", "@", "+", "/" and "*"';
  }
  if (glob.startsWith('/')) return 'the glob is absolute; write it relative to the repo root';
  const g = normalise(glob);
  const segs = g.split('/');
  if (g.length === 0 || segs.some((s) => s === '' || s === '.' || s === '..')) {
    return 'the glob has an empty, "." or ".." segment (paths stay inside the repo)';
  }
  if (segs.every((s) => /^\*+$/.test(s))) return 'the glob is only wildcards; name the fixture folders or files';
  for (const s of segs) {
    if (s === '**') continue;
    const re = segmentPattern(s);
    const hit = PROTECTED_NAMES.find((n) => re.test(n));
    if (hit !== undefined) {
      return `the segment ${JSON.stringify(s)} could name ${JSON.stringify(hit)}: .env*, secrets, *.pem and *.key are never fixtures`;
    }
  }
  const name = segs[segs.length - 1] as string;
  const literalLength = name.replace(/\*/g, '').length;
  if (hasWildcard(name) && literalLength >= 1 && literalLength <= 2) {
    return `the file name ${JSON.stringify(name)} is a wildcard around ${literalLength} character(s); it matches too much`;
  }
  const extension = /\.[A-Za-z0-9]+$/.test(name);
  const literalFile = !segs.some(hasWildcard) && extension;
  const literalDirs = segs.slice(0, -1).filter((d) => d !== '**' && !hasWildcard(d)).length;
  const narrowFolder = literalDirs >= 2 && extension;
  if (!segs.some(hasMarker) && !literalFile && !narrowFolder) {
    return `the glob is too broad: name a test folder or file (one of ${TEST_MARKERS.join(', ')}), a literal file, or two literal folders and a literal extension`;
  }
  return null;
}

/**
 * The glob as one extended regular expression, matched against `<path>/` (the path with a
 * trailing slash): the same answer as `matchGlob(glob, path)` for every path a scan reports.
 * Valid in JavaScript and in POSIX ERE (bash `=~`). Only for a glob `fixtureGlobProblem` allows.
 */
export function fixtureGlobEre(glob: string): string {
  const g = normalise(glob);
  const seg = (s: string) => `${s.replace(/[.+]/g, '\\$&').replace(/\*/g, '[^/]*')}/`;
  if (!g.includes('/')) return `(^|/)${seg(g)}`;
  return `^${g
    .split('/')
    .map((s) => (s === '**' ? '([^/]+/)*' : seg(s)))
    .join('')}`;
}

/**
 * The file the service writes beside the onboard scripts when fixtures are declared: one
 * `fixtureGlobEre` per line. `secret-scan` reads it from its own folder; absent, every finding
 * counts as before.
 */
export const SECRET_FIXTURES_KIT_FILE = 'secret-fixtures';

/** The kit file's text for allowed globs (others are left out: they never match). */
export function secretFixturesKitText(globs: readonly string[]): string {
  return globs
    .filter((g) => fixtureGlobProblem(g) === null)
    .map((g) => `${fixtureGlobEre(g)}\n`)
    .join('');
}

/** True when a finding of `rule` at `path` blocks whatever the fixtures say (paths case-insensitively). */
export function alwaysBlocks(rule: string, path: string): boolean {
  return ALWAYS_BLOCK_RULES.includes(rule) || matchAny(ALWAYS_BLOCK_PATHS, path.toLowerCase());
}

/** True when a finding of `rule` at `path` is a fixture hit: in a declared path and not always blocking. */
export function isFixtureHit(globs: readonly string[], rule: string, path: string): boolean {
  return globs.length > 0 && !alwaysBlocks(rule, path) && inFixtures(globs, path);
}

/** True when `path` is in a declared fixture path (`matchGlob` semantics). */
export function inFixtures(globs: readonly string[], path: string): boolean {
  return globs.some((g) => fixtureGlobProblem(g) === null && matchGlob(g, path));
}

/**
 * Splits findings into those that block and those in a declared fixture path. A finding blocks
 * unless its path matches an allowed glob and neither its rule nor its path always blocks.
 */
export function splitFindings<T extends ScanFindingLike>(
  findings: readonly T[],
  globs: readonly string[],
): { blocking: T[]; fixtures: T[] } {
  const blocking: T[] = [];
  const fixtures: T[] = [];
  for (const f of findings) {
    if (isFixtureHit(globs, f.rule, f.path)) fixtures.push(f);
    else blocking.push(f);
  }
  return { blocking, fixtures };
}

/**
 * At most this many fixture-hit paths are listed in the control pull request's body, and
 * `FIXTURE_PATHS_IN_REPORT` in the onboarding report (it shares onboarding's 400-line budget); the
 * rest are counted.
 */
export const FIXTURE_PATHS_LISTED = 200;
export const FIXTURE_PATHS_IN_REPORT = 50;

/** Fixture hits summed per rule and path, in first-appearance order (paths are not secret; values never appear). */
export function fixturePathHits(fixtures: readonly ScanFindingLike[]): ScanFindingLike[] {
  const out = new Map<string, ScanFindingLike>();
  for (const f of fixtures) {
    const k = `${f.rule}\u0000${f.path}`;
    const prev = out.get(k);
    out.set(k, { rule: f.rule, path: f.path, count: (prev?.count ?? 0) + f.count });
  }
  return [...out.values()];
}

/** Fixture hits summed per rule, in first-appearance order. Counts only. */
export function fixtureHits(fixtures: readonly ScanFindingLike[]): FixtureHit[] {
  const out = new Map<string, number>();
  for (const f of fixtures) out.set(f.rule, (out.get(f.rule) ?? 0) + f.count);
  return [...out].map(([rule, count]) => ({ rule, count }));
}

/**
 * The declared fixtures for `repo` in a combined policy's `onboarding.secretScan` (keys compare
 * case-insensitively, as GitHub names do), or null when none is declared.
 */
export function secretFixturesFor(
  secretScan: Readonly<Record<string, SecretScanFixtures>> | undefined,
  repo: { owner: string; name: string },
): SecretScanFixtures | null {
  if (!secretScan) return null;
  const want = `https://github.com/${repo.owner}/${repo.name}`.toLowerCase();
  for (const [url, entry] of Object.entries(secretScan)) {
    if (url.toLowerCase() === want) return { fixtures: [...entry.fixtures], reason: entry.reason };
  }
  return null;
}
