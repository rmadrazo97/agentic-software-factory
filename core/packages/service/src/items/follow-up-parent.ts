// AU-2: a follow-up item's parent, read from the store and the forge. On its own (it imports only the
// store port), so the status comments (`updates.ts`) and the start checks can read it without an
// import cycle through `follow-up.ts`.
//
// R-M3 (c): a comment follow-up on a parent whose pull request is still open starts from that
// pull request's head (`follow-up-start.ts`), so no standing rule accepts it and the service never
// merges it (`review/needs-person.ts`): a person comments `/accept`. `followUpWaitsForPerson` gives
// the "picked up" status comment the reason in one fixed line (`followUpWaitLine`). Once the parent
// is merged (or its pull request closed), the follow-up starts from the default branch and the rules
// may accept it as any other item.
import type { Run, WorkItem } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { trackerUpdatesOf } from './updates-port.js';

/** The item's newest run with a pull request, and when that pull request was opened; null if none. */
export async function prOf(
  store: Pick<ServiceContext['store'], 'listRuns' | 'listLog'>,
  item: WorkItem,
): Promise<{ run: Run; prNumber: number; openedAt: Date } | null> {
  const runs = await store.listRuns({ workItemId: item.id, limit: 10 });
  const run = runs.find((r) => r.prNumber !== null);
  if (!run || run.prNumber === null) return null;
  const rows = await store.listLog({ runId: run.id, limit: 1_000 });
  const opened = rows.find((r) => r.event === 'publish.done' && r.data.prNumber === run.prNumber);
  return opened ? { run, prNumber: run.prNumber, openedAt: opened.at } : null;
}

/** Why a follow-up's accept waits for a person whatever the rules say (R-M3 (c), S-M1). */
export type FollowUpWait =
  /** It builds on the parent's unmerged pull request (`prNumber`). */
  | { why: 'parent-unmerged'; prNumber: number }
  /** It carries on the owner's change request (AU-3's hand-over). */
  | { why: 'change-request' }
  /** A fact could not be read (fail closed: a person accepts it). */
  | { why: 'unreadable' };

/**
 * R-M3 (c): why this follow-up item waits for a person's `/accept`, or null (not a follow-up, or
 * one that starts from the default branch: the rules may take it). The same reading as
 * `followUpStart`: the parent's newest pull request, open now on the forge.
 */
export async function followUpWaitsForPerson(
  d: Pick<ServiceContext, 'store' | 'forge' | 'factory'>,
  workItemId: string,
): Promise<FollowUpWait | null> {
  const port = trackerUpdatesOf(d.store);
  if (!port) return null;
  try {
    const link = await port.followUpOf(workItemId);
    if (!link) return null;
    if (link.source === 'review') return { why: 'change-request' };
    const [item, parent] = await Promise.all([
      d.store.getWorkItem(workItemId),
      d.store.getWorkItem(link.parentWorkItemId),
    ]);
    // A parent on another app (or gone) gives no head to start from: the default branch.
    if (!item || !parent || parent.app !== item.app) return null;
    if (parent.state === 'merged') return null;
    const pr = await prOf(d.store, parent);
    if (!pr) return null;
    const config = d.factory.current();
    const repo = config && Object.hasOwn(config.apps, item.app) ? config.apps[item.app]?.repo : undefined;
    if (!repo) return { why: 'unreadable' };
    const now = await d.forge.getPR(repo, pr.prNumber);
    return now.state === 'open' ? { why: 'parent-unmerged', prNumber: pr.prNumber } : null;
  } catch {
    return { why: 'unreadable' };
  }
}

/**
 * The one fixed line the "picked up" comment shows for a wait (R-M3 (c)); never tracker text.
 * T-L4: `how.tracker` false (`acceptFromTracker` off): `factory accept <key>` instead of `/accept`
 * here. Absent: `/accept` (as before).
 */
export function followUpWaitLine(w: FollowUpWait, how?: { tracker: boolean; key: string }): string {
  const act = how && !how.tracker ? `accept it with \`factory accept ${how.key}\`` : 'comment `/accept` here';
  switch (w.why) {
    case 'parent-unmerged':
      return `This builds on pull request #${w.prNumber}, which is not merged yet, so a person starts it: ${act}.`;
    case 'change-request':
      return `This carries on a change request on an open pull request, so a person starts it: ${act}.`;
    case 'unreadable':
      return `The factory could not check where this starts, so a person starts it: ${act}.`;
  }
}
