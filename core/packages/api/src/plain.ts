// V1 plan, item 8: the sentence, who acts next and the percentage every door shows for a request. Its
// own module because both the owner's `status` (`actions.ts`) and the team chat view (`chat.ts`,
// which `actions.ts` imports) carry the fields.
import { z } from 'zod';

/** V1 plan: the longest fixed sentence a door shows as it is (`plain`, `progress.back`, `handOver`). */
export const PLAIN_TEXT_MAX = 300;
/**
 * Who acts next on a request: the factory itself, the person who asked, the owner (who approves),
 * or nobody (it ended). A door may show `you` for the caller; it never shows a name.
 */
export const PLAIN_WHO = ['factory', 'requester', 'owner', 'nobody'] as const;
export type PlainWho = (typeof PLAIN_WHO)[number];
/** The six steps of every request, in order; `percent` is the steps finished out of six. */
export const PROGRESS_STEPS = ['understand', 'plan', 'build', 'check', 'ready', 'live'] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];

/**
 * V1 plan, item 8: what every door says about a request. `plain` is a fixed sentence the service
 * writes (never an agent's or a request's words) and who acts next; `progress` the step it is in,
 * the percentage, and `back`, the fixed sentence why when work went back to an earlier step. The
 * service computes both once. No `progress`: the change was taken back (`takenBackBy`). Both are optional so an
 * older service's answer parses.
 */
export const PlainStatusFields = {
  plain: z
    .object({ text: z.string().min(1).max(PLAIN_TEXT_MAX), who: z.enum(PLAIN_WHO) })
    .strict()
    .optional(),
  progress: z
    .object({
      percent: z.number().int().min(0).max(100),
      step: z.enum(PROGRESS_STEPS),
      back: z.string().min(1).max(PLAIN_TEXT_MAX).optional(),
    })
    .strict()
    .optional(),
} as const;
