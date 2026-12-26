// Path lists (plan §7, §13 invariants 9, 10, 12; security "never-auto-merge"; spec "always-human").
// Every path here is repo-relative with `/` separators.
//
// Glob semantics (one matcher for every list and for `dataBoundaries.deny`), as gitignore:
// - A pattern with no `/` (a trailing `/` aside) matches any one path segment at any depth;
//   a matching directory segment covers everything under it (`.env*` matches `a/.env.local`).
// - A pattern with a `/` is anchored at the repo root; `**` matches zero or more segments;
//   a pattern matching a leading directory covers everything under it (`secrets/**`, `secrets`).
// - `*` matches within one segment, `?` one character; everything else is literal. Case-sensitive.
//   (Exception: `takeoverClass` below matches folded paths, because the owner's disk may not be.)

import { isCalendarDate } from './auto-accept.js';
import { BIDI_CODE_POINTS, INVISIBLE_CODE_POINTS } from './hidden-text.js';
import { WORK_ITEM_KEY_RE, WORK_ITEM_KEY_SOURCE } from './ids.js';
import type { StepKind } from './steps.js';

/** Refuses empty, absolute, `.`/`..` and backslash paths; returns segments or null. */
export function pathSegments(path: string): string[] | null {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null;
  const segs = path.split('/');
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs.length === 0) return null;
  for (const s of segs) if (s === '' || s === '.' || s === '..') return null;
  return segs;
}

const segmentCache = new Map<string, RegExp>();
function segmentRegex(seg: string): RegExp {
  let re = segmentCache.get(seg);
  if (!re) {
    const body = seg
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]');
    re = new RegExp(`^${body}$`);
    segmentCache.set(seg, re);
  }
  return re;
}

function matchFrom(pat: readonly string[], pi: number, path: readonly string[], si: number): boolean {
  if (pi === pat.length) return true; // a matched leading directory covers its contents
  const p = pat[pi] as string;
  if (p === '**') return matchFrom(pat, pi + 1, path, si) || (si < path.length && matchFrom(pat, pi, path, si + 1));
  if (si === path.length) return false;
  return segmentRegex(p).test(path[si] as string) && matchFrom(pat, pi + 1, path, si + 1);
}

/** True when `path` matches `pattern` (see the semantics above). An unsafe path never matches. */
export function matchGlob(pattern: string, path: string): boolean {
  const segs = pathSegments(path);
  if (!segs) return false;
  let pat = pattern.startsWith('./') ? pattern.slice(2) : pattern;
  if (pat.startsWith('/')) pat = pat.slice(1);
  if (pat.endsWith('/')) pat = pat.slice(0, -1);
  if (pat.length === 0) return false;
  if (!pat.includes('/')) return segs.some((s) => segmentRegex(pat).test(s));
  return matchFrom(pat.split('/'), 0, segs, 0);
}

export function matchAny(patterns: readonly string[], path: string): boolean {
  return patterns.some((p) => matchGlob(p, path));
}

// ---- forbidden paths (§7 step 4; decision D13) ----

/**
 * A step whose change touches one of these fails with `forbidden-path`; no pull request is opened
 * or updated. `denied` is the Policy's `dataBoundaries.deny`, passed in by the caller.
 */
export const FORBIDDEN_PATHS = {
  'harness-config': ['.claude', '.mcp.json'],
  'factory-config': ['.factory'],
  'forge-config': ['.github'],
  codeowners: ['CODEOWNERS'],
  submodules: ['.gitmodules'],
  'nested-git': ['.git'],
} as const satisfies Record<string, readonly string[]>;
export type ForbiddenClass = keyof typeof FORBIDDEN_PATHS | 'denied';
export const FORBIDDEN_CLASSES: readonly ForbiddenClass[] = [
  'denied',
  ...(Object.keys(FORBIDDEN_PATHS) as (keyof typeof FORBIDDEN_PATHS)[]),
];

/**
 * The forbidden class a changed path falls in, or null. An unsafe path (absolute, `..`) is
 * reported as `nested-git`'s sibling: callers must refuse it before asking (tar parsing does).
 */
export function forbiddenClass(path: string, deny: readonly string[]): ForbiddenClass | null {
  if (matchAny(deny, path)) return 'denied';
  for (const [cls, patterns] of Object.entries(FORBIDDEN_PATHS)) {
    if (matchAny(patterns, path)) return cls as ForbiddenClass;
  }
  return null;
}

// ---- always-human paths (spec; identity 6) ----

