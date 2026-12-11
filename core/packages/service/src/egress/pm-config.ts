// The sandbox's package-manager config and the cooldown exception (plan-v0.8-security §3, §4, VS-3;
// security README "Security fast lane"; spike FL-1; decision 76; inv-86). Pure: facts in, files and
// verdicts out. The run worker writes the files with `Sandbox.putFiles` before a step, writes
// `runs.cooldown_version` first (`setCooldownVersion`), and runs `checkLockfile` on the step's
// exported lockfiles.
//
// - Every sandbox gets Supply chain's user-level defaults: a 7-day minimum release age and install
//   scripts off, for pnpm, npm and uv.
// - One exception, only on an `sre` run of a `security-update` item: exactly the advisory's named
//   fixed version (the lowest reviewed fix above the installed one), never with a `MAL-` record on
//   it, and only where the manager can name one exact version from a user file. FL-1: pnpm can
//   (`minimum-release-age-exclude[]=<pkg>@<version>`); npm and uv exempt only a whole package, so
//   they get none (the fix waits 7 days, or a person installs it).
// - User files are defaults, not enforcement: a project file, a flag, a variable or a lockfile
//   overrides each of them (FL-1). The step environment (`packageManagerEnv`) outranks a project
//   `.npmrc` and `[tool.uv]`, and `INSTALL_PLAN` runs no install-time code before the check. The
//   control is `checkLockfile`, which reads the lockfile, never the config: every version the run
//   added is the public registry's own artifact with a hash and 7 days old or exactly the excepted
//   one, a version already on the protected branch keeps its source and hash, no denied version is
//   locked, and the excepted version is the one resolved.
import { posix } from 'node:path';
import { type AdvisoryEcosystem, PACKAGE_TOKEN_RE, type SreWakeup, SreWakeupSchema } from '@asf/api';
import { parseAllDocuments } from 'yaml';

/** The managers whose user-level files the service writes (FL-1's three). */
export const PACKAGE_MANAGERS = ['pnpm', 'npm', 'uv'] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** Supply chain's minimum release age. */
export const RELEASE_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * FL-1 (2026-12-01; pnpm 10.28, npm 11.19, uv 0.11): whether a user-level file can exempt exactly
 * one version from the release age. Re-run FL-1 before changing a row (pnpm 11 moves its settings).
 */
export const EXACT_VERSION_EXCEPTION: Readonly<Record<PackageManager, boolean>> = {
  pnpm: true,
  npm: false,
  uv: false,
};

/** Each manager's ecosystem (`ADVISORY_ECOSYSTEMS`). */
export const MANAGER_ECOSYSTEM: Readonly<Record<PackageManager, AdvisoryEcosystem>> = {
  pnpm: 'npm',
  npm: 'npm',
  uv: 'pip',
};

/** Lockfile base names (from `LOCKFILE_TABLE`) and the manager that writes each. */
export const MANAGER_LOCKFILES: Readonly<Record<string, PackageManager>> = {
  'pnpm-lock.yaml': 'pnpm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'uv.lock': 'uv',
};

/** The manager of a lockfile path, by its base name in the fixed table; null for any other file. */
export function managerOfLockfile(path: string): PackageManager | null {
  if (typeof path !== 'string') return null;
  const base = posix.basename(path);
  return Object.hasOwn(MANAGER_LOCKFILES, base) ? (MANAGER_LOCKFILES[base] ?? null) : null;
}

// ---- the exception ----

/** The one version a run's files except: always pnpm (FL-1), always the advisory's named fix. */
export interface CooldownException {
  manager: 'pnpm';
  package: string;
  version: string;
}

/** Why a run gets no exception (one code; the brief says so, and the run mitigates or stops). */
export const COOLDOWN_REFUSALS = [
  'not-security-run',
  'private-item',
  'malicious',
  'no-fields',
  'no-fixed-version',
  'same-version',
  'no-manager',
  'ecosystem-mismatch',
  'manager-cannot-except',
  'mal-unknown',
  'mal-on-fixed',
] as const;
export type CooldownRefusal = (typeof COOLDOWN_REFUSALS)[number];

