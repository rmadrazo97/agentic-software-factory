// Context pull request split (docs/context/context-pr-split.md, WP1): the contract only. A split run's
// own notes (the recent note and the numbered decision notes) wait on a branch of their own and
// open as a second pull request after the code pull request merges; the factory may merge that
// one alone under `policy.spec.context.autoMerge`. Nothing here is read or written yet: the
// branch prefix, the caps, the six log rows' shapes (3.8) and the reason codes. Rows hold codes,
// SHAs, numbers and the branch name only, never a note's text or path.
import { z } from 'zod';
import { CONTEXT_AUTO_MERGE_SETTING } from './context-review.js';
import { BranchNameSchema, ShaSchema } from './ids.js';
import { FACTORY_BRANCH_PREFIX } from './paths.js';
import { TEXT_TTL_DAYS } from './states.js';

/**
 * Where a split run's notes wait (3.2): `factory/context-run/<key>-<run id>`, one branch per run.
 * Inside `factory/**`, the only space the App may push to, and never under the curator's
 * `factory/context-review/`, whose open pull requests the curator counts as its own.
 */
export const CONTEXT_RUN_BRANCH_PREFIX = `${FACTORY_BRANCH_PREFIX}context-run/`;

/** The context branch of one run. */
export function contextRunBranch(key: string, runId: string): string {
  return `${CONTEXT_RUN_BRANCH_PREFIX}${key}-${runId}`;
}

/** True for a branch name under `CONTEXT_RUN_BRANCH_PREFIX`. */
export function isContextRunBranch(branch: string): boolean {
  return branch.startsWith(CONTEXT_RUN_BRANCH_PREFIX) && branch.length > CONTEXT_RUN_BRANCH_PREFIX.length;
}

// ---- Caps and spacing (3.4, 3.7) ----

/** A context pull request the factory merges adds at most this many files, all reserved notes (3.4; deletions of expired recent notes are ruled separately). */
export const CONTEXT_SPLIT_MAX_FILES = 6;
/** ... and adds at most this many lines. */
export const CONTEXT_SPLIT_MAX_ADDED_LINES = 80;
/** Per repo: open run-context pull requests the factory may merge. One that waits for a person does not count. */
export const CONTEXT_SPLIT_MAX_OPEN_PER_REPO = 3;
/** Per app: the factory merges at most one context pull request in this span. */
export const CONTEXT_SPLIT_MERGE_SPACING_MINUTES = 10;
/** Per pull request: at most one merge attempt in this span. */
export const CONTEXT_SPLIT_ATTEMPT_SPACING_MINUTES = 5;
/** After this many days of refused attempts the factory stops and the pull request waits for a person. */
export const CONTEXT_SPLIT_ATTEMPT_DAYS = 7;
/** The pass that opens and merges context pull requests runs at most once in this span (3.3). */
export const CONTEXT_SPLIT_PASS_SPACING_MINUTES = 5;
/** A context pull request open longer than this, or notes lost, gets one needs-you line (3.7). */
export const CONTEXT_SPLIT_NEEDS_YOU_DAYS = 3;
/**
 * Candidates are runs that ended in this many days: after it the recent note has expired and the
 * stored answers are gone (`TEXT_TTL_DAYS`).
 */
export const CONTEXT_SPLIT_WINDOW_DAYS = TEXT_TTL_DAYS;

// ---- Reason codes ----

/**
 * Why a run was split or not, decided once at its first publish (3.1, 3.5): the app is marked
 * `reviews: optional` and its rules hold (`split`, the only reason with `split: true`), the app's
 * reviews are required, its rules do not hold decision 75, the rules could not be read, or the
 * publish is an undo or take-back, which is exactly the tree its owner accepted.
 */
export const CONTEXT_SPLIT_DECIDED_REASONS = [
  'split',
  'reviews-required',
  'rules-not-held',
  'rules-unreadable',
  'take-back',
] as const;
export type ContextSplitDecidedReason = (typeof CONTEXT_SPLIT_DECIDED_REASONS)[number];

/** Why held notes were lost (3.2): the context push failed, or a redone step found a head it cannot adopt. */
export const CONTEXT_HELD_LOST_REASONS = ['push-failed', 'head-moved'] as const;
export type ContextHeldLostReason = (typeof CONTEXT_HELD_LOST_REASONS)[number];

/**
 * Why a run's context pull request ended without the factory's merge (3.6, 3.7): a person closed
 * it, the code was taken back, the factory stopped after `CONTEXT_SPLIT_ATTEMPT_DAYS` of refusals,
 * or a person merged it.
 */
export const CONTEXT_SPLIT_ENDED_REASONS = ['declined', 'taken-back', 'expired', 'merged-by-person'] as const;
export type ContextSplitEndedReason = (typeof CONTEXT_SPLIT_ENDED_REASONS)[number];

// ---- Log rows (3.8) ----

const ContextRunBranchSchema = BranchNameSchema.refine(isContextRunBranch, {
  message: `a context branch starts with ${CONTEXT_RUN_BRANCH_PREFIX}`,
});
const PrNumberSchema = z.number().int().positive();

/** `LOG_EVENTS['context.split_decided']`: the run's first publish decided whether it is split. */
export const ContextSplitDecidedSchema = z
  .object({ split: z.boolean(), reason: z.enum(CONTEXT_SPLIT_DECIDED_REASONS) })
  .strict()
  .refine((d) => d.split === (d.reason === 'split'), { message: 'split exactly with reason split' });

/** `LOG_EVENTS['context.held']`: a publish of a split run; its notes wait at `headSha` for the code at `codeHeadSha`. */
export const ContextHeldSchema = z
  .object({ branch: ContextRunBranchSchema, headSha: ShaSchema, codeHeadSha: ShaSchema })
  .strict();

/** `LOG_EVENTS['context.held_lost']`: the split ended for the whole run; its notes are not promised. */
export const ContextHeldLostSchema = z.object({ reason: z.enum(CONTEXT_HELD_LOST_REASONS) }).strict();

/** `LOG_EVENTS['context.split']`: the context pull request `pr` was opened after the code pull request `codePr` merged. */
export const ContextSplitOpenedSchema = z
  .object({
    branch: ContextRunBranchSchema,
    headSha: ShaSchema,
    pr: PrNumberSchema,
    codePr: PrNumberSchema,
    /** How many note files it changes. */
    notes: z.number().int().nonnegative(),
  })
  .strict();

/** `LOG_EVENTS['context.merged']`: the factory merged the context pull request under the setting. */
export const ContextMergedSchema = z
  .object({
    pr: PrNumberSchema,
    codePr: PrNumberSchema,
    mergeSha: ShaSchema,
    setting: z.literal(CONTEXT_AUTO_MERGE_SETTING),
  })
  .strict();

/** `LOG_EVENTS['context.split_ended']`: the context pull request ended without the factory's merge. */
export const ContextSplitEndedSchema = z.object({ reason: z.enum(CONTEXT_SPLIT_ENDED_REASONS) }).strict();

// ---- Needs-you (3.7) ----

/**
 * What a `context-pr` needs-you row stands for: the run's context pull request has been open
 * longer than `CONTEXT_SPLIT_NEEDS_YOU_DAYS` (`open`), or the run's notes were lost (`lost`,
 * a `context.held_lost` row: no pull request may exist).
 */
export const CONTEXT_PR_NEEDS_YOU_STATES = ['open', 'lost'] as const;
export type ContextPrNeedsYouState = (typeof CONTEXT_PR_NEEDS_YOU_STATES)[number];