/** No agent credential may approve or merge a change to these; v0.1 refuses them outright (above). */
export const ALWAYS_HUMAN_PATHS = ['.factory/**', '.github/**', 'CODEOWNERS'] as const;

// ---- never-auto-merge paths (security 3; invariant 12) ----

/**
 * One built-in list. A pull request touching any of these gets full review (tier reason
 * `never-auto-merge-path`). No file can remove an entry. Dependency manifests and lockfiles
 * would auto-merge only on `dependency-update`/`security-update` triggers, which v0.1 lacks.
 */
export const NEVER_AUTO_MERGE_PATHS = {
  instruction: ['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.md', 'CLAUDE.local.md', 'context/**'],
  skill: ['skills/**', '.agents', 'SKILL.md'],
  'harness-config': [
    '.claude',
    '.mcp.json',
    '.codex',
    '.opencode',
    'opencode.json',
    'opencode.jsonc',
    '.gemini',
    '.cursor',
  ],
  'sandbox-definition': [
    'devcontainer.json',
    '.devcontainer.json',
    '.devcontainer',
    'Dockerfile',
    'Dockerfile.*',
    '*.Dockerfile',
    '*.dockerfile',
    'Containerfile',
    'Containerfile.*',
    'compose.yml',
    'compose.yaml',
    'compose.*.yml',
    'compose.*.yaml',
    'docker-compose.yml',
    'docker-compose.yaml',
    'docker-compose.*.yml',
    'docker-compose.*.yaml',
  ],
  'package-manager-config': [
    '.npmrc',
    '.yarnrc',
    '.yarnrc.yml',
    '.pnpmfile.cjs',
    '.pnpmfile.mjs',
    'pnpm-workspace.yaml',
    'bunfig.toml',
    '.bunfig.toml',
    'pip.conf',
    'pip.ini',
    '.pypirc',
    'uv.toml',
    'poetry.toml',
    '.cargo',
    '.gemrc',
    '.bundle',
    'nuget.config',
    'NuGet.Config',
    '.mvn',
    'gradle.properties',
    '.tool-versions',
    '.nvmrc',
    '.node-version',
    '.python-version',
  ],
  'dependency-manifest': [
    'package.json',
    'package-lock.json',
    'npm-shrinkwrap.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
    'requirements*.txt',
    'constraints*.txt',
    'pyproject.toml',
    'setup.py',
    'setup.cfg',
    'poetry.lock',
    'uv.lock',
    'Pipfile',
    'Pipfile.lock',
    'go.mod',
    'go.sum',
    'go.work',
    'Cargo.toml',
    'Cargo.lock',
    'Gemfile',
    'Gemfile.lock',
    '*.gemspec',
    'composer.json',
    'composer.lock',
    'pom.xml',
    'build.gradle',
    'build.gradle.kts',
    'settings.gradle',
    'settings.gradle.kts',
    'gradle.lockfile',
    '*.csproj',
    'packages.lock.json',
    'Directory.Packages.props',
    'mix.exs',
    'mix.lock',
    'Package.swift',
    'Package.resolved',
    'Podfile',
    'Podfile.lock',
  ],
} as const satisfies Record<string, readonly string[]>;
export type NeverAutoMergeClass = keyof typeof NEVER_AUTO_MERGE_PATHS;

// ---- autonomy AU-6: the path class `check-config` ----

/**
 * AU-6: files that configure a check rather than the product: toolchain pins, CI scripts and
 * pipelines, lint, format, type-check and test-runner config. A change to one is a flag (full
 * review; never auto-merged), not a refusal: a fix may need one, but only a person accepts it.
 * Matched with `matchAny` (gitignore semantics; a pattern with no `/` matches at any depth).
 * Not part of `NEVER_AUTO_MERGE_PATHS`: the launcher's takeover check does not read this list.
 */
