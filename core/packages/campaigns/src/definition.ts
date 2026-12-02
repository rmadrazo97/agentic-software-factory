// A campaign definition (code health §3): one app, one finding type, one work item. The `raise`
// skill writes it from a scan; a person accepts it once. Everything in it is untrusted until parsed.
import { AppNameSchema, pathSegments } from '@asf/api';
import { z } from 'zod';
import { isPinnedVersion } from './licence.js';

export const CAMPAIGN_KINDS = ['cleanup', 'migrate'] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];

export const CampaignIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

/** `tool:rule`, e.g. `knip:unused-export` or `openrewrite:org.openrewrite.java.RemoveUnusedImports`. */
export const FindingTypeSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}:[A-Za-z0-9][A-Za-z0-9._/$-]{0,191}$/);

export const RecipeRefSchema = z
  .object({
    module: z.string().regex(/^[A-Za-z0-9_.-]{1,128}:[A-Za-z0-9_.-]{1,128}$/),
    version: z.string().refine(isPinnedVersion, 'an exact release version'),
    recipe: z.string().regex(/^[A-Za-z_][A-Za-z0-9_$]*(\.[A-Za-z_][A-Za-z0-9_$]*)+$/),
  })
  .strict();

const FinderSourceSchema = z
  .object({
    kind: z.literal('finder'),
    /** The finder command from the `raise` reference file; the service re-runs it as evidence. */
    command: z.string().min(1).max(1000),
  })
  .strict();

const RewriteSourceSchema = z
  .object({
    kind: z.literal('openrewrite'),
    recipes: z.array(RecipeRefSchema).min(1).max(20),
  })
  .strict();

const GlobSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((g) => pathSegments(g.replace(/^\//, '').replace(/\/$/, '')) !== null, 'a repo-relative glob');

export const CampaignLimitsSchema = z
  .object({
    /** Lines per work item; clamped to `approveMerge.maxLines` (CMP-3). Required when there is no approve-merge tier. */
    maxLinesPerItem: z.number().int().positive().max(100_000).optional(),
    maxFilesPerItem: z.number().int().positive().max(1000).optional(),
    /** Work items per campaign; targets past it wait for the next scan. */
    maxItems: z.number().int().positive().max(500).optional(),
  })
  .strict();

export const CampaignDefinitionSchema = z
  .object({
    id: CampaignIdSchema,
    app: AppNameSchema,
    kind: z.enum(CAMPAIGN_KINDS),
    finding: FindingTypeSchema,
    source: z.discriminatedUnion('kind', [FinderSourceSchema, RewriteSourceSchema]),
    limits: CampaignLimitsSchema.default({}),
    /** Published entry points and apps with dependents (code health §3, cleanup rules): never swept. */
    skip: z.array(GlobSchema).max(200).default([]),
  })
  .strict();

export type CampaignDefinition = z.infer<typeof CampaignDefinitionSchema>;
export type CampaignLimits = z.infer<typeof CampaignLimitsSchema>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; problems: string[] };

export function issuesToProblems(issues: readonly z.core.$ZodIssue[]): string[] {
  return issues.map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`);
}

export function parseCampaignDefinition(input: unknown): ParseResult<CampaignDefinition> {
  const r = CampaignDefinitionSchema.safeParse(input);
  if (!r.success) return { ok: false, problems: issuesToProblems(r.error.issues) };
  return { ok: true, value: r.data };
}
