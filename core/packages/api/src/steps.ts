// Step input and output shapes (plan §6). Every step is one sandbox lifetime. Outputs are
// validated with these shapes after `parseResult`, then every string is masked. Inputs reach
// the agent only through the MCP tool `get_step_input` (never argv, environment or a file).
import { z } from 'zod';
import { AppNameSchema, RepoSchema, ShaSchema, WorkItemKeySchema } from './ids.js';
import { ITEM_ROUTES, ROUTES } from './states.js';

/**
 * Steps the service runs in a sandbox. `session` is not a step: it is `factory start`.
 * v0.3: `spec` (routes Spec and Program, plan-v0.3 §3.1, §3.2: questions or a spec) and
 * `onboard` (§3.4: one step in a checkout of the new repo, returning `OnboardReport`).
 */
export const STEP_KINDS = ['triage', 'build', 'fix', 'verify', 'spec', 'onboard'] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const StepKindSchema = z.enum(STEP_KINDS);

/** Kinds `get_step_input` serves: every step but triage, plus the attended `session`. */
export const INPUT_KINDS = ['build', 'fix', 'verify', 'session', 'spec', 'onboard'] as const;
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
  /** v0.3 §3.1 *(ours)*: fixed turns of a `spec` step. */
  specTurns: 40,
  /** v0.3 §3.1: one answer's text (`answer` action, `SpecInput.answers[].answer`). */
  answer: 1000,
  /** v0.3 §3.2 *(ours)*: a Program's `spec` step returns 1 to 5 specs. */
  specsMax: 5,
  /** v0.3 §3.4: `OnboardReport.commands` and `.gaps`. */
  onboardCommandsMax: 10,
  onboardCommand: 200,
  onboardGapsMax: 10,
  onboardGap: 300,
  /** v0.3 §3.4 (onboarding §1): every `AGENTS.md` the `onboard` step writes, in lines, all together. */
  agentsMdLinesMax: 400,
  /** v0.3 §3.4: `OnboardReport.agentsMd` lists at most this many paths. */
  agentsMdFilesMax: 20,
  /** A repo-relative path a step reports (spec paths, `AGENTS.md` paths). */
  reportedPath: 300,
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

/**
 * A brief body as stored (`briefs.body`): triage's draft shape, but `route` may also be a
 * service route (v0.3 §3.4: an `onboard` item's fixed-template brief). Triage still returns
 * `DraftBriefSchema` only (its `--json-schema`), so triage can never produce `onboard`.
 */
export const BriefBodySchema = DraftBriefSchema.extend({ route: z.enum(ITEM_ROUTES) }).strict();
export type BriefBody = z.infer<typeof BriefBodySchema>;

const criteria = z.array(text(STEP_LIMITS.criterion)).min(STEP_LIMITS.acceptanceMin).max(STEP_LIMITS.acceptanceMax);
/** A repo-relative path with `/` separators: no empty, `.` or `..` segment, no backslash or NUL. */
const relPath = z
  .string()
  .min(1)
  .max(STEP_LIMITS.reportedPath)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !p.includes('\\') &&
      !p.includes('\0') &&
      p.split('/').every((s) => s !== '' && s !== '.' && s !== '..'),
    'a repo-relative path',
  );

/** One parked question (v0.3 §3.1 step 1): its text and the step's recommended answer. */
export const SpecQuestionSchema = z
  .object({ text: text(STEP_LIMITS.question), recommended: text(STEP_LIMITS.question) })
  .strict();
export type SpecQuestion = z.infer<typeof SpecQuestionSchema>;

/**
 * One spec of a `spec` step (v0.3 §3.1, §3.2). `path` is where the step wrote it: exactly
 * `specs/<key>/SPEC.md` on route Spec, `specs/<key>/<n>-<slug>.md` on route Program
 * (`specPath`, `programSpecPath`); the service checks it. Program children are made from
 * `title`, `intent` and `acceptance` (validated, masked), never from the file.
 */