export const CHECK_CONFIG_PATHS: readonly string[] = [
  // toolchain pins
  'rust-toolchain',
  'rust-toolchain.toml',
  '.tool-versions',
  '.nvmrc',
  '.node-version',
  '.python-version',
  '.ruby-version',
  '.go-version',
  '.java-version',
  '.sdkmanrc',
  'global.json',
  // CI pipelines and the scripts they call
  '.github',
  '.gitlab-ci.yml',
  '.circleci',
  '.buildkite',
  'azure-pipelines.yml',
  'Jenkinsfile',
  '.travis.yml',
  'bitbucket-pipelines.yml',
  '.woodpecker.yml',
  '.drone.yml',
  'ci',
  '.ci',
  'scripts/ci*',
  'scripts/check*',
  'scripts/lint*',
  'scripts/test*',
  '.pre-commit-config.yaml',
  '.husky',
  'lefthook.yml',
  // lint, format and type-check config
  'clippy.toml',
  '.clippy.toml',
  'rustfmt.toml',
  '.rustfmt.toml',
  'deny.toml',
  '.cargo',
  'biome.json',
  'biome.jsonc',
  '.eslintrc',
  '.eslintrc.*',
  'eslint.config.*',
  '.eslintignore',
  '.prettierrc',
  '.prettierrc.*',
  'prettier.config.*',
  '.stylelintrc*',
  'tsconfig*.json',
  'jsconfig*.json',
  '.flake8',
  'ruff.toml',
  '.ruff.toml',
  'mypy.ini',
  '.mypy.ini',
  'pyrightconfig.json',
  '.pylintrc',
  'pylintrc',
  'setup.cfg',
  'tox.ini',
  'pytest.ini',
  'conftest.py',
  '.golangci.yml',
  '.golangci.yaml',
  '.golangci.toml',
  '.rubocop.yml',
  '.swiftlint.yml',
  'detekt.yml',
  'checkstyle.xml',
  '.editorconfig',
  '.dependency-cruiser.*',
  '.depcruise*',
  // test runners and coverage gates
  'jest.config.*',
  'vitest.config.*',
  'vitest.workspace.*',
  'karma.conf.*',
  'playwright.config.*',
  'cypress.config.*',
  '.mocharc*',
  'phpunit.xml',
  'phpunit.xml.dist',
  '.coveragerc',
  'codecov.yml',
  '.codecov.yml',
  'nextest.toml',
  'Makefile',
  'justfile',
  'Justfile',
  'Taskfile.yml',
  // AU fixes S-M2: more runner, snapshot, scanner and monorepo-task config, and the test and verify
  // scripts (anchored, as `scripts/ci*`: matched at the repo root and at the app root).
  'vite.config.*',
  '__snapshots__',
  '*.snap',
  '.shellcheckrc',
  '.trivyignore',
  '.gitleaks*',
  '.semgrep*',
  '.prettierignore',
  'turbo.json',
  'nx.json',
  'scripts/*test*',
  'scripts/*verify*',
  'bin/test',
  // Says which files git shows as text: every check and every review that reads a diff depends on it.
  '.gitattributes',
] as const;

/**
 * Assets a change may hold as binary: pictures, fonts, sound, film and PDF. Any other file whose
 * diff git leaves out (`Binary files … differ`) hides its content from the review agent and from
 * the scan of the diff, so it is a `hidden-content` hit (`gates/check-weakening.ts`). Formats that
 * can hold code (archives, `.wasm`, `.jar`, libraries) are left out on purpose.
 */
const BINARY_ASSET_RE =
  /\.(?:png|jpe?g|gif|webp|avif|heic|bmp|ico|icns|tiff?|psd|woff2?|ttf|otf|eot|mp3|m4a|wav|ogg|flac|mp4|m4v|mov|webm|pdf)$/i;

/** Whether a changed path is an asset that git is expected to show as binary. */
export function isBinaryAssetPath(path: string): boolean {
  return BINARY_ASSET_RE.test(path);
}

/**
 * AU fixes S-M2: `pyproject.toml` is `check-config` only where a change falls in one of its check
 * tables (`PYPROJECT_CHECK_TABLE_RE`); the scan reads the diff for that (`gates/check-weakening.ts`).
 */
export const PYPROJECT_PATH = 'pyproject.toml';

/** AU-6: whether a changed path is in the `check-config` class (`CHECK_CONFIG_PATHS`). */
export function isCheckConfigPath(path: string): boolean {
  return matchAny(CHECK_CONFIG_PATHS, path);
}
// ---- end AU-6 ----

/**
 * v0.5 §3.6: dependency manifests and lockfiles, which the auto-merge report always blocks
 * (`dependency-manifest`): security lets them auto-merge only on the `dependency-update` and
 * `security-update` triggers, and no such trigger exists yet.
 *
 * Reconciled with v0.1 (V5-0, request ahead-v05-health §2): the plan says v0.1's never-auto-merge
 * list leaves manifests out; the list as built holds them (`dependency-manifest` above), so a
 * manifest change is already `full-review` by the tier. This is the very same array, so the two
 * cannot drift, and the blocker is reported whatever the tier says: it still holds if a later rung
 * moves manifests out of the never-auto-merge list for the update triggers.
 */
export const DEPENDENCY_MANIFEST_PATHS: readonly string[] = NEVER_AUTO_MERGE_PATHS['dependency-manifest'];