/** The facts the service read for one run. Nothing here comes from the run or its sandbox. */
export interface CooldownFacts {
  run: { trigger: string; lane: string; agent: string };
  /** The run's item as stored: a `MAL-` finding's item is `private`. */
  item: { private: boolean; eventKind?: string | null };
  /** The item's fixed fields (the `event.item_opened` wake-up); null when none could be read. */
  wakeup: SreWakeup | null;
  /** The manager of the lockfile that locks the package (from the fixed table); null: none found. */
  manager: PackageManager | null;
  /**
   * OSV's answer for a `MAL-` record on exactly the fixed version, read just before: `false` none,
   * `true` one, `null` unknown (OSV down or refused). Unknown gives no exception.
   */
  malOnFixed: boolean | null;
}

/** The `sre` agent, as the event runs name it (`events/poll.ts`). */
export const SRE_AGENT_NAME = 'core:sre';

export type CooldownDecision = { ok: true; exception: CooldownException } | { ok: false; reason: CooldownRefusal };

/**
 * Whether a run's files except one version, and which (inv-86). Fails closed: any fact missing,
 * unreadable or off-shape gives no exception.
 */
export function cooldownException(f: CooldownFacts): CooldownDecision {
  const no = (reason: CooldownRefusal): CooldownDecision => ({ ok: false, reason });
  // A retry of a security-update item's run is that item's fix too (correctness review 11); its item
  // must then name the kind.
  const securityTrigger =
    f.run.trigger === 'security-update' || (f.run.trigger === 'retry' && f.item.eventKind === 'security-update');
  if (
    !securityTrigger ||
    f.run.lane !== 'maintenance' ||
    f.run.agent !== SRE_AGENT_NAME ||
    (f.item.eventKind !== undefined && f.item.eventKind !== 'security-update')
  ) {
    return no('not-security-run');
  }
  if (f.item.private) return no('private-item');
  const parsed = f.wakeup === null ? null : SreWakeupSchema.safeParse(f.wakeup);
  if (!parsed?.success || parsed.data.kind !== 'security-update') return no('no-fields');
  const w = parsed.data;
  // Decision 76: a malware advisory's fix never installs the flagged package.
  if (w.malicious === true || (w.advisory?.startsWith('MAL-') ?? false)) return no('malicious');
  if (w.package === undefined || w.version === undefined) return no('no-fields');
  if (w.fixed === undefined || w.fixed === null) return no('no-fixed-version');
  if (w.fixed === w.version) return no('same-version');
  if (f.manager === null) return no('no-manager');
  if (MANAGER_ECOSYSTEM[f.manager] !== w.ecosystem) return no('ecosystem-mismatch');
  if (!EXACT_VERSION_EXCEPTION[f.manager]) return no('manager-cannot-except');
  if (f.malOnFixed === null) return no('mal-unknown');
  if (f.malOnFixed) return no('mal-on-fixed');
  // The schema checked both tokens; checked again where they are written into a file.
  if (!PACKAGE_TOKEN_RE.test(w.package) || !PACKAGE_TOKEN_RE.test(w.fixed)) return no('no-fields');
  return { ok: true, exception: { manager: 'pnpm', package: w.package, version: w.fixed } };
}

// ---- the user-level files ----

/** The files, by path under the sandbox user's home, and the version `runs.cooldown_version` holds. */
export interface PackageManagerFiles {
  files: Record<string, string>;
  /** The excepted version, written to the run row before these files; null: none. */
  cooldownVersion: string | null;
}

/** Where each manager reads its user-level file, relative to `HOME`. */
export const USER_FILES = { npmrc: '.npmrc', uv: '.config/uv/uv.toml' } as const;

/**
 * Supply chain's user-level defaults, and the exception when there is one. `.npmrc` is read by both
 * npm (`min-release-age`, days) and pnpm 10 (`minimum-release-age`, minutes); each ignores the other's
 * keys. pnpm 11 reads no setting but auth from `.npmrc`: it gets them from the `pnpm_config_*`
 * variables (`packageManagerEnv`, and the exception in `stepPackageConfig`). uv reads `uv.toml`
 * (`exclude-newer` takes a duration). No user file can deny one version (FL-1), so a `MAL-` version
 * is refused by `checkLockfile`, not here.
 */
