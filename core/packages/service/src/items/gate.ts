// The item gate (plan-v0.8 3.2, signals 1, inv-71). An item a door created for a level-holder is a
// member item. A polled item is judged by the service only: `Tracker.authorOf` (the forge's record,
// never the text or the tracker's association field) → `People.authorize(…, 'request')` → level.
// A bot, an app, a missing or deleted author, a forge error, a person in no levelled team or one
// whose level cannot be read is a non-member: the item is `gated`, for good. With `access.fromGitHub`
// on, the poll passes the author's role on the item's app's repository instead, and a verdict of
// `unavailable` records nothing: the item is judged again (`poll.ts`).
//
// What `gated` means, everywhere it is read:
// - Triage only (start class `background`: no requester, so v0.7's `stepStartClass` reads `person`),
//   until a member accepts the brief; the accepter then becomes the requester (store's accept).
// - Its fix carries the `non-member` auto-merge blocker in every report (`itemBlockers`), for good.
// - The database refuses `gated` going back to false (`work_items_launch_one_way`).
import type { AuthorOf, AutoMergeBlocker, ItemGateReason, PersonLevel, RunTrigger, WorkItem } from '@asf/api';
import type { People } from '../context.js';

/**
 * The gate's answer for one item. `member` carries the requester's opaque ID (and, AU-1, the level
 * `authorize` read just now: a polled item's `level:<x>` request origin).
 */
export type GateVerdict =
  | { gated: false; requester: string; level?: PersonLevel }
  | { gated: true; reason: ItemGateReason };

/**
 * Judges an item's author. Pure over its two reads; any doubt gates. The caller passes the answer
 * of `authorOf` (which never throws) and a function that authorises a forge ID for `request`.
 */
export async function judgeAuthor(author: AuthorOf, people: Pick<People, 'authorize'>): Promise<GateVerdict> {
  if (author.forgeId === null || author.reason !== 'user') {
    return { gated: true, reason: author.forgeId === null ? author.reason : 'unavailable' };
  }
  if (!Number.isSafeInteger(author.forgeId) || author.forgeId <= 0) return { gated: true, reason: 'missing' };
  let answer: Awaited<ReturnType<People['authorize']>>;
  try {
    answer = await people.authorize(author.forgeId, 'request');
  } catch {
    return { gated: true, reason: 'unavailable' };
  }
  if (answer.ok) return { gated: false, requester: answer.person.opaqueId, level: answer.person.level };
  return { gated: true, reason: answer.rule === 'level-unreadable' ? 'unavailable' : 'no-level' };
}

/** What may start on an item, by stage (inv-71's table: author × trigger × stage). */
export type ItemStage = 'triage' | 'run';

/**
 * Whether `stage` may start on `item` for `trigger`. A gated item starts triage only, on any
 * trigger, until a member has accepted its brief (`memberAccepted`); then its run may start, and
 * the `non-member` blocker still holds (`itemBlockers`). An event item is the service's own and
 * never gated (the database refuses both together).
 */
export function mayStart(
  item: Pick<WorkItem, 'gated'>,
  stage: ItemStage,
  _trigger: RunTrigger,
  memberAccepted: boolean,
): boolean {
  if (!item.gated) return true;
  if (stage === 'triage') return true;
  // A gated item's run needs a member's accept, whatever the trigger says.
  return memberAccepted;
}

/**
 * The item's own auto-merge blockers (inv-71's merge half; V8-6's `autoMergeReport` adds them):
 * `non-member` on a gated item, in every report, for good. An absent `gated` (a record from before
 * v0.8) is a member item.
 */
export function itemBlockers(item: Pick<WorkItem, 'gated'>): AutoMergeBlocker[] {
  return item.gated === true ? ['non-member'] : [];
}
