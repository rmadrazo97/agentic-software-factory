// v0.8 (plan-v0.8 3.6, call 3; decision 50; inv-81): the fixed fields of an `sre` wake-up, the
// `event.item_opened` log data. Moved from `release/src/sre.ts` (request ahead-v08-release 5), which
// re-exports these names and keeps the evaluator. A wake-up holds enums, numbers, git SHAs, GHSA/CVE
// IDs and strings drawn from our own constant lists: no check name, branch, title, body, path or
// package name is ever copied.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppNameSchema, ShaSchema } from './ids.js';
import { NEVER_AUTO_MERGE_PATHS } from './paths.js';
import { ADVISORY_SEVERITIES } from './tracker.js';

/** GitHub check conclusions that mean red. */
export const RED_CONCLUSIONS = ['failure', 'timed_out', 'startup_failure'] as const;
/** GitHub's advisory ecosystems. */
export const ADVISORY_ECOSYSTEMS = [
  'actions',
  'composer',
  'erlang',
  'go',
  'maven',
  'npm',
  'nuget',
  'other',
  'pip',
  'pub',
  'rubygems',
  'rust',
  'swift',
] as const;
export type AdvisoryEcosystem = (typeof ADVISORY_ECOSYSTEMS)[number];

/**
 * v0.8 agentic defence (plan-v0.8-security §4): each ecosystem's name in OSV and in a purl (`pip` ↔
 * `PyPI` ↔ `pypi`). `ADVISORY_ECOSYSTEMS` stays the one closed list; null: OSV or purl has none, so
 * the watch never queries that ecosystem (its rows count as not watched).
 */
export const ECOSYSTEM_NAMES = {
  actions: { osv: 'GitHub Actions', purl: 'githubactions' },
  composer: { osv: 'Packagist', purl: 'composer' },
  erlang: { osv: 'Hex', purl: 'hex' },
  go: { osv: 'Go', purl: 'golang' },
  maven: { osv: 'Maven', purl: 'maven' },
  npm: { osv: 'npm', purl: 'npm' },
  nuget: { osv: 'NuGet', purl: 'nuget' },
  other: { osv: null, purl: null },
  pip: { osv: 'PyPI', purl: 'pypi' },
  pub: { osv: 'Pub', purl: 'pub' },
  rubygems: { osv: 'RubyGems', purl: 'gem' },
  rust: { osv: 'crates.io', purl: 'cargo' },
  swift: { osv: 'SwiftURL', purl: 'swift' },
} as const satisfies Record<AdvisoryEcosystem, { osv: string | null; purl: string | null }>;

/**
 * A package name or version as the watch carries it *(ours)*: shape-checked, never free text, and
 * always quoted as data where shown. A row that fails is rejected and counted "not watched".
 */
export const PACKAGE_TOKEN_RE = /^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$/;
export const PackageNameSchema = z.string().regex(PACKAGE_TOKEN_RE);
export const PackageVersionSchema = z.string().regex(PACKAGE_TOKEN_RE);
/**
 * An advisory ID from OSV or the forge (`GHSA-…`, `CVE-…`, `PYSEC-…`, `MAL-…`): a prefix and an ID,
 * nothing else.
 */
export const ADVISORY_ID_RE = /^[A-Z][A-Z0-9]{1,15}-[A-Za-z0-9._-]{1,64}$/;
export const AdvisoryIdSchema = z.string().regex(ADVISORY_ID_RE);
/** At most this many aliases a wake-up carries. */
export const ADVISORY_ALIASES_MAX = 10;
/** True for an OSV malicious-package record (`MAL-…`, call 7: `critical`, private, no fixed version). */
export function isMaliciousId(id: string): boolean {
  return id.startsWith('MAL-');
}
/** Where a `security-update` wake-up came from: the forge's alert poll or the watch's OSV query. */
export const ADVISORY_ORIGINS = ['forge', 'osv'] as const;
export type AdvisoryOrigin = (typeof ADVISORY_ORIGINS)[number];

/**
 * The dedupe key of a watch finding: `security-update:<ecosystem>:<sha256 hex of package@version>`.
 * The package name never sits in a key; `SreDedupKeySchema` accepts the form.
 */
export function depKey(ecosystem: AdvisoryEcosystem, pkg: string, version: string): string {
  return `security-update:${ecosystem}:${createHash('sha256').update(`${pkg}@${version}`).digest('hex')}`;
}