export function packageManagerFiles(exception: CooldownException | null): PackageManagerFiles {
  if (exception !== null) {
    if (exception.manager !== 'pnpm' || !EXACT_VERSION_EXCEPTION[exception.manager]) {
      throw new Error('only pnpm can except one exact version');
    }
    if (!PACKAGE_TOKEN_RE.test(exception.package) || !PACKAGE_TOKEN_RE.test(exception.version)) {
      throw new Error('the exception is not a package token');
    }
  }
  const npmrc = [
    '; Written by the factory service (supply chain). User-level defaults: a project file, a flag',
    '; or a variable can override them; the service checks the lockfile after install.',
    'ignore-scripts=true',
    `min-release-age=${RELEASE_AGE_DAYS}`,
    `minimum-release-age=${RELEASE_AGE_DAYS * 24 * 60}`,
    ...(exception ? [`minimum-release-age-exclude[]=${exception.package}@${exception.version}`] : []),
    '',
  ].join('\n');
  const uv = [
    '# Written by the factory service (supply chain). User-level defaults: a project file, a flag',
    '# or a variable can override them; the service checks the lockfile after install.',
    `exclude-newer = "${RELEASE_AGE_DAYS} days"`,
    '',
  ].join('\n');
  return {
    files: { [USER_FILES.npmrc]: npmrc, [USER_FILES.uv]: uv },
    cooldownVersion: exception?.version ?? null,
  };
}

// ---- the step environment and the install order (security review 5) ----

/**
 * Variables for every sandboxed step's environment (`ExecReq.env`), next to the user files: a
 * variable outranks a project `.npmrc` for npm and pnpm, and a project `[tool.uv]` for uv, so a
 * repository cannot turn scripts back on or the age off by committing a file. Checked locally
 * (2026-12-01): npm 11.19.1 (`docs/content/using-npm/config.md`: command line, then `npm_config_*`
 * variables, then `.npmrc` files) gives `ignore-scripts=true`, `min-release-age=7` over a project
 * `.npmrc` that says otherwise; pnpm 10.28.0 reads them over a project `.npmrc` but **not** over a
 * `pnpm-workspace.yaml` (its settings win), so pnpm also gets `--ignore-scripts` on the command
 * line (`INSTALL_PLAN`) and the release age stays the lockfile check's. pnpm 11.1.3 (2026-12-11)
 * ignores the `npm_config_*` variables and `.npmrc` settings and honours the `pnpm_config_*` ones
 * set here; the variable also outranks a project `pnpm-workspace.yaml` for `minimumReleaseAge`.
 * uv 0.11.32 (`uv lock --help`: `--exclude-newer` [env: UV_EXCLUDE_NEWER=]) takes `UV_EXCLUDE_NEWER="7 days"`
 * over `[tool.uv] exclude-newer` in `pyproject.toml`. Still defaults: the run's own flags win, so
 * `checkLockfile` stays the control.
 */
export function packageManagerEnv(): Record<string, string> {
  return {
    npm_config_ignore_scripts: 'true',
    npm_config_min_release_age: String(RELEASE_AGE_DAYS),
    npm_config_minimum_release_age: String(RELEASE_AGE_DAYS * 24 * 60),
    // pnpm 11 reads its settings from `pnpm_config_*` variables and ignores the `npm_config_*`
    // ones (checked 2026-12-11 with pnpm 11.1.3: `pnpm add @types/node` took a 1-day-old version
    // under `npm_config_minimum_release_age=10080`, and a 7-day-old one under this variable).
    pnpm_config_ignore_scripts: 'true',
    pnpm_config_minimum_release_age: String(RELEASE_AGE_DAYS * 24 * 60),
    UV_EXCLUDE_NEWER: `${RELEASE_AGE_DAYS} days`,
  };
}

/** One manager's install, in the order the service runs it (security review 5). */
export interface InstallPlan {
  /** Writes the lockfile only: nothing downloaded is run (pnpm, npm) or built (uv `--no-build`). */
  lock: readonly string[];
  /** Installs exactly the checked lockfile, scripts off: run only after `checkLockfile` passed. */
  install: readonly string[];
  /** Install scripts (sdist builds for uv): only after the check, and only if the run's plan allows. */
  scripts: readonly string[];
}