export function neverAutoMergeClass(path: string): NeverAutoMergeClass | null {
  for (const [cls, patterns] of Object.entries(NEVER_AUTO_MERGE_PATHS)) {
    if (matchAny(patterns, path)) return cls as NeverAutoMergeClass;
  }
  return null;
}

/**
 * v0.3 §3.1 step 5: specs a `spec` step publishes. They are read by later steps of the run (and by
 * the person), so their added lines are scanned for hidden text like instruction files.
 */
export const SPEC_PATHS = ['specs/**'] as const;

/**
 * `<app root>/context/**` of each app root (repo-relative; `''` is the repo root, whose `context/**`
 * the instruction class already names). A `context/` folder anywhere else is no instruction folder.
 */
export function appContextPaths(appRoots: readonly string[]): string[] {
  return appRoots
    .map((raw) => raw.replace(/\/+$/u, ''))
    .filter((root) => root !== '' && pathSegments(root) !== null)
    .map((root) => `${root}/context/**`);
}

/**
 * Files whose added lines are scanned for hidden text at publish (§7 step 5): instruction and
 * skill files (each app root's `context/**` too), and (v0.3) `specs/**`.
 */
export function isHiddenTextScope(path: string, appRoots: readonly string[] = []): boolean {
  return (
    matchAny(NEVER_AUTO_MERGE_PATHS.instruction, path) ||
    matchAny(NEVER_AUTO_MERGE_PATHS.skill, path) ||
    matchAny(SPEC_PATHS, path) ||
    matchAny(appContextPaths(appRoots), path)
  );
}

// ---- write scopes (v0.3 §3.1 step 5, §3.4 step 3; invariant 9 extended) ----

/**
 * The context seed an `onboard` step may add beside `AGENTS.md`: the first notes of the context
 * management system, at the repo root. Each file is new (an existing one is never changed or
 * removed) and at most `STEP_LIMITS.contextSeedLinesMax` lines. `context/decisions/` and
 * `context/recent/` stay the service's own.
 */
export const ONBOARD_CONTEXT_SEED = ['context/product.md', 'context/terms.md'] as const;

/**
 * The only paths a step of these kinds may change (`matchGlob` semantics). Publish refuses any
 * other changed path with `forbidden-path` and opens no pull request; the forbidden classes and
 * `dataBoundaries.deny` still apply inside a scope. Kinds absent here (build, fix) are bounded by
 * the forbidden paths only; triage and verify publish nothing. v1.x (V1x design D3): `ask` and
 * `scan` have an empty scope, which refuses every path (ASK "writes nothing", TRG-4); CUR's
 * `context-review` is bounded to context files (`AGENTS.md`, `context/**`).
 */
export const STEP_WRITE_SCOPE = {
  spec: ['specs/**'],
  /** The app's `AGENTS.md` files, and its first context seed (`ONBOARD_CONTEXT_SEED`), new files only. */
  onboard: ['AGENTS.md', '**/AGENTS.md', ...ONBOARD_CONTEXT_SEED],
  ask: [],
  scan: [],
  /**
   * v1.x CUR: the one context file the guarded proposal changes is one of these. Wave 1 fix
   * (security review 7): Markdown under the repo root's `context/` only, as the curator's guard
   * (`curator/targets.ts`); an app root's `context/` joins with MAP's app roots.
   */
  'context-review': ['AGENTS.md', '**/AGENTS.md', 'context/**/*.md'],
} as const satisfies Partial<Record<StepKind, readonly string[]>>;

// ---- v1.x MAP (wave 2 wiring): the context-review scope joins app roots ----

/**
 * `context-review`'s scope in a repo whose apps have roots (`apps.<n>.path`, repo-relative, `''`
 * for the repo root): the static scope plus each root's `context/**\/*.md`. Markdown under a
 * `context/` folder anywhere else stays outside (security review 7). No roots: the static scope.
 */
export function contextReviewScope(appRoots: readonly string[]): string[] {
  const out: string[] = [...STEP_WRITE_SCOPE['context-review']];
  for (const raw of appRoots) {
    const root = raw.replace(/\/+$/u, '');
    if (root === '' || pathSegments(root) === null) continue;
    const glob = `${root}/context/**/*.md`;
    if (!out.includes(glob)) out.push(glob);
  }
  return out;
}

/** True when `path` is outside `contextReviewScope(appRoots)` (whole-path matching, as write scopes). */
export function outsideContextReviewScope(path: string, appRoots: readonly string[]): boolean {
  return !contextReviewScope(appRoots).some((g) => matchGlobWhole(g, path));
}

