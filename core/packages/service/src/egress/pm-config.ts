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
//   overrides each of them (FL-1). The control is `checkLockfile`, which reads the lockfile, never
//   the config: every version the run added is 7 days old or exactly the excepted one, no denied
//   version is locked, and the excepted version is the one resolved.
import { posix } from 'node:path';
import {
  type AdvisoryEcosystem,
  PACKAGE_TOKEN_RE,
  type SreWakeup,
  SreWakeupSchema,
} from '@asf/api';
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
  if (
    f.run.trigger !== 'security-update' ||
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
 * npm (`min-release-age`, days) and pnpm (`minimum-release-age`, minutes); each ignores the other's
 * keys. uv reads `uv.toml` (`exclude-newer` takes a duration). No user file can deny one version
 * (FL-1), so a `MAL-` version is refused by `checkLockfile`, not here.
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

// ---- the post-install check (the control) ----

/** One locked package version. */
export interface LockEntry {
  name: string;
  version: string;
}

/** A lockfile larger than this is not read (fails the check). */
export const LOCKFILE_MAX_BYTES = 20 * 1024 * 1024;
/** At most this many added versions are looked up; more fails the check. */
export const LOCKFILE_MAX_NEW = 1000;

export type ParsedLockfile = { ok: true; entries: LockEntry[]; rejected: number } | { ok: false };

function entry(name: unknown, version: unknown, out: LockEntry[]): number {
  if (typeof name !== 'string' || typeof version !== 'string') return 1;
  if (!PACKAGE_TOKEN_RE.test(name) || !PACKAGE_TOKEN_RE.test(version)) return 1;
  out.push({ name, version });
  return 0;
}

/** `name@version` with an optional leading `/` (lockfile v6) and peer suffix `(…)`. */
function splitPnpmKey(key: string): { name: string; version: string } | null {
  const bare = (key.startsWith('/') ? key.slice(1) : key).replace(/\(.*$/, '');
  const at = bare.lastIndexOf('@');
  if (at <= 0) return null;
  return { name: bare.slice(0, at), version: bare.slice(at + 1) };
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
  for (const key of Object.keys(packages)) {
    const s = splitPnpmKey(key);
    rejected += s === null ? 1 : entry(s.name, s.version, entries);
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
    const v = (value ?? {}) as { version?: unknown; name?: unknown; link?: unknown };
    if (v.link === true) continue;
    // An alias (`node_modules/x` installing `y`) names the real package.
    const name = typeof v.name === 'string' ? v.name : key.slice(marker + 'node_modules/'.length);
    rejected += entry(name, v.version, entries);
  }
  return { ok: true, entries, rejected };
}

const UV_LOCAL_SOURCE = /^source = \{ (editable|virtual|directory|path) = /;

function parseUv(text: string): ParsedLockfile {
  if (!/^version = \d+$/m.test(text)) return { ok: false };
  const entries: LockEntry[] = [];
  let rejected = 0;
  let cur: { name?: string; version?: string; local: boolean } | null = null;
  let inPackage = false;
  const flush = () => {
    if (cur && !cur.local) rejected += entry(cur.name, cur.version, entries);
    cur = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('[')) {
      if (line === '[[package]]') {
        flush();
        cur = { local: false };
        inPackage = true;
      } else {
        // `[package.metadata]` and the like belong to the current package but hold no name.
        inPackage = false;
      }
      continue;
    }
    if (!inPackage || cur === null) continue;
    const c: { name?: string; version?: string; local: boolean } = cur;
    const kv = /^(name|version) = "([^"\\]*)"$/.exec(line);
    if (kv?.[1] === 'name') c.name = kv[2];
    else if (kv?.[1] === 'version') c.version = kv[2];
    else if (UV_LOCAL_SOURCE.test(line)) c.local = true;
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
  denied: readonly LockEntry[];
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

const keyOf = (e: LockEntry) => `${e.name}\u0000${e.version}`;

/**
 * The control (FL-1; inv-86): reads the lockfile, never the config. Every version the run added
 * is at least `RELEASE_AGE_DAYS` old or exactly the excepted version of the excepted package; no
 * denied version is locked; with an exception, the excepted version is resolved. A file or entry it
 * cannot read, a publish time it cannot learn, or too many additions fail it.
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

  const before = new Set(base.entries.map(keyOf));
  const added = [...new Map(head.entries.filter((e) => !before.has(keyOf(e))).map((e) => [keyOf(e), e])).values()];
  if (added.length > LOCKFILE_MAX_NEW) {
    problems.add('too-many-new');
    return done(added.length);
  }
  const cutoff = i.now.getTime() - RELEASE_AGE_DAYS * DAY_MS;
  for (const e of added) {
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
