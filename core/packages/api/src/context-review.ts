// v1.x CUR (V1x contracts design D3, §4; request ahead-v1x-curator §2): the curator's numbers,
// constants, its `context-review` step input and its output. The input is strict and holds counts,
// paths, line numbers and finding codes only: no field exists for file text, gap text or another
// run's text (CUR-1 is structural). The step runs only on a `schedule` lane whose agent is
// `core:context-review`, while that lane exists in human-merged Policy (X3); nothing here is read
// otherwise (X1).
import { z } from 'zod';
import { ShaSchema } from './ids.js';
import { LaneNameSchema } from './triggers.js';

/**
 * Per-path numbers the service computes with fixed scripts on its own clone (context "The
 * numbers"). Private items are left out before aggregation (CUR-1). A zero citation count is
 * shown, never acted on alone.
 */
export interface ContextCounts {
  /** Pull requests touching the path that were merged. */
  merged: number;
  /** Pull requests touching the path that were closed unmerged. */
  rejected: number;
  /** Merged pull requests touching the path that were later reverted. */
  reverted: number;
  /** Review rounds summed over those pull requests. */
  rounds: number;
  /** Failed required checks by check name (names come from the forge, never from a run). */
  failedChecks: Readonly<Record<string, number>>;
  /** Commits on the protected branch since the file's `source` commit. */
  commitsBehind: number;
  /** Checked `ask` citations of the path (ASK's quote check passed). */
  citations: number;
}

/** Path to counts; the step input carries exactly this, plus paths and finding codes. */
export type ContextCountsByPath = Readonly<Record<string, ContextCounts>>;

/**
 * One row the service's count scripts read (run log and forge). Only numbers and the path survive
 * aggregation: every other field is dropped, and a private row is dropped whole.
 */
export interface ContextCountEvent {
  path: string;
  kind: 'merged' | 'rejected' | 'reverted' | 'failed-check' | 'citation';
  /** True for a private item (security, agent requests): never counted (CUR-1). */
  private: boolean;
  /** Review rounds of the pull request, for `merged` and `rejected`. */
  rounds?: number;
  /** The check's name, for `failed-check`. */
  check?: string;
  /** Anything else on the row (titles, gap text) is ignored by the aggregator. */
  [extra: string]: unknown;
}

/** The agent a curator lane names (CUR switch). */
export const CURATOR_AGENT = 'core:context-review' as const;

/**
 * The policy setting that lets the factory merge the curator's own context pull requests with no
 * person (`policy.spec.context.autoMerge`), as a `merge.auto` row names it.
 */
export const CONTEXT_AUTO_MERGE_SETTING = 'context.autoMerge' as const;
/** The trigger of a curator lane. */
export const CURATOR_TRIGGER = 'schedule' as const;
/** CUR-2: one open curator pull request per repo; the lane budget is capped at this. */
export const CURATOR_MAX_OPEN_PRS = 1;
/** CUR-2 and context "No starvation": a proposal changes at most 20 lines. */
export const CURATOR_MAX_CHANGED_LINES = 20;
/** *(ours)* Longest line a proposal may add, in code points. */
export const CURATOR_MAX_LINE_LENGTH = 400;
/** *(ours)* Longest proposal summary, in code points, after the mask. */
export const CURATOR_MAX_SUMMARY = 200;

/** A repo path as a finding or count carries it: plain characters only, so no prose fits. */
const ContextPathSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9._/@+-]+$/);
const LineSchema = z.number().int().positive();
const CountSchema = z.number().int().nonnegative();

export const ContextCountsSchema = z
  .object({
    merged: CountSchema,
    rejected: CountSchema,
    reverted: CountSchema,
    rounds: CountSchema,
    failedChecks: z.record(z.string().min(1).max(200), CountSchema),
    commitsBehind: CountSchema,
    citations: CountSchema,
  })
  .strict();