/**
 * The order install-time code waits for: lock (no scripts), `checkLockfile`, install (no scripts),
 * then scripts only when the check passed and the plan allows them. Flags checked against the
 * local `--help` of pnpm 10.28.0 (`install --lockfile-only|--frozen-lockfile|--ignore-scripts`,
 * `rebuild`), npm 11.19.1 (`install --package-lock-only`, `ci --ignore-scripts`, `rebuild`) and uv
 * 0.11.32 (`lock --no-build`, `sync --frozen --no-build`). `npm rebuild` needs
 * `--ignore-scripts=false` over the step's `npm_config_ignore_scripts`; pnpm 10 builds only the
 * project's own `onlyBuiltDependencies`.
 */
export const INSTALL_PLAN: Readonly<Record<PackageManager, InstallPlan>> = {
  pnpm: {
    lock: ['pnpm', 'install', '--lockfile-only', '--ignore-scripts'],
    install: ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'],
    scripts: ['pnpm', 'rebuild'],
  },
  npm: {
    lock: ['npm', 'install', '--package-lock-only', '--ignore-scripts'],
    install: ['npm', 'ci', '--ignore-scripts'],
    scripts: ['npm', 'rebuild', '--ignore-scripts=false'],
  },
  uv: {
    lock: ['uv', 'lock', '--no-build'],
    install: ['uv', 'sync', '--frozen', '--no-build'],
    scripts: ['uv', 'sync', '--frozen'],
  },
};

// ---- the post-install check (the control) ----

/** One package version, by name (a `MAL-` deny entry). */
export interface LockedVersion {
  name: string;
  version: string;
}

/**
 * One locked package version and where it comes from (security review 1, correctness review 4): a
 * version label alone says nothing about the bytes, so each entry carries its source (npm
 * `resolved`, pnpm `resolution` without the hash, uv `source` and artifact URLs) and its integrity
 * (the lockfile's hash or hashes). `publicRegistry` is true only for the public registry's own
 * artifact of exactly this name and version, with a hash.
 */
export interface LockEntry extends LockedVersion {
  source: string;
  integrity: string | null;
  publicRegistry: boolean;
}

/** A lockfile larger than this is not read (fails the check). */
export const LOCKFILE_MAX_BYTES = 20 * 1024 * 1024;
/** At most this many added versions are looked up; more fails the check. */
export const LOCKFILE_MAX_NEW = 1000;

export type ParsedLockfile = { ok: true; entries: LockEntry[]; rejected: number } | { ok: false };

/** The public npm registry's tarball URL of one version (the only npm source an addition may have). */
export const NPM_REGISTRY = 'https://registry.npmjs.org/';
/** The public PyPI index and its file host (the only uv source an addition may have). */
export const PYPI_INDEX = 'https://pypi.org/simple';
export const PYPI_FILES = 'https://files.pythonhosted.org/packages/';

/** An SRI string: one or more `sha<bits>-<base64>`, space-separated. */
const SRI_RE = /^sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2}(?: sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2})*$/;
/** A uv artifact hash. */
const UV_HASH_RE = /^sha256:[0-9a-f]{64}$/;

function npmTarball(name: string, version: string): string {
  const unscoped = name.slice(name.lastIndexOf('/') + 1);
  return `${NPM_REGISTRY}${name}/-/${unscoped}-${version}.tgz`;
}

function entry(
  name: unknown,
  version: unknown,
  where: { source: string; integrity: string | null; publicRegistry: boolean },
  out: LockEntry[],
): number {
  if (typeof name !== 'string' || typeof version !== 'string') return 1;
  if (!PACKAGE_TOKEN_RE.test(name) || !PACKAGE_TOKEN_RE.test(version)) return 1;
  out.push({ name, version, ...where });
  return 0;
}

