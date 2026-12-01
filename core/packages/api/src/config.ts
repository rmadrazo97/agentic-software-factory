// The effective `.factory/` configuration (plan §9): what `spec` (WP-2) produces from the three
// files at the control repo's protected head, and what the service enforces. Only the
// `enforced` leaves of the subset table appear here; a refused leaf never loads.
import { z } from 'zod';
import type { Repo } from './ids.js';
import { AppNameSchema, RepoSchema, ShaSchema } from './ids.js';
import type { Tier } from './states.js';
import { TIERS } from './states.js';

export interface EffectiveRunner {
  harness: { type: 'claude-code'; version: string };
  /** A model tier, `tier/<name>`; resolved through `models.tiers`. */
  model: string;
  maxTurns: number;
  timeoutMinutes: number;
}

export interface EffectiveLane {
  /**
   * The request lane's name in factory.yaml (any DNS label in the full spec; v0.1's spec layer may
   * still narrow it). Runs record the lane kind (`Run.lane`: `development` = the request lane).
   */
  name: string;
  triggers: ['request'];
  agent: 'core:implementer';
  intake: 'core:triage';
  maxOpenPRs: number;
}

export interface EffectivePolicy {
  name: string;
  /** App → allowed triggers. An app absent here allows nothing. */
  apps: Record<string, { triggers: string[] }>;
  areas: { apps: string[] | null; paths: string[]; maxTier: Tier }[];
  /** Null: no approve-merge tier, so everything is full review. */
  approveMerge: { maxLines: number; require: string[] } | null;
  ceilings: { maxTurns: number; timeoutMinutes: number; maxOpenPRs: number; models: string[] };
  /** `dataBoundaries.deny`: kept out of every checkout, refused in every change, kept on export. */
  deny: string[];
}

export interface EffectiveConfig {
  /** The control-repo commit the three files were read at. */
  commit: string;
  runner: EffectiveRunner;
  lane: EffectiveLane;
  /**
   * The `session` lane's `maxOpenPRs`. v0.2: enforced at the review step (§3.2): the first
   * `min(maxOpenPRs, ceilings.maxOpenPRs)` ready session pull requests hold a review slot. Null (no
   * `attended` lane declared) means 0: no slot, no review brief (fail closed).
   */
  attended: { maxOpenPRs: number } | null;
  /** App name → repo. `repo: .` resolves to the control repo. */
  apps: Record<string, { repo: Repo }>;
  policy: EffectivePolicy;
  models: { provider: 'anthropic'; plan: 'seat'; tiers: Record<string, string> };
}

/** One validation problem, printed as `file:line rule-id message fix`. */
export const SpecProblemSchema = z
  .object({
    file: z.string(),
    line: z.number().int().positive().nullable(),
    rule: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/),
    /** Layer that refused: parse, schema, resolve, guardrails, subset. */
    layer: z.enum(['parse', 'schema', 'resolve', 'guardrails', 'subset']),
    message: z.string(),
    fix: z.string(),
  })
  .strict();
export type SpecProblem = z.infer<typeof SpecProblemSchema>;

export function formatSpecProblem(p: SpecProblem): string {
  return `${p.file}:${p.line ?? 0} ${p.rule} ${p.message} ${p.fix}`;
}

export type SpecResult = { ok: true; config: EffectiveConfig } | { ok: false; problems: SpecProblem[] };

/**
 * What `@asf/spec` exposes to the service (`ServiceContext.spec`) and the CLI's `validate`.
 * Pure: no I/O. `files` maps each of `FACTORY_FILES` to its bytes, or null when absent.
 */
export interface SpecApi {
  load(i: { files: Map<string, Buffer | null>; commit: string; controlRepo: Repo }): SpecResult;
  /** Refuses a new model map that changes the model ID of a tier already in `previous` (write-once). */
  checkModelMap(previous: Record<string, string>, next: Record<string, string>): SpecProblem[];
}

/** Wire view of the applied configuration (the `config` action). */
export const ConfigViewSchema = z
  .object({
    controlRepo: RepoSchema,
    owner: z.object({ login: z.string(), id: z.number().int().positive() }).strict(),
    appliedCommit: ShaSchema.nullable(),
    lastFailedCommit: ShaSchema.nullable(),
    /** Problems of the last failed commit (the service keeps the last valid version). */
    problems: z.array(SpecProblemSchema),
    apps: z.array(z.object({ name: AppNameSchema, repo: RepoSchema, url: z.url() }).strict()),
    runner: z
      .object({
        harnessType: z.literal('claude-code'),
        harnessVersion: z.string(),
        modelTier: z.string(),
        modelId: z.string().nullable(),
        maxTurns: z.number().int().positive(),
        timeoutMinutes: z.number().int().positive(),
      })
      .strict()
      .nullable(),
    lanes: z
      .object({
        development: z.object({ maxOpenPRs: z.number().int().nonnegative() }).strict(),
        attended: z.object({ maxOpenPRs: z.number().int().nonnegative() }).strict().nullable(),
      })
      .strict()
      .nullable(),
    dailyRunCap: z.number().int().nonnegative(),
    paused: z.boolean(),
    /** What `factory start` needs (plan §10): the fixed kit start text and the loopback MCP door. */
    session: z.object({ kitText: z.string().min(1).max(20_000), mcpUrl: z.url() }).strict(),
  })
  .strict();
export type ConfigView = z.infer<typeof ConfigViewSchema>;

export const TierSchema = z.enum(TIERS);