export const SpecEntrySchema = z
  .object({ path: relPath, title: text(STEP_LIMITS.title), intent: text(STEP_LIMITS.intent), acceptance: criteria })
  .strict();
export type SpecEntry = z.infer<typeof SpecEntrySchema>;

/**
 * `spec` step output (v0.3 §3.1 step 1): `questions` (1 to 5, each with a recommended answer;
 * parks the run, a second round fails `harness`) or `spec`. `acceptance` is the run's criteria
 * after the spec: compared canonically with the accepted brief's (step 6); a difference stores a
 * new draft version and waits `(accept)`. Route Spec has exactly one entry in `specs`.
 */
export const SpecOutputSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('questions'),
      questions: z.array(SpecQuestionSchema).min(1).max(STEP_LIMITS.questionsMax),
    })
    .strict(),
  z
    .object({
      status: z.literal('spec'),
      summary: text(STEP_LIMITS.reportSummary),
      acceptance: criteria,
      specs: z.array(SpecEntrySchema).min(1).max(STEP_LIMITS.specsMax),
    })
    .strict(),
]);
export type SpecOutput = z.infer<typeof SpecOutputSchema>;

/**
 * The `--json-schema` shape of a `spec` step: one object (a harness's structured output wants an
 * object at the root, not a union), every field but `status` optional. Only the schema the
 * agent sees; the service validates with `SpecOutputSchema`, which refuses a mixed answer.
 */
const SpecOutputWireSchema = z
  .object({
    status: z.enum(['questions', 'spec']),
    questions: z.array(SpecQuestionSchema).min(1).max(STEP_LIMITS.questionsMax).optional(),
    summary: text(STEP_LIMITS.reportSummary).optional(),
    acceptance: criteria.optional(),
    specs: z.array(SpecEntrySchema).min(1).max(STEP_LIMITS.specsMax).optional(),
  })
  .strict();

/** What a command in an `OnboardReport` is for. */
/**
 * v0.5 3.4 step 4: the onboarding gap codes the service computes itself, from `Forge.readProtected`
 * (the two workflow files) and `BranchRules.requiredChecks`, and renders beside the agent's
 * `OnboardReport.gaps`. Never read from the step's report: an agent cannot report a gate as present.
 * With `requiredChecks` null (the forge does not say), `code-health-not-required` is reported
 * (fail closed) and the rendering says to check by hand (S5-2).
 */
export const ONBOARD_GAP_CODES = [
  'code-health-job-missing',
  'code-health-not-required',
  'diff-coverage-missing',
] as const;
export type OnboardGapCode = (typeof ONBOARD_GAP_CODES)[number];

export const ONBOARD_COMMAND_KINDS = ['install', 'build', 'test', 'lint', 'format', 'run'] as const;
/** v0.3 §3.4 (onboarding §1): level 1, no lane trigger yet; level 2, `request` allowed. */
export const ONBOARD_LEVELS = [1, 2] as const;
export type OnboardLevel = (typeof ONBOARD_LEVELS)[number];

/**
 * `onboard` step output (v0.3 §3.4 step 4): fixed fields from the pack's fixed scripts, as the
 * agent reports them (a claim; the person merging the control pull request checks it, §7).
 * `secretFindings` is a count only: a finding's text never leaves the sandbox, and any finding
 * opens no pull request. `command` and `gaps` are masked, scanned for hidden text and rendered
 * as code spans only. `agentsMd` lists the `AGENTS.md` files the step wrote.
 */