/** `name@version` with an optional leading `/` (lockfile v6) and peer suffix `(…)`. */
function splitPnpmKey(key: string): { name: string; version: string } | null {
  const bare = (key.startsWith('/') ? key.slice(1) : key).replace(/\(.*$/, '');
  const at = bare.lastIndexOf('@');
  if (at <= 0) return null;
  return { name: bare.slice(0, at), version: bare.slice(at + 1) };
}

/**
 * A pnpm `resolution`: `{integrity}` alone is the configured registry's tarball, `tarball` names
 * another URL, `type: git` / `directory` a git or local source. Only `{integrity}` (or the public
 * registry's own tarball URL) with an SRI hash counts as the public registry.
 */
function pnpmSource(
  name: string,
  version: string,
  value: unknown,
): { source: string; integrity: string | null; publicRegistry: boolean } {
  const res = (value as { resolution?: unknown } | null)?.resolution;
  if (res === null || typeof res !== 'object' || Array.isArray(res)) {
    return { source: 'none', integrity: null, publicRegistry: false };
  }
  const r = res as Record<string, unknown>;
  const integrity = typeof r.integrity === 'string' ? r.integrity : null;
  const rest = Object.keys(r)
    .filter((k) => k !== 'integrity')
    .sort()
    .map((k) => [k, r[k]]);
  const source = rest.length === 0 ? 'registry' : JSON.stringify(rest);
  const tarballOnly = rest.length === 1 && rest[0]?.[0] === 'tarball' && rest[0][1] === npmTarball(name, version);
  const publicRegistry = (rest.length === 0 || tarballOnly) && integrity !== null && SRI_RE.test(integrity);
  return { source, integrity, publicRegistry };
}

function parsePnpm(text: string): ParsedLockfile {
  // pnpm 11+ may write two YAML documents (an env document first); the lock is the one with
  // `lockfileVersion` and `packages`.
  const docs = parseAllDocuments(text);
  if (!Array.isArray(docs)) return { ok: false };
  for (const d of docs) if (d.errors.length > 0) return { ok: false };
  const locks = docs
    .map((d) => d.toJS({ maxAliasCount: 0 }) as unknown)
    .filter((v): v is Record<string, unknown> => v !== null && typeof v === 'object' && 'lockfileVersion' in v);
  if (locks.length !== 1) return { ok: false };
  const packages = locks[0]?.packages ?? {};
  if (packages === null || typeof packages !== 'object' || Array.isArray(packages)) return { ok: false };
  const entries: LockEntry[] = [];
  let rejected = 0;
  for (const [key, value] of Object.entries(packages as Record<string, unknown>)) {
    const s = splitPnpmKey(key);
    rejected += s === null ? 1 : entry(s.name, s.version, pnpmSource(s.name, s.version, value), entries);
  }
  return { ok: true, entries, rejected };
}

function parseNpm(text: string): ParsedLockfile {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (doc === null || typeof doc !== 'object') return { ok: false };
  const d = doc as { lockfileVersion?: unknown; packages?: unknown };
  // v1 (npm 6) has no `packages` map: not read, so the check fails rather than guesses.
  if (d.lockfileVersion !== 2 && d.lockfileVersion !== 3) return { ok: false };
  if (d.packages === null || typeof d.packages !== 'object' || Array.isArray(d.packages)) return { ok: false };
  const entries: LockEntry[] = [];
  let rejected = 0;
  for (const [key, value] of Object.entries(d.packages as Record<string, unknown>)) {
    const marker = key.lastIndexOf('node_modules/');
    // The root ("") and workspace folders are the project itself, not a download.
    if (marker < 0) continue;
    const v = (value ?? {}) as {
      version?: unknown;
      name?: unknown;
      link?: unknown;
      resolved?: unknown;
      integrity?: unknown;
      inBundle?: unknown;
    };
    if (v.link === true) continue;
    // An alias (`node_modules/x` installing `y`) names the real package.
    const name = typeof v.name === 'string' ? v.name : key.slice(marker + 'node_modules/'.length);
    // `resolved` is where npm fetches the bytes (a git URL, a tarball, a `file:` path or the
    // registry); a bundled entry has none (it arrives inside its parent) and is not a registry
    // download of its own. Missing or other: not the public registry.
    const resolved = typeof v.resolved === 'string' ? v.resolved : v.inBundle === true ? 'bundled' : 'none';
    const integrity = typeof v.integrity === 'string' ? v.integrity : null;
    const publicRegistry =
      typeof name === 'string' &&
      typeof v.version === 'string' &&
      resolved === npmTarball(name, v.version) &&
      integrity !== null &&
      SRI_RE.test(integrity);
    rejected += entry(name, v.version, { source: resolved, integrity, publicRegistry }, entries);
  }
  return { ok: true, entries, rejected };
}

const UV_LOCAL_SOURCE = /^source = \{ (editable|virtual|directory|path) = /;
const UV_PUBLIC_SOURCE = `source = { registry = "${PYPI_INDEX}" }`;

interface UvPackage {
  name?: string;
  version?: string;
  source?: string;
  local: boolean;
  urls: string[];
  hashes: string[];
}

function parseUv(text: string): ParsedLockfile {
  if (!/^version = \d+$/m.test(text)) return { ok: false };
  const entries: LockEntry[] = [];
  let rejected = 0;
  let cur: UvPackage | null = null;
  let inPackage = false;
  const flush = () => {
    const c: UvPackage | null = cur;
    cur = null;
    if (!c || c.local) return;
    // Every artifact on PyPI's file host with a sha256, from PyPI's index: the public registry.
    const urls = [...c.urls].sort();
    const hashes = [...c.hashes].sort();
    const publicRegistry =
      c.source === UV_PUBLIC_SOURCE &&
      urls.length > 0 &&
      hashes.length === urls.length &&
      urls.every((u) => u.startsWith(PYPI_FILES) && !u.includes('..')) &&
      hashes.every((h) => UV_HASH_RE.test(h));
    const source = `${c.source ?? 'none'}\u0000${urls.join(' ')}`;
    rejected += entry(
      c.name,
      c.version,
      { source, integrity: hashes.length ? hashes.join(' ') : null, publicRegistry },
      entries,
    );
  };
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('[')) {
      if (line === '[[package]]') {
        flush();
        cur = { local: false, urls: [], hashes: [] };
        inPackage = true;
      } else {
        // `[package.metadata]` and the like belong to the current package but hold no name.
        inPackage = false;
      }
      continue;
    }
    if (!inPackage || cur === null) continue;
    const c: UvPackage = cur;
    const kv = /^(name|version) = "([^"\\]*)"$/.exec(line);
    if (kv?.[1] === 'name') c.name = kv[2];
    else if (kv?.[1] === 'version') c.version = kv[2];
    else if (line.startsWith('source = ')) {
      c.source = line;
      if (UV_LOCAL_SOURCE.test(line)) c.local = true;
    } else if (/^(sdist = \{|\s+\{ url = )/.test(line)) {
      // An artifact: `sdist = { url, hash, size }` or one `wheels` line.
      const url = /\burl = "([^"\\]*)"/.exec(line)?.[1];
      const hash = /\bhash = "([^"\\]*)"/.exec(line)?.[1];
      c.urls.push(url ?? 'none');
      if (hash !== undefined) c.hashes.push(hash);
    }
  }
  flush();
  return { ok: true, entries, rejected };
}

