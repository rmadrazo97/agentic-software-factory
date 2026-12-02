// v1.x ASK (plan-v1.x §4 "ASK"; design docs/context "Asking"; V1x contracts design §3): one read-only
// action on every door, answered from certified context with checked quotes, or "not found".
// Moved from `@asf/ask`'s proposed contract. Off by default (inv-X-1, X-3): with `DeployConfig.ask`
// absent no door serves `ask` and a direct call answers `not-enabled`. The action is in
// `OPTIONAL_ACTIONS` (actions.ts), never in the served `ACTIONS` catalogue while off.
import { z } from 'zod';
import { ChatUserKeySchema } from './door.js';
import { ShaSchema } from './ids.js';

export const ASK_LIMITS = {
  /** The card: `ask {question ≤ 1000}` (code points). */
  questionMax: 1000,
  /** Design "Caps": 20 questions per person per day, built in. A rolling 24 hours *(ours)*. */
  perPersonPerDay: 20,
  /** Design "Caps": the log keeps the masked question and cited paths for 30 days. */
  logDays: 30,
  /** *(ours)* Claims the agent may return; more fail the output schema, so the run answers nothing. */
  claimsMax: 10,
  /** *(ours)* A quote: at most this many code points ... */
  quoteMax: 1000,
  /** *(ours)* ... and at least this many after white space folds, ... */
  quoteMin: 12,
  /** *(ours)* ... with this many letters or digits, so `--------` or `| | |` is not a quote. */
  quoteMinAlnum: 8,
  /** *(ours)* The mount: files above this size are left out (counted, never cut). */
  fileMaxBytes: 256 * 1024,
  /** *(ours)* The mount: at most this many files over all repos; more refuses the ask (fail closed). */
  mountMaxFiles: 2000,
  /** *(ours)* The mount: total bytes; more refuses the ask (fail closed). */
  mountMaxBytes: 16 * 1024 * 1024,
  /** *(ours)* Turns for the `ask` step (`STEP_LIMITS.askTurns`). */
  answerTurns: 12,
  /** *(ours)* Wall clock for the `ask` step, seconds (`STEP_LIMITS.askTimeoutSeconds`). */
  answerTimeoutSeconds: 180,
} as const;

/**
 * `DeployConfig.ask` *(ours, plan §8 call 9)*. Present (an empty object) means on, if the locked
 * core pack also holds the `core:answer` agent. No tunable: the cap is built in. Anything else in
 * it fails start-up naming `ask` (X4).
 */
export const DeployAskConfigSchema = z.object({}).strict();
export type DeployAskConfig = z.infer<typeof DeployAskConfigSchema>;

/** The agent the design names; removing it from the pack is the design's own off switch. */
export const ANSWER_AGENT = 'core:answer';

/** `ask {question}`. The question is data (ASK-5): it is masked before it is stored or run. */
export const AskInputSchema = z
  .object({
    question: z
      .string()
      .min(1)
      .refine((s) => [...s].length <= ASK_LIMITS.questionMax, { message: 'question too long' }),
    /** v1.x CHT (C10): the linked person the team door asks for (`ChatUserKeySchema`). */
    chatUser: ChatUserKeySchema.optional(),
  })
  .strict();
export type AskInput = z.infer<typeof AskInputSchema>;

/**
 * Where a claim's file lives: the mount folder, `control` for the control repo or `apps/<app>` for
 * an app repo. An app whose repo is the control repo (`repo: .`) is mounted once, as `control`.
 */
export const ClaimScopeSchema = z.string().regex(/^(?:control|apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,62})$/);
export type ClaimScope = z.infer<typeof ClaimScopeSchema>;

/** One checked quote of a reply (ASK-2). `scope` beside `path`: confirmed (V1x design §3). */
export const AskClaimSchema = z
  .object({
    /** Verbatim from `path@commit`, then masked (ASK-3). No claim text of the agent's own. */
    quote: z
      .string()
      .min(1)
      .max(4 * ASK_LIMITS.quoteMax),
    scope: ClaimScopeSchema,
    path: z.string().min(1).max(1024),
    commit: ShaSchema,
    /** Commits on the protected branch since the file's `source` commit (or its last change). */
    behind: z.number().int().nonnegative(),
    /** `stale_after` has passed, or is unreadable (design "Shared context"). */
    overdue: z.boolean(),
  })
  .strict();
export type AskClaim = z.infer<typeof AskClaimSchema>;

/** `AskReply`: checked quotes, or `notFound` with no claims. Goes to the asker only (ASK-4). */
export const AskReplySchema = z
  .object({
    claims: z.array(AskClaimSchema).max(ASK_LIMITS.claimsMax),
    notFound: z.boolean(),
  })
  .strict()
  .refine((r) => r.notFound === (r.claims.length === 0), { message: 'notFound iff no claims' });
export type AskReply = z.infer<typeof AskReplySchema>;

/**
 * The `ask` step's structured output (`STEP_OUTPUT_SCHEMAS.ask`). The agent returns claims only;
 * the service checks each (ASK-2). Text beside a quote is not accepted.
 */
export const AnswerOutputSchema = z
  .object({
    claims: z
      .array(
        z
          .object({
            quote: z
              .string()
              .min(1)
              .max(ASK_LIMITS.quoteMax * 4),
            /** The mount folder the file is in: `control` or `apps/<app>`. */
            scope: z.string().min(1).max(80),
            path: z.string().min(1).max(1024),
            commit: z.string().min(1).max(80),
          })
          .strict(),
      )
      .max(ASK_LIMITS.claimsMax),
  })
  .strict();
export type AnswerOutput = z.infer<typeof AnswerOutputSchema>;

/**
 * Refusal rules of `ask` (ApiError `rule`), in the order the handler checks them. No message names
 * a repo, path, count or question text.
 * - `not-enabled` (`forbidden`): the module is off.
 * - `not-member` (`forbidden`): an external agent, a non-member or an unlinked chat account (ASK-5).
 * - `hidden-text` (`refused`): the question holds invisible or bidi characters *(ours)*.
 * - `cap-per-day` (`refused`): 20 in the last 24 hours (ASK-4).
 * - `forge-unavailable` (`unavailable`): a read-access check or a read failed (ASK-4).
 * - `mount-too-large` (`refused`): over the mount caps *(ours)*.
 * - `answer-failed` (`unavailable`): the run failed, timed out or broke its output schema.
 */
export const ASK_REFUSALS = [
  'not-enabled',
  'not-member',
  'hidden-text',
  'cap-per-day',
  'forge-unavailable',
  'mount-too-large',
  'answer-failed',
] as const;
export type AskRefusal = (typeof ASK_REFUSALS)[number];
