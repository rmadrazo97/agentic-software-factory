// Step input and output shapes (plan §6). Every step is one sandbox lifetime. Outputs are
// validated with these shapes after `parseResult`, then every string is masked. Inputs reach
// the agent only through the MCP tool `get_step_input` (never argv, environment or a file).
import { z } from 'zod';
import { AppNameSchema, ShaSchema, WorkItemKeySchema } from './ids.js';
import { ROUTES } from './states.js';

/** Steps the service runs in a sandbox. `session` is not a step: it is `factory start`. */
export const STEP_KINDS = ['triage', 'build', 'fix', 'verify'] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const StepKindSchema = z.enum(STEP_KINDS);

/** Kinds `get_step_input` serves: every step but triage, plus the attended `session`. */
export const INPUT_KINDS = ['build', 'fix', 'verify', 'session'] as const;
export type InputKind = (typeof INPUT_KINDS)[number];

/** Fixed caps. Lengths are in UTF-16 code units (JavaScript string length) unless named bytes. */
export const STEP_LIMITS = {
  title: 80,
  intent: 2000,
  acceptanceMin: 1,
  acceptanceMax: 10,
  criterion: 300,
  questionsMax: 5,
  question: 300,
  reportSummary: 1000,
  testsRunMax: 50,
  testCommand: 300,
  reviewText: 4000,
  reviewSummary: 1500,
  evidence: 1000,
  risksMax: 10,
  focusMax: 10,
  listItem: 300,
  failedChecksMax: 50,
  checkName: 200,
  /** Bytes of unified diff given to verify; longer diffs are cut and `diffTruncated` is true. */
  diffBytes: 200 * 1024,
  /** The request text a door may send. */
  requestText: 8000,
  /** Fixed turns for triage and verify; build and fix use `limits.maxTurns`. */
  triageTurns: 2,
  verifyTurns: 30,
} as const;

const text = (max: number) => z.string().min(1).max(max);

// ---- outputs (what the agent returns; `--json-schema`) ----

/** Triage output. Spec and Program routes cannot be accepted in v0.1. */
export const DraftBriefSchema = z
  .object({
    route: z.enum(ROUTES),
    title: text(STEP_LIMITS.title),
    intent: text(STEP_LIMITS.intent),
    acceptance: z.array(text(STEP_LIMITS.criterion)).min(STEP_LIMITS.acceptanceMin).max(STEP_LIMITS.acceptanceMax),
    questions: z.array(text(STEP_LIMITS.question)).max(STEP_LIMITS.questionsMax),
  })
  .strict();
export type DraftBrief = z.infer<typeof DraftBriefSchema>;

/** Build and fix output. Shown in the PR body under "Agent's claim (not verified)". */
export const StepReportSchema = z
  .object({
    summary: text(STEP_LIMITS.reportSummary),
    testsRun: z
      .array(z.object({ command: text(STEP_LIMITS.testCommand), passed: z.boolean() }).strict())
      .max(STEP_LIMITS.testsRunMax),
  })
  .strict();
export type StepReport = z.infer<typeof StepReportSchema>;

export const VERDICTS = ['pass', 'concerns', 'fail'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const CRITERION_MET = ['yes', 'no', 'unclear'] as const;

/** Verify output. A model can only raise the review, never lower it (§6). */
export const ReviewBriefSchema = z
  .object({
    verdict: z.enum(VERDICTS),
    summary: text(STEP_LIMITS.reviewSummary),
    acceptance: z
      .array(
        z
          .object({
            criterion: text(STEP_LIMITS.criterion),
            met: z.enum(CRITERION_MET),
            evidence: z.string().max(STEP_LIMITS.evidence),
          })
          .strict(),
      )
      .max(STEP_LIMITS.acceptanceMax),
    risks: z.array(text(STEP_LIMITS.listItem)).max(STEP_LIMITS.risksMax),
    focus: z.array(text(STEP_LIMITS.listItem)).max(STEP_LIMITS.focusMax),
  })
  .strict();
export type ReviewBrief = z.infer<typeof ReviewBriefSchema>;

export const STEP_OUTPUT_SCHEMAS = {
  triage: DraftBriefSchema,
  build: StepReportSchema,
  fix: StepReportSchema,
  verify: ReviewBriefSchema,
} as const satisfies Record<StepKind, z.ZodType>;
export type StepOutput<K extends StepKind> = z.infer<(typeof STEP_OUTPUT_SCHEMAS)[K]>;

/**
 * The JSON Schema given to the harness (`--json-schema`) for a step kind. Derived from the Zod
 * shape, so the agent's contract and the service's validation cannot drift. The service still
 * validates with Zod: the harness's own schema check is not trusted.
 */
export function stepOutputJsonSchema(kind: StepKind): Record<string, unknown> {
  const schema = z.toJSONSchema(STEP_OUTPUT_SCHEMAS[kind]) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

// ---- inputs (what `get_step_input` returns) ----

/** The accepted brief as a run sees it: the stored snapshot, masked. No route, no questions. */
export const BriefInputSchema = z
  .object({
    title: text(STEP_LIMITS.title),
    intent: text(STEP_LIMITS.intent),
    acceptance: z.array(text(STEP_LIMITS.criterion)).min(STEP_LIMITS.acceptanceMin).max(STEP_LIMITS.acceptanceMax),
  })
  .strict();
export type BriefInput = z.infer<typeof BriefInputSchema>;

/** Check statuses as the forge reports them (check runs and commit statuses merged). */
export const CHECK_STATUSES = ['pending', 'success', 'failure', 'neutral'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const BuildInputSchema = z
  .object({ kind: z.literal('build'), key: WorkItemKeySchema, app: AppNameSchema, brief: BriefInputSchema })
  .strict();
export type BuildInput = z.infer<typeof BuildInputSchema>;

export const FixInputSchema = z
  .object({
    kind: z.literal('fix'),
    key: WorkItemKeySchema,
    app: AppNameSchema,
    brief: BriefInputSchema,
    failedChecks: z
      .array(
        z.object({ name: text(STEP_LIMITS.checkName), conclusion: z.enum(CHECK_STATUSES) }).strict(),
      )
      .max(STEP_LIMITS.failedChecksMax),
    /** The owner's "request changes" review, masked. Absent when the fix is for red checks only. */
    reviewText: z.string().max(STEP_LIMITS.reviewText).optional(),
  })
  .strict();
export type FixInput = z.infer<typeof FixInputSchema>;

export const VerifyInputSchema = z
  .object({
    kind: z.literal('verify'),
    key: WorkItemKeySchema,
    brief: BriefInputSchema,
    baseSha: ShaSchema,
    headSha: ShaSchema,
    /** Unified diff base..head, at most `STEP_LIMITS.diffBytes` UTF-8 bytes. */
    diff: z.string(),
    diffTruncated: z.boolean(),
    checks: z.array(z.object({ name: text(STEP_LIMITS.checkName), status: z.enum(CHECK_STATUSES) }).strict()),
  })
  .strict();
export type VerifyInput = z.infer<typeof VerifyInputSchema>;

/** `factory start`: the attended session reads the same brief through a session token. */
export const SessionInputSchema = z
  .object({ kind: z.literal('session'), key: WorkItemKeySchema, app: AppNameSchema, brief: BriefInputSchema })
  .strict();
export type SessionInput = z.infer<typeof SessionInputSchema>;

export const StepInputSchema = z.discriminatedUnion('kind', [
  BuildInputSchema,
  FixInputSchema,
  VerifyInputSchema,
  SessionInputSchema,
]);
export type StepInput = z.infer<typeof StepInputSchema>;
