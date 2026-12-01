// Changed criteria (plan-v0.3 §3.1 step 6, invariant 22): a `spec` step's `acceptance` is
// compared canonically with the accepted brief's. Any difference is a changed contract: a new
// draft version is stored and the run waits `(accept)`; no `build` step runs before a CLI accept.
import {
  ACCEPT_WAIT_EXPIRY_DAYS,
  type Brief,
  type BriefBody,
  briefSha256,
  canonicalJson,
  DRAFT_BRIEF_EXPIRY_DAYS,
  type Mask,
  type Run,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One criterion as compared: masked (the accepted brief is stored masked), Unicode NFC, outer
 * whitespace trimmed and inner runs collapsed. Order and case count *(ours)*: a reordered or
 * recased list is a change, the safer reading of "canonical compare".
 */
export function canonicalCriterion(c: string, mask: Mask): string {
  return mask(c).normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** True when the two criteria lists are the same contract. */
export function sameCriteria(accepted: readonly string[], proposed: readonly string[], mask: Mask): boolean {
  return (
    canonicalJson(accepted.map((c) => canonicalCriterion(c, mask))) ===
    canonicalJson(proposed.map((c) => canonicalCriterion(c, mask)))
  );
}

/** The changed-criteria draft: the accepted body with the step's criteria (masked), nothing else. */
export function changedDraft(accepted: Brief, proposed: readonly string[], mask: Mask): BriefBody {
  return { ...accepted.body, acceptance: proposed.map((c) => canonicalCriterion(c, mask)) };
}

/** Parks the run on `accept` with the changed draft (one transaction in the store). */
export async function parkForAccept(
  ctx: Pick<ServiceContext, 'store' | 'clock' | 'mask'>,
  run: Run,
  accepted: Brief,
  proposed: readonly string[],
): Promise<Run> {
  const draft = changedDraft(accepted, proposed, ctx.mask);
  const now = ctx.clock.now().getTime();
  return ctx.store.parkRun({
    runId: run.id,
    wait: {
      kind: 'accept',
      draft,
      sha256: briefSha256(draft),
      draftExpiresAt: new Date(now + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
    },
    expiresAt: new Date(now + ACCEPT_WAIT_EXPIRY_DAYS * DAY_MS),
    actor: 'service',
  });
}