export const OnboardReportSchema = z
  .object({
    level: z.union([z.literal(1), z.literal(2)]),
    commands: z
      .array(z.object({ kind: z.enum(ONBOARD_COMMAND_KINDS), command: text(STEP_LIMITS.onboardCommand) }).strict())
      .max(STEP_LIMITS.onboardCommandsMax),
    baseline: z
      .object({
        /** The build as found passed. */
        build: z.boolean(),
        /** Tests failing in all three baseline runs. */
        failing: z.number().int().nonnegative(),
        /** Tests that passed and failed across the three runs. */
        flaky: z.number().int().nonnegative(),
      })
      .strict(),
    secretFindings: z.number().int().nonnegative(),
    gaps: z.array(text(STEP_LIMITS.onboardGap)).max(STEP_LIMITS.onboardGapsMax),
    agentsMd: z
      .array(relPath.refine((p) => p === 'AGENTS.md' || p.endsWith('/AGENTS.md'), 'an AGENTS.md path'))
      .max(STEP_LIMITS.agentsMdFilesMax),
  })
  .strict();
export type OnboardReport = z.infer<typeof OnboardReportSchema>;

export const STEP_OUTPUT_SCHEMAS = {
  triage: DraftBriefSchema,
  build: StepReportSchema,
  fix: StepReportSchema,
  verify: ReviewBriefSchema,
  spec: SpecOutputSchema,
  onboard: OnboardReportSchema,
} as const satisfies Record<StepKind, z.ZodType>;
export type StepOutput<K extends StepKind> = z.infer<(typeof STEP_OUTPUT_SCHEMAS)[K]>;

/** Where a kind's `--json-schema` comes from, when it differs from its validation schema. */
const STEP_OUTPUT_WIRE_SCHEMAS: Partial<Record<StepKind, z.ZodType>> = { spec: SpecOutputWireSchema };

/**
 * The JSON Schema given to the harness (`--json-schema`) for a step kind. Derived from the Zod
 * shape, so the agent's contract and the service's validation cannot drift. The service still
 * validates with Zod: the harness's own schema check is not trusted. Always an object at the
 * root (`spec`'s union is flattened, see `SpecOutputWireSchema`).
 */