/** What a proposal does, in the order the guard and the title name them. */
export const PROPOSAL_KINDS = ['remove-file', 'prune', 'resolve-conflict', 'refresh', 'rule'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const ProposalKindSchema = z.enum(PROPOSAL_KINDS);

const ConflictSideSchema = z.object({ path: ContextPathSchema, line: LineSchema }).strict();

/** One scan finding: paths, line numbers and codes, never file text. */
export const FindingSchema = z.discriminatedUnion('code', [
  z
    .object({
      code: z.literal('orphan-line'),
      path: ContextPathSchema,
      lines: z.array(LineSchema),
      gonePaths: z.array(ContextPathSchema),
    })
    .strict(),
  z
    .object({
      code: z.literal('orphan-file'),
      path: ContextPathSchema,
      reason: z.enum(['scope-gone', 'all-lines-orphan']),
      lineCount: CountSchema,
    })
    .strict(),
  z
    .object({
      code: z.literal('conflict-loser'),
      path: ContextPathSchema,
      lines: z.array(LineSchema),
      winners: z.array(ConflictSideSchema),
      rule: z.enum(['narrower', 'later-merge']),
    })
    .strict(),
  z.object({ code: z.literal('conflict-undecided'), sides: z.array(ConflictSideSchema) }).strict(),
  z
    .object({
      code: z.literal('overdue'),
      path: ContextPathSchema,
      /** The `stale_after` instant (ISO), or null when unreadable. */
      staleAfter: z.iso.datetime().nullable(),
    })
    .strict(),
  z.object({ code: z.literal('needs-rule'), path: ContextPathSchema, fromPaths: z.array(ContextPathSchema) }).strict(),
]);
export type Finding = z.infer<typeof FindingSchema>;

/**
 * v1.x CUR: a `context-review` step's input. Built field by field from the service's plan, so no
 * file text, gap text, other run's text or private item can ride along; the skill reads the
 * certified files itself, in its own mount.
 */
export const ContextReviewInputSchema = z
  .object({
    kind: z.literal('context-review'),
    agent: z.literal(CURATOR_AGENT),
    lane: LaneNameSchema,
    /** The repo's name in the Policy: `control` or an app name. */
    repo: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
    commit: ShaSchema,
    now: z.iso.datetime(),
    limits: z
      .object({
        maxChangedLines: z.literal(CURATOR_MAX_CHANGED_LINES),
        maxOpenPRs: z.literal(CURATOR_MAX_OPEN_PRS),
        filesPerProposal: z.literal(1),
      })
      .strict(),
    counts: z.record(ContextPathSchema, ContextCountsSchema),
    findings: z.array(FindingSchema).max(500),
    selected: z
      .object({ path: ContextPathSchema, kinds: z.array(ProposalKindSchema), lines: z.array(z.number().int()) })
      .strict()
      .nullable(),
  })
  .strict();
export type ContextReviewInput = z.infer<typeof ContextReviewInputSchema>;

const LineEditSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('remove'), line: z.number().int(), expect: z.string() }),
  z.strictObject({ op: z.literal('replace'), line: z.number().int(), expect: z.string(), text: z.string() }),
  z.strictObject({ op: z.literal('insert'), after: z.number().int(), text: z.array(z.string()).min(1).max(20) }),
]);

/**
 * A `context-review` step's output: one file, one change (`delete` or line edits), an optional
 * summary. Nothing a candidate says about review, merging or certification is read: the service's
 * guard grades it (`@asf/curator` `checkCandidate`), and the change publishes with full review.
 */
export const CandidateSchema = z.strictObject({
  path: z.string().min(1).max(512),
  baseCommit: z.string().min(1).max(64),
  change: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('delete') }),
    z.strictObject({ type: z.literal('edit'), edits: z.array(LineEditSchema).min(1).max(40) }),
  ]),
  summary: z.string().max(2000).optional(),
});
export type Candidate = z.infer<typeof CandidateSchema>;
