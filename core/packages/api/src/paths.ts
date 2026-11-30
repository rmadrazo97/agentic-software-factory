// Path lists (plan §7, §13 invariants 9, 10, 12; security "never-auto-merge"; spec "always-human").
// Every path here is repo-relative with `/` separators.
//
// Glob semantics (one matcher for every list and for `dataBoundaries.deny`), as gitignore:
// - A pattern with no `/` (a trailing `/` aside) matches any one path segment at any depth;
//   a matching directory segment covers everything under it (`.env*` matches `a/.env.local`).
// - A pattern with a `/` is anchored at the repo root; `**` matches zero or more segments;
//   a pattern matching a leading directory covers everything under it (`secrets/**`, `secrets`).
// - `*` matches within one segment, `?` one character; everything else is literal. Case-sensitive.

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

export function neverAutoMergeClass(path: string): NeverAutoMergeClass | null {
  for (const [cls, patterns] of Object.entries(NEVER_AUTO_MERGE_PATHS)) {
    if (matchAny(patterns, path)) return cls as NeverAutoMergeClass;
  }
  return null;
}

/** Files whose added lines are scanned for hidden text at publish (§7 step 5): instruction and skill files. */
export function isHiddenTextScope(path: string): boolean {
  return matchAny(NEVER_AUTO_MERGE_PATHS.instruction, path) || matchAny(NEVER_AUTO_MERGE_PATHS.skill, path);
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
export function isFactoryBranch(branch: string): boolean {
  return (
    branch.startsWith(FACTORY_BRANCH_PREFIX) &&
    pathSegments(branch) !== null &&
    branch.length > FACTORY_BRANCH_PREFIX.length
  );
}

/** The commit status the service sets from the review brief (§6). */
export const VERIFY_STATUS_CONTEXT = 'factory/verify';
/** Commit trailers on every factory commit (§7 step 6). No agent text in trailers. */
export const TRAILER_REFS = 'Refs';
export const TRAILER_RUN = 'Run';

/** The three `.factory/` files v0.1 reads at the control repo's protected head (§9). */
export const FACTORY_FILES = ['.factory/factory.yaml', '.factory/policies/local.yaml', '.factory/models.yaml'] as const;
