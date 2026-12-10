// `Handover` (v0.2 §3.5, invariants 13 and 20): where `accept` and `retry` start a run. From the
// requester's own open `session/<key>` pull request head when there is one and its diff passes the
// hand-over check; otherwise from the default branch head, as in v0.1. Never a guessed base: any
// read that fails refuses (`unreadable`), and the caller creates nothing.
import { type BaseStartWhy, ShaSchema, sessionBranch, sessionKeyOfBranch } from '@asf/api';
import type { Pr } from '@asf/seams';
import { type Handover, HandoverRefused, type HandoverStart, type ServiceContext } from '../context.js';
import { denyFor } from '../mounts.js';
import { commitInMirror, mergeBase, scanSessionDiff } from './scan.js';

export type HandoverDeps = Pick<ServiceContext, 'config' | 'forge' | 'factory'>;

export interface HandoverRequest {
  key: string;
  app: string;
  requesterId: number;
}

/**
 * The item's session pull request whose author is the requester (§3.1, §3.5 step 1): open, draft
 * or ready, authored by the requester who is also the configured owner, head branch exactly
 * `session/<key>`, that branch in the app's repo at the pull request's head. A pull request of that
 * branch name whose head is not in the repo (a fork) is ignored; one whose repo branch is at
 * another commit cannot be told apart from a moving head, so it refuses.
 */
export function sessionPrOf(
  open: readonly Pr[],
  branches: ReadonlyMap<string, { sha: string; authorId: number | null }>,
  i: { key: string; requesterId: number; ownerId: number },
): { pr: Pr } | { pr: null } | { refused: 'unreadable'; sessionPr: number } {
  if (i.requesterId !== i.ownerId) return { pr: null };
  const branch = sessionBranch(i.key);
  const mine = open
    .filter((p) => p.state === 'open' && p.headRef === branch && p.authorId === i.requesterId)
    .sort((a, b) => a.number - b.number);
  const first = mine[0];
  const b = branches.get(branch);
  // No such branch in the app's repo: every such pull request has a fork's head.
  if (!first || b === undefined) return { pr: null };
  if (mine.some((p) => p.headSha !== b.sha) || !ShaSchema.safeParse(b.sha).success)
    return { refused: 'unreadable', sessionPr: first.number };
  // Review m4: the head must be the requester's own push. A head someone else pushed to the
  // requester's branch (or whose pusher cannot be told) refuses; it is never a silent base start.
  if (b.authorId !== i.requesterId) return { refused: 'unreadable', sessionPr: first.number };
  return { pr: first };
}

export async function resolveStart(deps: HandoverDeps, i: HandoverRequest): Promise<HandoverStart> {
  if (sessionKeyOfBranch(sessionBranch(i.key)) !== i.key) throw new HandoverRefused('unreadable', null);
  const config = deps.factory.current();
  const repo = config && Object.hasOwn(config.apps, i.app) ? config.apps[i.app]?.repo : undefined;
  if (!config || !repo) throw new HandoverRefused('unreadable', null);

  let found: ReturnType<typeof sessionPrOf>;
  let branchExists = false;
  try {
    const [open, branches] = await Promise.all([deps.forge.listOpenPRs(repo), deps.forge.listBranches(repo)]);
    branchExists = branches.some((b) => b.name === sessionBranch(i.key));
    found = sessionPrOf(open, new Map(branches.map((b) => [b.name, { sha: b.sha, authorId: b.authorId }])), {
      key: i.key,
      requesterId: i.requesterId,
      ownerId: deps.config.owner.id,
    });
  } catch {
    throw new HandoverRefused('unreadable', null);
  }
  if ('refused' in found) throw new HandoverRefused('unreadable', found.sessionPr);

  if (found.pr === null) {
    try {
      const def = await deps.forge.defaultBranch(repo);
      if (!ShaSchema.safeParse(def.sha).success) throw new Error('bad sha');
      // Issue #74: say why, so a bare session/<key> branch is never skipped silently.
      const baseWhy: BaseStartWhy =
        i.requesterId !== deps.config.owner.id
          ? 'not-owner'
          : branchExists
            ? 'session-branch-no-pr'
            : 'no-session-branch';
      return { startFrom: 'base', commit: def.sha, sessionPr: null, baseWhy };
    } catch {
      throw new HandoverRefused('unreadable', null);
    }
  }

  // The head is read once (above): the SHA scanned here is the SHA returned and stored.
  const pr = found.pr;
  const head = pr.headSha;
  let scan: Awaited<ReturnType<typeof scanSessionDiff>>;
  try {
    const { gitDir } = await deps.forge.mirror(repo);
    const def = await deps.forge.defaultBranch(repo);
    if (!(await commitInMirror(gitDir, head)) || !(await commitInMirror(gitDir, def.sha))) throw new Error('missing');
    const base = await mergeBase(gitDir, def.sha, head);
    if (base === null) throw new Error('no merge base');
    scan = await scanSessionDiff(gitDir, base, head, denyFor(config, repo));
  } catch {
    throw new HandoverRefused('unreadable', pr.number);
  }
  if (!scan.ok) throw new HandoverRefused(scan.check, pr.number, scan.paths);
  return { startFrom: 'session-head', commit: head, sessionPr: pr.number };
}

/** The `Handover` part of the context. `deps` may be a getter (the context is built after its parts). */
export function createHandover(deps: HandoverDeps | (() => HandoverDeps)): Handover {
  const get = typeof deps === 'function' ? deps : () => deps;
  return { resolveStart: (i) => resolveStart(get(), i) };
}