function matchWhole(pat: readonly string[], pi: number, path: readonly string[], si: number): boolean {
  if (pi === pat.length) return si === path.length;
  const p = pat[pi] as string;
  if (p === '**') {
    // A trailing `**` stands for the contents of a folder: at least one segment.
    if (pi === pat.length - 1) return si < path.length;
    return matchWhole(pat, pi + 1, path, si) || (si < path.length && matchWhole(pat, pi, path, si + 1));
  }
  if (si === path.length) return false;
  return segmentRegex(p).test(path[si] as string) && matchWhole(pat, pi + 1, path, si + 1);
}

/**
 * Like `matchGlob`, but the pattern must name the file itself, never a folder it sits in: a
 * pattern with no `/` matches the last segment only, and a pattern with a `/` must match the
 * whole path. So the onboard scope covers `a/AGENTS.md` but not `AGENTS.md/run.sh` (a folder
 * named like an allowed file). Used for write scopes, where a
 * leading-folder match would let a step write anything under that folder.
 */
export function matchGlobWhole(pattern: string, path: string): boolean {
  const segs = pathSegments(path);
  if (!segs) return false;
  let pat = pattern.startsWith('./') ? pattern.slice(2) : pattern;
  if (pat.startsWith('/')) pat = pat.slice(1);
  if (pat.length === 0 || pat.endsWith('/')) return false;
  if (!pat.includes('/')) return segmentRegex(pat).test(segs[segs.length - 1] as string);
  return matchWhole(pat.split('/'), 0, segs, 0);
}

/**
 * True when `kind` has a write scope and `path` is outside it (publish refuses `forbidden-path`).
 * Matched with `matchGlobWhole`. Publish may narrow `spec` further to the run's own
 * `specDir(key)`; it never widens a scope.
 */
export function outsideWriteScope(kind: StepKind, path: string): boolean {
  const scope = (STEP_WRITE_SCOPE as Partial<Record<StepKind, readonly string[]>>)[kind];
  return scope !== undefined && !scope.some((p) => matchGlobWhole(p, path));
}

/** `specs/<key>`: where a `spec` step writes (`SpecInput.specDir`). */
export function specDir(key: string): string {
  return `specs/${key}`;
}
/** Route Spec: `specs/<key>/SPEC.md` *(ours)*, the pull request's first commit. */
export function specPath(key: string): string {
  return `${specDir(key)}/SPEC.md`;
}
/** Route Program: `specs/<key>/<n>-<slug>.md`, `n` from 1; `slug` lower-case `[a-z0-9-]`, 1 to 40. */
export function programSpecPath(key: string, n: number, slug: string): string {
  if (!Number.isInteger(n) || n < 1) throw new Error('program spec number must be a positive integer');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) throw new Error('program spec slug must be [a-z0-9-]');
  return `${specDir(key)}/${n}-${slug}.md`;
}

// ---- the notes the service writes ----

/** `context/<folder>/` under an app's root (repo-relative; `''` is the repo root), with its last `/`. */
function noteDir(folder: 'decisions' | 'recent', appRoot: string): string {
  const root = appRoot.replace(/\/+$/u, '');
  if (root !== '' && pathSegments(root) === null) throw new Error('an app root must be a repo-relative path');
  return `${root === '' ? '' : `${root}/`}context/${folder}/`;
}

function noteKey(key: string): string {
  if (!WORK_ITEM_KEY_RE.test(key)) throw new Error('a note is named by a work item key');
  return key;
}

/** `context/decisions/<key>-<n>.md`: an answer the owner asked to remember, `n` from 1. */
export function decisionNotePath(key: string, n: number, appRoot = ''): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('a decision note number must be a positive integer');
  return `${noteDir('decisions', appRoot)}${noteKey(key)}-${n}.md`;
}

/** `context/recent/<date>-<key>.md`: what the owner answered on `date` (`YYYY-MM-DD`, the accept's day in UTC). */
export function recentNotePath(date: string, key: string, appRoot = ''): string {
  if (!isCalendarDate(date)) throw new Error('a recent note is named by a date, YYYY-MM-DD');
  return `${noteDir('recent', appRoot)}${date}-${noteKey(key)}.md`;
}

