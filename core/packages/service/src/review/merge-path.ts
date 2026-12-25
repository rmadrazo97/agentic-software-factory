// Q-M1, Q-M2 (whole-release review): who ships a change that waits for review, in fixed words for
// the item's issue and for a reply to an `/approve` that cannot act. Three answers:
//   - `auto`: the service may merge it by itself (decision 68 / AU-5: the lowest tier, the switch on,
//     a review-optional repo, no person-only start) and its risk is within `autoMergeMaxRisk`;
//   - `approve`: the same, but its risk is above the limit: one authorized `/approve` ships it;
//   - `person`: nothing the service does merges it; a person approves and merges it on GitHub.
// The status comment reads this from the applied Policy and the run as stored (the PR's head is not
// read); `tryAutoMerge` reads every fact again and is the one that acts. Nothing here is text from
// the brief, a comment or the agent.
import {
  type AutoMergeRefusal,
  type EffectiveConfig,
  effectiveRisk,
  type Run,
  riskWithin,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { autoMergeModeOf, isLowestTier, reviewsOptional } from '../gates/auto-merge.js';
import { needsPersonToMerge } from './needs-person.js';

/** Why only a person can ship the change (each a fixed line, `PERSON_WHY_LINES`). */
export const PERSON_WHYS = [
  'manual',
  'never-auto',
  'not-lowest-tier',
  'reviews-required',
  'builds-on-other-work',
  'protected-path',
  'check-weakening',
  'not-accepted',
  // Decision 103: `tryAutoMerge` and the status comment read it (`planWriters`).
  'plan-by-non-writer',
  'agent-changes',
  'blocked',
  // T-L3: a conflict with the base while conflict fixes are off.
  'conflict',
] as const;
export type PersonWhy = (typeof PERSON_WHYS)[number];

/** One plain line per reason, no ending stop (fixed words only). */
export const PERSON_WHY_LINES: Readonly<Record<PersonWhy, string>> = {
  manual: 'the factory does not merge changes by itself here',
  'never-auto': 'onboarding and program changes are always merged by a person',
  'not-lowest-tier': 'it is not in the lowest-risk review tier, so a person reviews it',
  'reviews-required': "this repository requires a person's review",
  'builds-on-other-work': 'it builds on earlier work that a person has not merged yet, so a person merges it',
  'protected-path': 'it changes files that only a person may merge',
  'check-weakening': 'it changes how the checks run, so a person reviews it',
  'not-accepted': 'its plan was not approved by the owner or a standing rule',
  'plan-by-non-writer':
    'someone without write access approved or changed its plan, so a person with write access merges it',
  'agent-changes': 'the review agent asked for changes',
  blocked: "a merge check needs a person (see the pull request's review comment)",
  conflict: 'the change conflicts with the main branch',
};

export type MergePath = { kind: 'auto' } | { kind: 'approve' } | { kind: 'person'; why: PersonWhy };

/** Onboarding and Program runs are merged by a person only (`merge.ts` `neverMerged`, `hasMergeHook`). */
function personRoute(item: Pick<WorkItem, 'route'>): boolean {
  return item.route === 'onboard' || item.route === 'program';
}

/**
 * Who ships `run`'s change once it waits for review (see the header). Never throws: a fact that
 * cannot be read gives `person` (the status comment then asks for a person, as before Q-M2).
 */
export async function reviewMergePath(
  d: Pick<ServiceContext, 'store'>,
  m: { config: EffectiveConfig | null; item: Pick<WorkItem, 'route'>; run: Run },
): Promise<MergePath> {
  const { config, item, run } = m;
  if (!config) return { kind: 'person', why: 'manual' };
  if (personRoute(item)) return { kind: 'person', why: 'never-auto' };
  if (autoMergeModeOf([config]) === null) return { kind: 'person', why: 'manual' };
  if (!isLowestTier(run)) return { kind: 'person', why: 'not-lowest-tier' };
  if (!reviewsOptional([config], run.app)) return { kind: 'person', why: 'reviews-required' };
  const needs = await needsPersonToMerge(d, run);
  if (needs !== null) return { kind: 'person', why: needs === 'undo' ? 'manual' : 'builds-on-other-work' };
  const limit = config.policy.autoMergeMaxRisk;
  if (limit === undefined) return { kind: 'auto' };
  try {
    const brief = await d.store.getBrief(run.briefId);
    // Unclassified is held by the risk gate (fail closed): one `/approve` ships it.
    if (!brief || brief.body.risk === undefined) return { kind: 'approve' };
    const r = effectiveRisk(brief.body, { areas: config.policy.areas, app: run.app });
    return riskWithin(r.risk, limit) ? { kind: 'auto' } : { kind: 'approve' };
  } catch {
    return { kind: 'approve' };
  }
}

/**
 * The reason a person must act, from a `merge.auto` refusal, or null when the refusal may clear by
 * itself (CI still running, a head that moved, an unreadable fact, a conflict the conflict comment
 * covers, a pause or kill a person made) or is `risk` alone (an `/approve`, `riskOnly`).
 * `agentChanges`: the review agent's latest row for the head asked for changes (an
 * `agent-review-missing` with no verdict yet, or a failed agent, is not a person's: Q-M6 says that).
 * `conflict` (T-L3): the pull request conflicts with its base now (the forge says `mergeable:
 * false`, not "still computing") and conflict fixes are off, so no conflict comment comes.
 */
export function personWhyOfRefusals(
  refusals: readonly AutoMergeRefusal[],
  agentChanges: boolean,
  conflict = false,
): PersonWhy | null {
  const has = (r: AutoMergeRefusal) => refusals.includes(r);
  if (has('protected-path')) return 'protected-path';
  if (has('check-weakening')) return 'check-weakening';
  if (has('reviews-required') || has('branch-rules')) return 'reviews-required';
  if (has('not-lowest-tier')) return 'not-lowest-tier';
  // T-L5: `not-accepted` beside `data-unavailable` may be an acceptor that could not be read
  // (`AcceptorUnreadable`): transient, read again on the next tick.
  if (has('not-accepted') && !has('data-unavailable')) return 'not-accepted';
  if (has('agent-review-missing') && agentChanges) return 'agent-changes';
  if (has('report-blocked')) return 'blocked';
  if (has('not-mergeable') && conflict) return 'conflict';
  return null;
}

/** Q-M1: the one reply to an `/approve` that cannot ship the change (fixed text and the link). */
export function approveReplyText(why: PersonWhy, url: string | null): string {
  const where = url ? `on GitHub: ${url}` : 'on GitHub';
  return `\`/approve\` cannot ship this change: ${PERSON_WHY_LINES[why]}. A person approves and merges the pull request ${where}`;
}
