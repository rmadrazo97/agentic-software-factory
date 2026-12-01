// v0.8 (plan-v0.8 3.6, call 3; decision 50; inv-81): the fixed fields of an `sre` wake-up, the
// `event.item_opened` log data. Moved from `release/src/sre.ts` (request ahead-v08-release 5), which
// re-exports these names and keeps the evaluator. A wake-up holds enums, numbers, git SHAs, GHSA/CVE
// IDs and strings drawn from our own constant lists: no check name, branch, title, body, path or
// package name is ever copied.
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
      alertNumber: PositiveForgeIdSchema,
      ghsaId: z.string().regex(GHSA_ID_RE),
      cveId: z.string().regex(CVE_ID_RE).nullable(),
      severity: z.enum(ADVISORY_SEVERITIES),
      ecosystem: z.enum(ADVISORY_ECOSYSTEMS),
    })
    .strict(),
]);
/** The fixed fields of one wake-up; also the proposed `event.item_opened` log data. */
export type SreWakeup = z.infer<typeof SreWakeupSchema>;