export function stepOutputJsonSchema(kind: StepKind): Record<string, unknown> {
  const schema = z.toJSONSchema(STEP_OUTPUT_WIRE_SCHEMAS[kind] ?? STEP_OUTPUT_SCHEMAS[kind]) as Record<string, unknown>;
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

/**
 * v0.3 §3.1 step 7: the spec a `build` (or `verify`) step works from, when the run is on route
 * Spec: `specs/<key>/SPEC.md` on the run branch. Absent on every other route.
 */
const specPathField = relPath.optional();

export const BuildInputSchema = z
  .object({
    kind: z.literal('build'),
    key: WorkItemKeySchema,
    app: AppNameSchema,
    brief: BriefInputSchema,
    specPath: specPathField,
  })
  .strict();
export type BuildInput = z.infer<typeof BuildInputSchema>;

export const FixInputSchema = z
  .object({
    kind: z.literal('fix'),
    key: WorkItemKeySchema,
    app: AppNameSchema,
    brief: BriefInputSchema,
    failedChecks: z
      .array(z.object({ name: text(STEP_LIMITS.checkName), conclusion: z.enum(CHECK_STATUSES) }).strict())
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
    /** v0.3: the run's `specs/<key>/SPEC.md`, on route Spec only. */
    specPath: specPathField,
  })
  .strict();
export type VerifyInput = z.infer<typeof VerifyInputSchema>;

/** `factory start`: the attended session reads the same brief through a session token. */
export const SessionInputSchema = z
  .object({ kind: z.literal('session'), key: WorkItemKeySchema, app: AppNameSchema, brief: BriefInputSchema })
  .strict();
export type SessionInput = z.infer<typeof SessionInputSchema>;

/**
 * v0.3 §3.1: the requester's answers as a `spec` step reads them: each parked question (by its
 * 1-based `n`) with the answer, masked (a `recommended` answer resolved to the question's own
 * recommendation). Also the body of the `answer` text row (`ParkedAnswersSchema`).
 */
const SpecAnswersSchema = z
  .array(
    z
      .object({
        n: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
        question: text(STEP_LIMITS.question),
        answer: text(STEP_LIMITS.answer),
      })
      .strict(),
  )
  .min(1)
  .max(STEP_LIMITS.questionsMax);

/** v0.3 §3.1, §3.2: the two layouts a `spec` step writes (request V3-4). */
export const SPEC_ROUTES = ['spec', 'program'] as const satisfies readonly (typeof ITEM_ROUTES)[number][];
export type SpecRoute = (typeof SPEC_ROUTES)[number];

/**
 * v0.3 §3.1: a `spec` step's input. `specDir` is `specs/<key>` (`specDir(key)`), where the step
 * writes. `route` (request V3-4) says which layout: `spec` writes `<specDir>/SPEC.md` alone,
 * `program` writes 1 to 5 `<specDir>/<n>-<slug>.md` (publish scopes the write by it). `answers`
 * is set on the second `spec` step of a run, after `answer`: each parked question (by its
 * 1-based `n`) with the requester's answer, masked; it reaches the agent only here (invariant 21:
 * in no argv, file or log row).
 */
export const SpecInputSchema = z
  .object({
    kind: z.literal('spec'),
    key: WorkItemKeySchema,
    app: AppNameSchema,
    brief: BriefInputSchema,
    specDir: relPath,
    route: z.enum(SPEC_ROUTES),
    answers: SpecAnswersSchema.optional(),
  })
  .strict();
export type SpecInput = z.infer<typeof SpecInputSchema>;

// ---- v0.3 stored texts (one `run_text` row each, masked JSON; requests V3-9, V3-14) ----

/**
 * The `question` text row of a parked run (§3.1 step 2; `runs.question_text_id`): the parked
 * questions in order, question `n` at index `n - 1`. Written by the run module (`Parked.park`),
 * read by intake (`answer`, the `question` row) and status. Masked before it is stored.
 */
export const ParkedQuestionsSchema = z.array(SpecQuestionSchema).min(1).max(STEP_LIMITS.questionsMax);
export type ParkedQuestions = z.infer<typeof ParkedQuestionsSchema>;

/**
 * The `answer` text row (§3.1 step 3; `runs.answer_text_id`): exactly `SpecInput.answers`, every
 * parked question once. Written by intake (`answer`), read by the run module for the next `spec`
 * step's input. Masked before it is stored.
 */
export const ParkedAnswersSchema = SpecAnswersSchema;
export type ParkedAnswers = z.infer<typeof ParkedAnswersSchema>;

/**
 * The `report` text row of a Program run's specs (§3.2; `runs.specs_text_id`, request V3-14): the
 * `spec` step's validated `specs`, `title`, `intent` and `acceptance` masked. Written by the run
 * module after the paths are checked and before publish; read on the merge by `Programs.spawn`,
 * which re-validates it and makes one child per entry. Never re-read from the published files.
 */
export const ProgramSpecsSchema = z.array(SpecEntrySchema).min(1).max(STEP_LIMITS.specsMax);
export type ProgramSpecs = z.infer<typeof ProgramSpecsSchema>;

/**
 * v0.3 §3.4 step 3: an `onboard` step's input. `repo` is the new repo (its checkout is the
 * worktree); `scriptsDir` is where the pack's fixed scripts (`detect`, `baseline`,
 * `secret-scan`, `level`) arrive beside the worktree, relative to the step's working directory
 * (e.g. `../kit/scripts`). The step may write only `AGENTS.md` files (`STEP_WRITE_SCOPE`).
 */
export const OnboardInputSchema = z
  .object({ kind: z.literal('onboard'), app: AppNameSchema, repo: RepoSchema, scriptsDir: z.string().min(1).max(200) })
  .strict();
export type OnboardInput = z.infer<typeof OnboardInputSchema>;

export const StepInputSchema = z.discriminatedUnion('kind', [
  BuildInputSchema,
  FixInputSchema,
  VerifyInputSchema,
  SessionInputSchema,
  SpecInputSchema,
  OnboardInputSchema,
]);
export type StepInput = z.infer<typeof StepInputSchema>;