/** Reads a lockfile as data. Anything it cannot read is `{ ok: false }`, never an empty lock. */
export function parseLockfile(manager: PackageManager, text: string): ParsedLockfile {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > LOCKFILE_MAX_BYTES) return { ok: false };
  try {
    if (manager === 'pnpm') return parsePnpm(text);
    if (manager === 'npm') return parseNpm(text);
    if (manager === 'uv') return parseUv(text);
  } catch {
    return { ok: false };
  }
  return { ok: false };
}

/** Why a lockfile fails the check, in this order. */
export const LOCKFILE_PROBLEMS = [
  'unparsed',
  'rejected-entry',
  'source-changed',
  'non-registry-source',
  'too-many-new',
  'denied-version',
  'exception-not-resolved',
  'too-new',
  'age-unknown',
] as const;
export type LockfileProblem = (typeof LOCKFILE_PROBLEMS)[number];

export interface LockfileCheckInput {
  manager: PackageManager;
  /** The lockfile at the run's base commit (the protected branch); null when the run created it. */
  base: string | null;
  /** The lockfile the run exported, after install. */
  head: string;
  /** `runs.cooldown_version` with its package (the one exception written); null: none. */
  excepted: { package: string; version: string } | null;
  /** Versions of open `MAL-` items for the app: never locked, whatever the config said. */
  denied: readonly LockedVersion[];
  /** A version's publish time as the service read it from the registry; null: unknown. */
  publishedAt(name: string, version: string): Promise<Date | null>;
  now: Date;
}

