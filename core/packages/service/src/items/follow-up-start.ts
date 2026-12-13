// AU-2 (docs/poc/plan-autonomy.md §3; proposed decision 87): where a follow-up item's run starts.
// The session hand-over pattern (v0.2 §3.5, `session/handover.ts`) reused for a factory pull request:
// while the parent's pull request is open, the run starts from its head (`session-head`, the parent's
// pull request number as `sessionPr`), after the same hand-over check of its diff (forbidden paths,
// hidden text); once it is merged or closed, from the default branch head (`base`). Any read that
// fails refuses (`unreadable`): never a guessed base. Every other item goes to the wrapped hand-over
// unchanged, so with AU-2 off nothing changes.
import { type FollowUpLink, ShaSchema } from '@asf/api';
import { type Handover, HandoverRefused, type HandoverStart, type ServiceContext } from '../context.js';
import { appRootsOf, denyFor } from '../mounts.js';
import { commitInMirror, mergeBase, scanSessionDiff } from '../session/scan.js';
import { prOf } from './follow-up-parent.js';
import { trackerUpdatesOf } from './updates-port.js';

export type FollowUpStartDeps = Pick<ServiceContext, 'store' | 'forge' | 'factory'>;

async function baseStart(d: FollowUpStartDeps, repo: { owner: string; name: string }): Promise<HandoverStart> {
  try {
    const def = await d.forge.defaultBranch(repo);
    if (!ShaSchema.safeParse(def.sha).success) throw new Error('bad sha');
    return { startFrom: 'base', commit: def.sha, sessionPr: null };
  } catch {
    throw new HandoverRefused('unreadable', null);
  }
}

/** The start of a follow-up item's run on `app` (see the header). */
export async function followUpStart(d: FollowUpStartDeps, link: FollowUpLink, app: string): Promise<HandoverStart> {
  const config = d.factory.current();
  const repo = config && Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (!config || !repo) throw new HandoverRefused('unreadable', null);
  const parent = await d.store.getWorkItem(link.parentWorkItemId);
  // A parent on another app (or gone) gives no head to start from: the default branch.
  if (!parent || parent.app !== app) return baseStart(d, repo);
  const pr = await prOf(d.store, parent);
  if (!pr) return baseStart(d, repo);
  let head: { state: string; headRef: string; headSha: string; number: number };
  try {
    head = await d.forge.getPR(repo, pr.prNumber);
  } catch {
    throw new HandoverRefused('unreadable', pr.prNumber);
  }
  if (head.state !== 'open') return baseStart(d, repo);
  // The parent run's own branch only (never a fork's or another branch's head).
  if (head.headRef !== pr.run.branch || !ShaSchema.safeParse(head.headSha).success) {
    throw new HandoverRefused('unreadable', pr.prNumber);
  }
  let scan: Awaited<ReturnType<typeof scanSessionDiff>>;
  try {
    const { gitDir } = await d.forge.mirror(repo);
    const def = await d.forge.defaultBranch(repo);
    if (!(await commitInMirror(gitDir, head.headSha)) || !(await commitInMirror(gitDir, def.sha))) {
      throw new Error('missing');
    }
    const base = await mergeBase(gitDir, def.sha, head.headSha);
    if (base === null) throw new Error('no merge base');
    scan = await scanSessionDiff(gitDir, base, head.headSha, denyFor(config, repo), appRootsOf(config, repo));
  } catch {
    throw new HandoverRefused('unreadable', pr.prNumber);
  }
  if (!scan.ok) throw new HandoverRefused(scan.check, pr.prNumber, scan.paths);
  return { startFrom: 'session-head', commit: head.headSha, sessionPr: pr.prNumber };
}

/** `inner` with follow-up items started by `followUpStart`; every other item unchanged. */
export function withFollowUpStarts(inner: Handover, deps: () => FollowUpStartDeps): Handover {
  return {
    async resolveStart(i) {
      const d = deps();
      const port = trackerUpdatesOf(d.store);
      if (!port) return inner.resolveStart(i);
      const item = await d.store.getWorkItemByKey(i.key);
      const link = item ? await port.followUpOf(item.id) : null;
      if (!link) return inner.resolveStart(i);
      return followUpStart(d, link, i.app);
    },
  };
}