/**
 * v0.8 agentic defence: the lockfile names the watch reads, each with its ecosystem: a fixed table
 * (review A11: paths come from here, never from a repo). `Forge.lockfiles(r, ref)` lists the repo's
 * files whose base name is a key here; any other dependency file is "not watched". OSV-Scanner
 * (DW-1's fallback) parses each of these, including `uv.lock` and two-document `pnpm-lock.yaml`.
 */
export const LOCKFILE_TABLE = {
  'pnpm-lock.yaml': 'npm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'npm',
  'uv.lock': 'pip',
  'poetry.lock': 'pip',
  'Pipfile.lock': 'pip',
  'requirements.txt': 'pip',
  'Cargo.lock': 'rust',
  'go.mod': 'go',
  'Gemfile.lock': 'rubygems',
  'composer.lock': 'composer',
  'pubspec.lock': 'pub',
  'mix.lock': 'erlang',
  'packages.lock.json': 'nuget',
  'gradle.lockfile': 'maven',
} as const satisfies Readonly<Record<string, AdvisoryEcosystem>>;
export type LockfileName = keyof typeof LOCKFILE_TABLE;
/** The deepest folder level `Forge.lockfiles` looks in *(ours)*; deeper files are not watched. */
export const LOCKFILE_MAX_DEPTH = 4;

/** The manifest names a wake-up may carry: our own list, never the event's paths. */
export const MANIFEST_PATTERNS: readonly string[] = NEVER_AUTO_MERGE_PATHS['dependency-manifest'];

export const GHSA_ID_RE = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
export const CVE_ID_RE = /^CVE-[0-9]{4}-[0-9]{4,7}$/;
export const PositiveForgeIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const SreDedupKeySchema = z
  .string()
  .regex(/^(?:ci-failure|dependency-update|security-update):[A-Za-z0-9._-]{1,63}:[A-Za-z0-9-]{1,64}$/);

export const SreWakeupSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('ci-failure'),
      app: AppNameSchema,
      dedupKey: SreDedupKeySchema,
      headSha: ShaSchema,
      checkRunId: PositiveForgeIdSchema,
      conclusion: z.enum(RED_CONCLUSIONS),
    })
    .strict(),
  z
    .object({
      kind: z.literal('dependency-update'),
      app: AppNameSchema,
      dedupKey: SreDedupKeySchema,
      prNumber: PositiveForgeIdSchema,
      headSha: ShaSchema,
      manifests: z.array(z.enum(MANIFEST_PATTERNS as [string, ...string[]])).min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('security-update'),
      app: AppNameSchema,
      dedupKey: SreDedupKeySchema,
      /** The forge's alert number; null for a finding of the watch (`source: 'osv'`). */
      alertNumber: PositiveForgeIdSchema.nullable(),
      /** Null only for a watch finding with no GHSA alias (a `MAL-` record, an ecosystem-only ID). */
      ghsaId: z.string().regex(GHSA_ID_RE).nullable(),
      cveId: z.string().regex(CVE_ID_RE).nullable(),
      severity: z.enum(ADVISORY_SEVERITIES),
      ecosystem: z.enum(ADVISORY_ECOSYSTEMS),
      // ---- v0.8 agentic defence (plan-v0.8-security §4). Optional so v0.8's rows still parse;
      // the watch (VS-4) always sets them. Names are shape-checked and quoted as data. ----
      package: PackageNameSchema.optional(),
      version: PackageVersionSchema.optional(),
      /** The advisory's own ID (OSV's or the forge's). */
      advisory: AdvisoryIdSchema.optional(),
      aliases: z.array(AdvisoryIdSchema).max(ADVISORY_ALIASES_MAX).optional(),
      /**
       * The lowest fixed version above the current one that a reviewed source names (a reviewed GHSA
       * or the forge alert); null: none, so no cooldown exception (review A5). Always null for `MAL-`.
       */
      fixed: PackageVersionSchema.nullable().optional(),
      malicious: z.boolean().optional(),
      source: z.enum(ADVISORY_ORIGINS).optional(),
    })
    .strict()
    .refine((w) => !(w.malicious === true && w.fixed != null), { message: 'a malicious record has no fixed version' }),
]);
/** The fixed fields of one wake-up; also the proposed `event.item_opened` log data. */
export type SreWakeup = z.infer<typeof SreWakeupSchema>;
