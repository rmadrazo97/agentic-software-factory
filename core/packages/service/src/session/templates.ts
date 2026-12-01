// The `factory/review-slot` status the service writes on each lane head (v0.2 §3.2 step 4;
// invariant 15 extended). Fixed text and integers only: no title, branch, path or other forge text
// ever reaches a description, so nothing here needs masking. GitHub caps a description at 140.
import { REVIEW_SLOT_STATUS_CONTEXT } from '@asf/api';
import type { SessionLanePr } from '../context.js';

export interface SlotStatus {
  context: typeof REVIEW_SLOT_STATUS_CONTEXT;
  state: 'success' | 'pending';
  description: string;
}

export const SLOT_STATUS_MAX_LENGTH = 140;

/** Review M2: a slotted head the service could not review (fixed text; the reason is in the service log). */
export const NO_BRIEF_DESCRIPTION = 'in review, but no review brief: this head could not be read; push again';

/** Clamps a count to a safe, short integer for display. */
function count(n: number): number {
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 9999) : 0;
}

/**
 * The status for one lane pull request; `max` is the lane number (0: no `attended` lane).
 * `noBrief` (review M2): the head holds its slot but the service gave up reviewing it (it could
 * not read what the review step needs); the person pushes again or reads the service log.
 */
export function slotStatus(
  p: Pick<SessionLanePr, 'slot' | 'ahead'>,
  max: number,
  o: { noBrief?: boolean } = {},
): SlotStatus {
  if (p.slot === 'held' && o.noBrief === true) {
    return { context: REVIEW_SLOT_STATUS_CONTEXT, state: 'success', description: NO_BRIEF_DESCRIPTION };
  }
  if (p.slot === 'held') return { context: REVIEW_SLOT_STATUS_CONTEXT, state: 'success', description: 'in review' };
  if (max <= 0)
    return {
      context: REVIEW_SLOT_STATUS_CONTEXT,
      state: 'pending',
      description: 'waiting: no session lane number in .factory/factory.yaml',
    };
  return {
    context: REVIEW_SLOT_STATUS_CONTEXT,
    state: 'pending',
    description: `waiting for a review slot, ${count(p.ahead)} ahead (lane number ${count(max)})`,
  };
}
