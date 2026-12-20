// The pipeline screen (console `#app/<id>/pipeline`, CLI `factory pipeline`): the blueprint the
// factory runs, as the YAML text it is drawn from and its stages, with each stage's 30-day step
// stats for one app. One read-only optional action (`OPTIONAL_ACTIONS.pipeline`), on the `cli` and
// `console` doors only (no MCP tool, no session door, no Slack), as the context browser's.
// - The blueprint: the applied control repo's `.factory/factory.yaml` `blueprint` (an OFS tree), else
//   the pinned core pack's `ofs/blueprint.yaml` at the commit the lock pins (a legacy tree).
// - `yaml`: on an OFS tree only the `blueprint:` block of `factory.yaml` (never the rest of the file);
//   `firstLine` is the file's line number of its first line, and every stage's `lines` are in the
//   file's numbering, so a door shows true line numbers (`lines[0] - firstLine` indexes `yaml`).
// - `stats`: per stage, for this app; null when no stored step kind maps to the stage on its own
//   (the service's table says which, and why). Never an invented number. `wait`: the stage is a wait,
//   not a step (merge): `live` counts the runs waiting there and `steps30d` is 0. `includes`: other
//   stages of this blueprint whose steps the store cannot tell apart from this stage's, so they are
//   counted here (fix includes conflict-fix); those stages' own stats are null.
// - Stats and workers are JSON records by id: an id `__proto__` cannot be carried by one, so it has
//   no entry there; a door reads a missing entry as null.
// The `when` keys are the raw `asf:` predicate keys; a door turns them into words.
import { z } from 'zod';
import { AppNameSchema, ShaSchema } from './ids.js';

export const PIPELINE_LIMITS = {
  /** UTF-8 bytes of `yaml`; a longer file is cut at a line end and `truncated`. */
  yamlBytes: 64 * 1024,
  stages: 200,
  gates: 50,
  edges: 50,
  compose: 50,
  workers: 200,
  /** The outcomes of a stage's last steps. */
  recent: 12,
  /** The stats' window, in days. */
  windowDays: 30,
  text: 4096,
} as const;

/** One step's outcome: `passed` (ended ok), `failed` (failed or killed), `running`; `waiting` is reserved. */
export const PIPELINE_OUTCOMES = ['passed', 'failed', 'waiting', 'running'] as const;
export type PipelineOutcome = (typeof PIPELINE_OUTCOMES)[number];

const Text = z.string().max(PIPELINE_LIMITS.text);
const Name = z.string().min(1).max(200);

export const PipelineInputSchema = z.object({ app: AppNameSchema }).strict();
export type PipelineInput = z.infer<typeof PipelineInputSchema>;

export const PipelineGateSchema = z.object({ id: Name, when: Text, prompt: Text, outputs: Text.nullable() }).strict();
export type PipelineGate = z.infer<typeof PipelineGateSchema>;

/** One edge: `to: verify` is `[{ stage: 'verify', when: null }]`. Read in order; the first that holds wins. */
export const PipelineEdgeSchema = z.object({ stage: Name, when: Text.nullable() }).strict();
export type PipelineEdge = z.infer<typeof PipelineEdgeSchema>;

/**
 * One stage, in file order. `prompt` is `prompt.file`; `compose` is `x-asf.compose`; `lines` the
 * 1-based inclusive line range of the stage in the source file's numbering (`yaml` starts at
 * `firstLine`); null when it could be wrong or runs past the cut.
 */
export const PipelineStageSchema = z
  .object({
    id: Name,
    displayName: Text,
    description: Text,
    worker: Text,
    prompt: Text.nullable(),
    compose: z.array(Text).max(PIPELINE_LIMITS.compose),
    gates: z.array(PipelineGateSchema).max(PIPELINE_LIMITS.gates),
    to: z.array(PipelineEdgeSchema).max(PIPELINE_LIMITS.edges),
    lines: z.tuple([z.number().int().positive(), z.number().int().positive()]).nullable(),
  })
  .strict();
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

/** A worker's `worker.md` front matter: `description`, `workerRole`, `x-asf.agentRef`; null when absent or unread. */
export const PipelineWorkerSchema = z
  .object({ description: Text.nullable(), role: Text.nullable(), agentRef: Text.nullable() })
  .strict();
export type PipelineWorker = z.infer<typeof PipelineWorkerSchema>;

/**
 * A stage's steps for the app. `steps30d`: steps that started in the window; `live`: running now;
 * `medianMs`: of the window's finished steps (null: none); `recent`: the last ≤ 12, oldest first;
 * `wait` and `includes` as in the header.
 */
export const PipelineStageStatsSchema = z
  .object({
    steps30d: z.number().int().nonnegative(),
    live: z.number().int().nonnegative(),
    medianMs: z.number().nonnegative().nullable(),
    recent: z.array(z.enum(PIPELINE_OUTCOMES)).max(PIPELINE_LIMITS.recent),
    /** A wait, not a step (merge: the review wait): `live` is the runs waiting now, `steps30d` 0. */
    wait: z.boolean(),
    /** Stage ids of this blueprint whose steps are counted inside this stage's (their stats are null). */
    includes: z.array(Name).max(PIPELINE_LIMITS.stages),
  })
  .strict();
export type PipelineStageStats = z.infer<typeof PipelineStageStatsSchema>;

/**
 * Where the YAML was read. `path`: `.factory/factory.yaml` (key `blueprint`) or the pinned pack's file
 * (`packs/core/ofs/blueprint.yaml`); `repo`: `owner/name` holding it (null: not a GitHub repo);
 * `ref`: the commit read; `url`: the file on GitHub at that commit, when known.
 */
export const PipelineSourceSchema = z
  .object({
    path: z.string().min(1).max(PIPELINE_LIMITS.text),
    repo: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/)
      .nullable(),
    ref: ShaSchema,
    url: z.url().max(PIPELINE_LIMITS.text).nullable(),
  })
  .strict();
export type PipelineSource = z.infer<typeof PipelineSourceSchema>;

export const PipelineOutputSchema = z
  .object({
    source: PipelineSourceSchema,
    /** The YAML text, at most `PIPELINE_LIMITS.yamlBytes` UTF-8 bytes. */
    yaml: z.string().refine((s) => new TextEncoder().encode(s).length <= PIPELINE_LIMITS.yamlBytes, 'at most 64 KiB'),
    truncated: z.boolean(),
    /** The source file's line number of `yaml`'s first line (1 for a pack's fragment). */
    firstLine: z.number().int().positive(),
    /** `blueprint.worker`, the orchestrator. */
    worker: Text,
    /** `blueprint.start.to`. */
    start: Text,
    stages: z.array(PipelineStageSchema).max(PIPELINE_LIMITS.stages),
    /** More than `PIPELINE_LIMITS.stages` stages were given: the first ones are listed. */
    stagesTruncated: z.boolean(),
    workers: z.record(Name, PipelineWorkerSchema),
    /** By stage id, every stage present (but `__proto__`): null when no stored step kind maps to it. */
    stats: z.record(Name, PipelineStageStatsSchema.nullable()),
  })
  .strict();
export type PipelineOutput = z.infer<typeof PipelineOutputSchema>;