const RECENT_NOTE_NAME = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})-(${WORK_ITEM_KEY_SOURCE})\\.md$`);

/** The date and key in a path `recentNotePath` made for that root; null for any other path. */
export function parseRecentNotePath(path: string, appRoot = ''): { date: string; key: string } | null {
  const dir = noteDir('recent', appRoot);
  if (!path.startsWith(dir)) return null;
  const [, date, key] = RECENT_NOTE_NAME.exec(path.slice(dir.length)) ?? [];
  return date !== undefined && key !== undefined && isCalendarDate(date) ? { date, key } : null;
}

/**
 * One path segment folded as publish folds a changed path's: compatibility forms, invisible code
 * points, case, and the dots and spaces at the end that some file systems drop. The service's
 * `publish/fold.test.ts` holds the two together.
 */
function foldNoteSegment(segment: string): string {
  const s = segment.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  const folded = s.toUpperCase().toLowerCase().normalize('NFKC');
  return folded.replace(/[. ]+$/u, '') || folded;
}

const DECISION_NOTE_NAME_FOLDED = new RegExp(`^${WORK_ITEM_KEY_SOURCE}-[1-9][0-9]*\\.md$`, 'i');

/**
 * True for a name only the service may add, change or delete: `context/decisions/<key>-<n>.md`, and
 * `context/recent` with everything in it, at the repo root and at each app root. Folded, so a case or
 * Unicode variant counts, and so does anything inside a folder of such a name. People's own decision
 * notes (`context/decisions/0001-a-title.md`) are not reserved. `appRoots` is every app root of the
 * repo (`[]`: none but the repo root), and has no default, so a caller cannot forget them.
 */
export function isReservedNotePath(path: string, appRoots: readonly string[]): boolean {
  return contextParts(path, appRoots).some(
    ([folder, name]) => folder === 'recent' || (folder === 'decisions' && DECISION_NOTE_NAME_FOLDED.test(name ?? '')),
  );
}

/**
 * True for `context/recent` and everything in it, at the repo root and at each app root, folded as in
 * `isReservedNotePath`: what was answered lately is a hint for a planning step, never a fact to quote.
 */
export function isRecentNotePath(path: string, appRoots: readonly string[]): boolean {
  return contextParts(path, appRoots).some(([folder]) => folder === 'recent');
}

/** The folded segments after `context/`, for the repo root and each app root whose `context/` holds `path`. */
function contextParts(path: string, appRoots: readonly string[]): string[][] {
  const segs = path.split('/').map(foldNoteSegment);
  return ['', ...appRoots].flatMap((raw) => {
    const root = raw.split('/').filter((s) => s !== '');
    if (!root.every((s, i) => segs[i] === foldNoteSegment(s))) return [];
    return segs[root.length] === 'context' ? [segs.slice(root.length + 1)] : [];
  });
}

// ---- takeover check (v0.2 §3.6, invariant 18) ----

/** What a changed path of a run branch is, for the launcher's takeover check. */
export type TakeoverClass = NeverAutoMergeClass | 'always-human' | ForbiddenClass;
/** A hit's class: a path class, or `fold-collision` (two changed paths that fold to one name). */
export type TakeoverHitClass = TakeoverClass | 'fold-collision';

/** git's mode of a gitlink (a submodule commit) in `git diff --raw`. */
export const GITLINK_MODE = '160000';

function inCodePointRanges(cp: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [a, b] of ranges) if (cp >= a && cp <= b) return true;
  return false;
}

/**
 * True when `path` holds a code point that does not show as itself: bidirectional controls,
 * invisible and zero-width characters (`hidden-text.ts`), any other default-ignorable code
 * point except U+FE0F (emoji presentation), and C0/C1 controls. Such a name can pass for another file on screen or on disk.
 */
export function hasHiddenPathCodePoint(path: string): boolean {
  for (const ch of path) {
    const cp = ch.codePointAt(0) as number;
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true;
    if (inCodePointRanges(cp, BIDI_CODE_POINTS) || inCodePointRanges(cp, INVISIBLE_CODE_POINTS)) return true;
    // U+FE0F (emoji presentation) is allowed, as in `findHiddenText`.
    if (cp !== 0xfe0f && /\p{Default_Ignorable_Code_Point}/u.test(ch)) return true;
  }
  return false;
}

/**
 * The folded forms of a path the takeover check matches: NFC then lower case (macOS file systems
 * ignore case and normalisation, so `.Claude/settings.json` and `agents.md` load as the real
 * names), and NFKC then lower case (compatibility forms such as fullwidth letters; wider than
 * any one file system, which is the safe direction). Null for a path git never emits (empty,
 * absolute, an empty, `.` or `..` segment): the caller treats it as a hit.
 */
export function takeoverFoldedPaths(path: string): string[] | null {
  if (path.length === 0 || path.startsWith('/') || path.endsWith('/')) return null;
  const out = new Set<string>();
  for (const form of ['NFC', 'NFKC'] as const) {
    const folded = path.normalize(form).toLowerCase();
    const segs = folded.split('/');
    if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
    out.add(folded);
  }
  return [...out];
}

/** `matchGlob`'s semantics over an already folded path (split on `/` only; `\` is a name byte). */
function matchFoldedGlob(pattern: string, foldedPath: string): boolean {
  let pat = pattern.toLowerCase();
  if (pat.startsWith('./')) pat = pat.slice(2);
  if (pat.startsWith('/')) pat = pat.slice(1);
  if (pat.endsWith('/')) pat = pat.slice(0, -1);
  if (pat.length === 0) return false;
  const segs = foldedPath.split('/');
  if (!pat.includes('/')) return segs.some((s) => segmentRegex(pat).test(s));
  return matchFrom(pat.split('/'), 0, segs, 0);
}

function matchAnyFoldedGlob(patterns: readonly string[], foldedPaths: readonly string[]): boolean {
  return patterns.some((p) => foldedPaths.some((f) => matchFoldedGlob(p, f)));
}

/**
 * The takeover class of one changed path (v0.2 §3.6 step 3), or null when it is ordinary. The
 * lists are this file's (security's never-auto-merge list, all six classes; the always-human
 * paths; the forbidden classes, `.gitmodules` and nested `.git` included); the launcher holds
 * none. Matching is folded (`takeoverFoldedPaths`) against the lower-cased lists, so a case or
 * normalisation variant hits. Checked in that order, so a path in two lists reports the first.
 * A path holding a hidden code point (`hasHiddenPathCodePoint`), or one git never emits, is a
 * hit of class `instruction`: it may pass for an instruction file. `denied` is never returned
 * (the launcher has no Policy). `matchGlob`, `forbiddenClass` and `neverAutoMergeClass` are
 * unchanged and stay case-sensitive. `appRoots`: the repo's app roots, whose `context/**` is of class
 * `instruction` as the repo root's is.
 */
