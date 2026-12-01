// The v0.8 auto-merge blockers (plan-v0.8 3.2, 3.4, §5; inv-71, inv-75), added to v0.5's report
// after `Gates.autoMergeReport`, at the tier and again at merge:
// - `non-member`: the item was gated (a polled item no level-holder created). One-way on the item,
//   so every report of its fix carries it, whoever accepted the brief later (inv-71).
// - `no-owner`: nobody named for `.factory/**` merged or accepted for 8 weeks, or CODEOWNERS names
//   nobody (`owner.ts`; `@asf/heartbeat`'s `applyNoOwner`). Unreadable facts count as no owner.
// - `below-ship`: the run's accountable person holds Build, not Ship (request ahead-v08-people 1).
//   A requester whose level cannot be read now counts as below Ship.
// Report only (inv-43, call 9): each can add a blocker and none removes one or sets `would`.
import { AUTO_MERGE_BLOCKERS, type AutoMergeBlocker, type OwnerStatus, type WorkItem } from '@asf/api';
import { applyNoOwner } from '@asf/heartbeat';
import type { AutoMergeReport, ServiceContext } from '../context.js';
import { itemBlockers as gateBlockers } from '../items/index.js';
import { levelsOn } from '../run/level.js';

/** The facts of the item a run pull request works on (`WorkItem`'s v0.8 fields). */
export interface LaunchItemFacts {
  gated?: WorkItem['gated'] | undefined;
  trackerId?: WorkItem['trackerId'] | undefined;
  requester?: WorkItem['requester'] | undefined;
}

/**
 * `gated` read the stricter way: true is true; a tracker item whose flag the store did not report
 * is read as gated (it can only add the blocker); an `ASF-n` item from before v0.8 is not.
 */
export function isGated(item: LaunchItemFacts): boolean {
  if (item.gated === true) return true;
  return item.gated === undefined && item.trackerId !== undefined && item.trackerId !== null;
}

/** Adds blockers to a report: the union, in `AUTO_MERGE_BLOCKERS` order; `would` only with none. */
export function addBlockers(report: AutoMergeReport, add: readonly AutoMergeBlocker[]): AutoMergeReport {
  const all = new Set<string>([...report.blockers, ...add]);
  // A report that said "no" with no reason stays "no" (as `joinReports` reads it).
  if (!report.would && report.blockers.length === 0) all.add('data-unavailable');
  const blockers = AUTO_MERGE_BLOCKERS.filter((b) => all.has(b));
  return { would: blockers.length === 0, blockers };
}

/** The no-owner rule on a report, through the heartbeat's own function, kept in api order. */
export function withNoOwner(report: AutoMergeReport, status: OwnerStatus): AutoMergeReport {
  const applied = applyNoOwner({ would: report.would, blockers: [...report.blockers] }, status);
  return addBlockers(report, applied.blockers as AutoMergeBlocker[]);
}

/**
 * `below-ship` for an item with an accountable person (`requester`, an opaque ID): the level read
 * now (`People.stepStart`) must be Ship. Items from before v0.8 (no `requester`: the owner's
 * single-person path) and items with none (event and agent items) add nothing here; agent items
 * are already `agent-raised`.
 */
export async function belowShip(
  ctx: Pick<ServiceContext, 'people'> & Partial<Pick<ServiceContext, 'factory'>>,
  item: LaunchItemFacts,
): Promise<boolean> {
  if (item.requester === undefined || item.requester === null) return false;
  // Without `levels` the configured owner alone acts (v0.7's rule, Ship by definition): the
  // requester is that owner, so there is no level to fall short of (as `run/level.ts` reads it).
  const config = ctx.factory?.current();
  if (config && !levelsOn(config)) return false;
  try {
    const r = await ctx.people.stepStart(item.requester);
    return !(r.go && r.level === 'ship');
  } catch {
    return true;
  }
}

/** The run blockers of one item: `non-member` and `below-ship`. */
export async function itemBlockers(
  ctx: Pick<ServiceContext, 'people'> & Partial<Pick<ServiceContext, 'factory'>>,
  item: LaunchItemFacts,
): Promise<AutoMergeBlocker[]> {
  // V8-4's gate rule (request V8-4 §4), read the stricter way here (`isGated`).
  const out: AutoMergeBlocker[] = [...gateBlockers({ gated: item.gated })];
  if (isGated(item) && !out.includes('non-member')) out.push('non-member');
  if (await belowShip(ctx, item)) out.push('below-ship');
  return out;
}