export interface LockfileCheck {
  ok: boolean;
  problems: LockfileProblem[];
  /** Versions the run added (not in the base lockfile). */
  added: number;
}

const keyOf = (e: LockedVersion) => `${e.name}\u0000${e.version}`;
const whereOf = (e: LockEntry) => `${e.source}\u0000${e.integrity ?? ''}`;

/**
 * The control (FL-1; inv-86): reads the lockfile, never the config. Every version the run added
 * is the public registry's own artifact (security review 1: never a git, tarball, `file:` or other
 * registry source, never without a hash) and at least `RELEASE_AGE_DAYS` old or exactly the
 * excepted version of the excepted package; a version already on the protected branch keeps its
 * source and hash; no denied version is locked; with an exception, the excepted version is
 * resolved. A file or entry it cannot read, a publish time it cannot learn, or too many additions
 * fail it.
 */
export async function checkLockfile(i: LockfileCheckInput): Promise<LockfileCheck> {
  const problems = new Set<LockfileProblem>();
  const done = (added: number): LockfileCheck => {
    const list = LOCKFILE_PROBLEMS.filter((p) => problems.has(p));
    return { ok: list.length === 0, problems: list, added };
  };
  const head = parseLockfile(i.manager, i.head);
  const base = i.base === null ? ({ ok: true, entries: [], rejected: 0 } as const) : parseLockfile(i.manager, i.base);
  if (!head.ok || !base.ok) {
    problems.add('unparsed');
    return done(0);
  }
  if (head.rejected > 0) problems.add('rejected-entry');

  const denied = new Set(i.denied.map(keyOf));
  if (head.entries.some((e) => denied.has(keyOf(e)))) problems.add('denied-version');

  const ex = i.excepted;
  if (ex !== null && !head.entries.some((e) => e.name === ex.package && e.version === ex.version)) {
    problems.add('exception-not-resolved');
  }

  // Where each version on the protected branch came from: the same name@version must keep it.
  const before = new Map<string, Set<string>>();
  for (const e of base.entries) {
    const k = keyOf(e);
    const set = before.get(k) ?? new Set<string>();
    set.add(whereOf(e));
    before.set(k, set);
  }
  const fresh = new Map<string, LockEntry[]>();
  for (const e of head.entries) {
    const known = before.get(keyOf(e));
    if (known) {
      if (!known.has(whereOf(e))) problems.add('source-changed');
      continue;
    }
    const list = fresh.get(keyOf(e)) ?? [];
    list.push(e);
    fresh.set(keyOf(e), list);
  }
  for (const list of fresh.values()) {
    if (list.some((e) => !e.publicRegistry)) problems.add('non-registry-source');
    // Two copies of one new version with different bytes: one of them is not the registry's.
    if (new Set(list.map(whereOf)).size > 1) problems.add('source-changed');
  }
  const added = [...fresh.values()].map((list) => (list.find((e) => !e.publicRegistry) ?? list[0]) as LockEntry);
  if (added.length > LOCKFILE_MAX_NEW) {
    problems.add('too-many-new');
    return done(added.length);
  }
  const cutoff = i.now.getTime() - RELEASE_AGE_DAYS * DAY_MS;
  for (const e of added) {
    // Already failed as `non-registry-source`; its name is not looked up.
    if (!e.publicRegistry) continue;
    if (ex !== null && e.name === ex.package && e.version === ex.version) continue;
    let at: Date | null;
    try {
      at = await i.publishedAt(e.name, e.version);
    } catch {
      at = null;
    }
    if (!(at instanceof Date) || Number.isNaN(at.getTime())) problems.add('age-unknown');
    else if (at.getTime() > cutoff) problems.add('too-new');
  }
  return done(added.length);
}