export function takeoverClass(path: string, appRoots: readonly string[] = []): TakeoverClass | null {
  if (hasHiddenPathCodePoint(path)) return 'instruction';
  const folded = takeoverFoldedPaths(path);
  if (!folded) return 'instruction';
  const contexts = appContextPaths(appRoots).map((p) => p.normalize('NFC'));
  if (matchAnyFoldedGlob(contexts, folded)) return 'instruction';
  for (const [cls, patterns] of Object.entries(NEVER_AUTO_MERGE_PATHS)) {
    if (matchAnyFoldedGlob(patterns, folded)) return cls as NeverAutoMergeClass;
  }
  if (matchAnyFoldedGlob(ALWAYS_HUMAN_PATHS, folded)) return 'always-human';
  for (const [cls, patterns] of Object.entries(FORBIDDEN_PATHS)) {
    if (matchAnyFoldedGlob(patterns, folded)) return cls as ForbiddenClass;
  }
  return null;
}

/** One entry of `git diff --raw --no-renames --no-abbrev -z <base> <commit>`: path and both modes. */
export interface TakeoverDiffEntry {
  path: string;
  /** Six octal digits as git prints them; `000000` for an added path. */
  oldMode: string;
  /** Six octal digits as git prints them; `000000` for a deleted path. */
  newMode: string;
}

export interface TakeoverHit {
  path: string;
  class: TakeoverHitClass;
}

/**
 * Every hit of a run branch's diff (v0.2 §3.6 step 3), one per path, in input order. A path hits
 * when it is a gitlink on either side (mode `160000`: class `submodules`), when `takeoverClass`
 * classes it, or when another changed path folds to the same name (both hit, class
 * `fold-collision`, unless they have a class of their own). Empty means the commit may be opened.
 */
export function takeoverHits(entries: readonly TakeoverDiffEntry[], appRoots: readonly string[] = []): TakeoverHit[] {
  const byFold = new Map<string, Set<string>>();
  for (const e of entries) {
    for (const f of takeoverFoldedPaths(e.path) ?? []) {
      const set = byFold.get(f) ?? new Set<string>();
      set.add(e.path);
      byFold.set(f, set);
    }
  }
  const hits: TakeoverHit[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.path)) continue;
    seen.add(e.path);
    let cls: TakeoverHitClass | null =
      e.oldMode === GITLINK_MODE || e.newMode === GITLINK_MODE ? 'submodules' : takeoverClass(e.path, appRoots);
    if (!cls) {
      const folds = takeoverFoldedPaths(e.path) ?? [];
      if (folds.some((f) => (byFold.get(f)?.size ?? 0) > 1)) cls = 'fold-collision';
    }
    if (cls) hits.push({ path: e.path, class: cls });
  }
  return hits;
}

