// Autonomy AU-3 (docs/poc/plan-autonomy.md §3, §4 line 5): a follow-up item. A change request that
// arrives after a run's review fix budget is used is handed over to a new item instead of failing
// the run. The item is a request like the owner's own (`intake/request.ts`): a tracker item whose
// body is fixed text naming the parent item, the pull request and its head, then the masked review
// text as data. It goes through triage and accept like any other request (comments are data: they
// reach a run only as a request's body, after triage).
//
// Reconcile with AU-2 (agent B): B's owner-comment follow-ups need the same function and a run that
// starts from the pull request's head. Until that lands this creates the item only; its run starts
// from the default branch like any request, and the fixed text names the head to start from.
import type { Repo } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { serialItems } from '../items/lock.js';
import { errorName } from './steps.js';

export interface FollowUpRequest {
  app: string;
  /** The parent item's key. */
  parentKey: string;
  repo: Repo;
  prNumber: number;
  headSha: string;
  /** The change request's text, unmasked (masked here). May be empty. */
  text: string;
}

/** The follow-up's tracker title (fixed text and the parent's key only). */
export function followUpTitle(parentKey: string): string {
  return `Follow-up of ${parentKey}: requested changes`;
}

/** The follow-up's tracker body: fixed text, then the masked request as data. */
export function followUpBody(r: Omit<FollowUpRequest, 'text' | 'app'>, maskedText: string): string {
  return [
    `Follow-up of ${r.parentKey}. Changes were requested on pull request #${r.prNumber} after its fix budget was used.`,
    `Start from the pull request's head, ${r.headSha}, and make the requested changes below.`,
    '',
    '----- REQUESTED CHANGES -----',
    maskedText.trim() === '' ? '(no text)' : maskedText,
  ].join('\n');
}

/**
 * Creates the follow-up item: a tracker item, recorded as the owner's request (`putItemRef`). Null
 * when there is no tracker or it cannot be written: the caller then fails the run as before.
 */
export async function createFollowUp(ctx: ServiceContext, r: FollowUpRequest): Promise<{ key: string } | null> {
  if (!ctx.config.deploy?.tracker) return null;
  const masked = ctx.mask(r.text);
  try {
    const requester = (await ctx.store.personId(ctx.config.owner.id)).id;
    const ref = await serialItems(ctx.tracker, async () => {
      const facts = await ctx.tracker.create({
        kind: 'request',
        app: r.app,
        title: followUpTitle(r.parentKey),
        body: followUpBody(r, masked),
      });
      const put = await ctx.store.putItemRef({
        key: facts.key,
        trackerId: facts.trackerId,
        app: r.app,
        gated: false,
        eventKind: null,
        requester,
        requesterId: ctx.config.owner.id,
        actor: 'service',
      });
      return put.ref;
    });
    return { key: ref.key };
  } catch (err) {
    ctx.log.warn('review.followup_failed', { parentKey: r.parentKey, error: errorName(err) });
    return null;
  }
}