/** Private local ref prefix the launcher fetches a run branch into (never a `factory/**` branch). */
export const TAKEOVER_REF_PREFIX = 'refs/asf/takeover/';
export function takeoverRef(key: string): string {
  return `${TAKEOVER_REF_PREFIX}${key}`;
}

// ---- branches, statuses, trailers ----

/** The only prefix the App may push to (ruleset 2; `Forge.push`). */
export const FACTORY_BRANCH_PREFIX = 'factory/';
/** Attended sessions (`factory start`); never pushed by the service. */
export const SESSION_BRANCH_PREFIX = 'session/';
/** `factory/<key>-<run id>` (§3). */
export function factoryBranch(key: string, runId: string): string {
  return `${FACTORY_BRANCH_PREFIX}${key}-${runId}`;
}
export function sessionBranch(key: string): string {
  return `${SESSION_BRANCH_PREFIX}${key}`;
}
/**
 * v0.3 §3.4 step 4: `factory/<key>-<run id>-control`, the branch of the control-repo pull request
 * the service writes for an onboarding run (the `apps.<name>` entry, its triggers, the report).
 */
export function controlBranch(key: string, runId: string): string {
  return `${factoryBranch(key, runId)}-control`;
}
/**
 * The item key of an attended session branch: `session/<key>` exactly, with `<key>` a work-item
 * key (`<prefix>-<n>`, v0.8); null for anything else (`session/ASF-1/x`, `session/asf-1`, `session/`).
 * Rule 3.1 of v0.2: only this branch maps a pull request to an item.
 */
export function sessionKeyOfBranch(branch: string): string | null {
  if (!branch.startsWith(SESSION_BRANCH_PREFIX)) return null;
  const key = branch.slice(SESSION_BRANCH_PREFIX.length);
  return WORK_ITEM_KEY_RE.test(key) ? key : null;
}
export function isFactoryBranch(branch: string): boolean {
  return (
    branch.startsWith(FACTORY_BRANCH_PREFIX) &&
    pathSegments(branch) !== null &&
    branch.length > FACTORY_BRANCH_PREFIX.length
  );
}

/** The commit status the service sets from the review brief (§6). */
export const VERIFY_STATUS_CONTEXT = 'factory/verify';
/**
 * The commit status the service sets on a ready `session` pull request head (v0.2 §3.2):
 * `success` "in review" or `pending` "waiting for a review slot, n ahead". No ruleset requires it.
 */
export const REVIEW_SLOT_STATUS_CONTEXT = 'factory/review-slot';
/**
 * Status contexts the service writes itself. Its own check maths (session row states, the review
 * brief's checks, the tier) ignores every context with this prefix (v0.2 §3.2 step 4).
 */
export const FACTORY_STATUS_PREFIX = 'factory/';
export function isFactoryStatusContext(context: string): boolean {
  return context.startsWith(FACTORY_STATUS_PREFIX);
}
/** Commit trailers on every factory commit (§7 step 6). No agent text in trailers. */
export const TRAILER_REFS = 'Refs';
export const TRAILER_RUN = 'Run';

/**
 * The `.factory/` files the service reads at the control repo's protected head (§9). v0.3 §3.5:
 * also `.factory/factory.lock`, which the resolve layer checks against `factory.yaml`.
 */
export const FACTORY_FILES = [
  '.factory/factory.yaml',
  '.factory/policies/local.yaml',
  '.factory/models.yaml',
  '.factory/factory.lock',
] as const;
/** v0.3 §3.5: the lock file (also in `FACTORY_FILES`). Generated, committed, never hand-edited. */
export const FACTORY_LOCK_FILE = '.factory/factory.lock';

/**
 * v0.3 §3.4 step 4: the report the service writes into the control-repo pull request, one per
 * onboarded app (so a second onboarding never overwrites the first).
 */
export function onboardingReportPath(app: string): string {
  return `.factory/onboarding/${app}/onboarding-report.md`;
}

// ---- packs (v0.3 §3.5) ----

/**
 * The built-in `packs.allow` default: official packs only. A local policy line allows a mirror
 * (e.g. the owner's private repo until `asf-packs` exists, §13 call 5). Pack policies cannot
 * widen it (intersect).
 */
export const OFFICIAL_PACK_PREFIX = 'https://github.com/asf-packs/';
