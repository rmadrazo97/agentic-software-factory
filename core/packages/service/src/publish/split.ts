// Context pull request split (docs/context/context-pr-split.md 3.1, 3.2, 3.5; WP5): the split at
// publish. A split run's own notes (the recent note and the numbered decision notes) are written to
// a branch of their own, `factory/context-run/<key>-<run id>`, never into the code tree; the
// pull request for that branch opens after the code merges (`context/split-pass.ts`).
//
// Loaded by a dynamic import from the publisher, and only when `policy.spec.context.autoMerge` is
// on for a run's first publish, or the run's stored decision says it is split (inv-X-2): an install
// that never turned the setting on never loads it, writes none of its rows and makes no forge call.
//
// What this module decides and reads:
//   - the split, once per run at its first publish (3.1, 3.5): an undo is never split; an app not
//     marked `reviews: optional`, or whose rules ask for a review, is not; rules that do not hold
//     decision 75 (or an App bypass) are not; a rules read that fails is not. One row either way;
//   - the context branch's base (3.2, recovery): the branch head in the mirror the publish just
//     fetched, against the run's `context.held` rows. At the latest held head: built on it, so a
//     redo that has nothing new adopts it. Absent, or at a head an earlier row held (a crash between
//     a row and its push, once or more): built and pushed again from there. Anything else fails
//     closed with one `context.held_lost head-moved` row, and the factory never opens that branch;
//   - the context tree's entries: the parent's own checkout, read as a step's worktree is, so the
//     context tree passes every publish check against its own parent;
//   - the push: a failed one never fails the code publish (a note never stops a change). One
//     `context.held_lost push-failed` row, and the body promises nothing.
// Rows hold codes, SHAs and the branch name only, never a note's text or path.
import {
  type ContextHeldLostReason,
  type ContextSplitDecidedReason,
  contextRunBranch,
  type EffectiveConfig,
  type Repo,
  type StoreQueries,
  TRAILER_REFS,
  TRAILER_RUN,
} from '@asf/api';
import { type Forge, ForgeError, git } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { reviewsOptional } from '../gates/auto-merge.js';
import { relaxedRulesHold, reviewsRequiredBy } from '../gates/ci-check.js';
import { checkoutTar } from './checkout.js';
import type { PathExclusion } from './parent.js';
import { readWorktreeTar, type TarLimits, type WorktreeEntry } from './tar-reader.js';

/** The IDs every row of a publish carries. */
export interface SplitIds {
  runId: string;
  stepId: string;
  workItemId: string;
}

/** The store calls the split makes (the publisher's store holds them; not imported from it: no cycle). */
export type SplitStore = Pick<StoreQueries, 'appendLog'> & Partial<Pick<StoreQueries, 'listLog' | 'latestRunLog'>>;

export interface SplitDeps {
  store: SplitStore;
  forge: Pick<Forge, 'defaultBranch' | 'branchRules' | 'push'>;
  log?: ServiceLogger;
}

async function row(
  deps: SplitDeps,
  ids: SplitIds,
  e:
    | { event: 'context.split_decided'; data: { split: boolean; reason: ContextSplitDecidedReason } }
    | { event: 'context.held'; data: { branch: string; headSha: string; codeHeadSha: string } }
    | { event: 'context.held_lost'; data: { reason: ContextHeldLostReason } },
): Promise<void> {
  await deps.store.appendLog({ ...e, ...ids, decision: 'info', reason: null, actor: 'service' });
}

/**
 * Why a run is split or not (3.1, 3.5), as `context/merge.ts` reads the rules when it merges: the app
 * marked `reviews: optional`, no review asked for by the rules, decision 75's rules held and no App
 * bypass. Any failed read is `rules-unreadable`: no split.
 */
export async function splitReason(
  deps: Pick<SplitDeps, 'forge'>,
  i: { config: EffectiveConfig; repo: Repo; app: string; undo: boolean },
): Promise<ContextSplitDecidedReason> {
  if (i.undo) return 'take-back';
  if (!reviewsOptional([i.config], i.app)) return 'reviews-required';
  try {
    const rules = await deps.forge.branchRules(i.repo, (await deps.forge.defaultBranch(i.repo)).name);
    if (rules.approvals > 0 || reviewsRequiredBy(rules)) return 'reviews-required';
    if (rules.appCanBypass !== false || !relaxedRulesHold(rules)) return 'rules-not-held';
    return 'split';
  } catch {
    return 'rules-unreadable';
  }
}

/** Decides the split for the run's first publish and stores it (`context.split_decided`). */
export async function decideSplit(
  deps: SplitDeps,
  ids: SplitIds,
  i: { config: EffectiveConfig; repo: Repo; app: string; undo: boolean },
): Promise<boolean> {
  const reason = await splitReason(deps, i);
  await row(deps, ids, { event: 'context.split_decided', data: { split: reason === 'split', reason } });
  deps.log?.info('context.split_decided', { runId: ids.runId, reason });
  return reason === 'split';
}

/** Where a split run's notes are built for this publish, or why they are not. */
export type ContextBase =
  /** `parent`: the commit the context tree is built on (the run's start when no branch). `expect`: the branch head the push expects. */
  | { ok: true; branch: string; parent: string; expect: string | null }
  /** The split ended for the run: lost before, or now (one row written). */
  | { ok: false };

/** The branch's head in the mirror the publish fetched, or null when it has none. */
async function headIn(gitDir: string, branch: string): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], { gitDir, check: false });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** Every head the run's `context.held` rows name (none when the log cannot be listed). */
async function heldHeads(store: SplitStore, runId: string): Promise<Set<string>> {
  const heads = new Set<string>();
  if (typeof store.listLog !== 'function') return heads;
  let afterId: number | undefined;
  for (;;) {
    const rows = await store.listLog({ runId, limit: 1000, ...(afterId === undefined ? {} : { afterId }) });
    for (const r of rows) if (r.event === 'context.held') heads.add(r.data.headSha);
    if (rows.length < 1000) return heads;
    afterId = rows[rows.length - 1]?.id;
  }
}

/**
 * The context branch's base for this publish (3.2, recovery). A head this run cannot account for
 * ends the split for the run with one `context.held_lost head-moved` row.
 */
export async function contextBase(
  deps: SplitDeps,
  ids: SplitIds,
  i: { mirror: string; key: string; start: string },
): Promise<ContextBase> {
  const store = deps.store;
  if (typeof store.latestRunLog !== 'function') return { ok: false };
  if (await store.latestRunLog({ runId: ids.runId, event: 'context.held_lost' })) return { ok: false };
  const branch = contextRunBranch(i.key, ids.runId);
  const latest = await store.latestRunLog({ runId: ids.runId, event: 'context.held' });
  const held = latest?.event === 'context.held' ? latest.data.headSha : null;
  const head = await headIn(i.mirror, branch);
  if (held !== null && head === held) return { ok: true, branch, parent: held, expect: held };
  // A crash between a held row and its push (once or more): the branch is absent, or at a head an
  // earlier row held. The branch only ever moves to a head a row of this run names (the row comes
  // first, and every push expects the head before it), so from there it is pushed again.
  if (head === null) return { ok: true, branch, parent: i.start, expect: null };
  if (held !== null && (await heldHeads(store, ids.runId)).has(head)) {
    return { ok: true, branch, parent: head, expect: head };
  }
  await lose(deps, ids, 'head-moved');
  return { ok: false };
}

/** Ends the split for the run: one `context.held_lost` row. */
export async function lose(deps: SplitDeps, ids: SplitIds, reason: ContextHeldLostReason): Promise<void> {
  await row(deps, ids, { event: 'context.held_lost', data: { reason } });
  deps.log?.warn('context.held_lost', { runId: ids.runId, reason });
}

export class ContextEntriesError extends Error {
  override readonly name = 'ContextEntriesError';
}

/**
 * The context parent's own checkout as worktree entries: read as a step's worktree is (the same deny
 * list, the same app view, the same limits), so `exportTree` keeps every path it does not change.
 */
export async function contextEntries(i: {
  mirror: string;
  commit: string;
  deny: readonly string[];
  view: PathExclusion | null;
  limits: TarLimits;
}): Promise<WorktreeEntry[]> {
  const tar = await readWorktreeTar(await checkoutTar(i.mirror, i.commit, i.deny, undefined, i.view), i.limits);
  if (!tar.ok) throw new ContextEntriesError(tar.check);
  return [...tar.entries];
}

/** The context commit's message: fixed text, the key and the run ID only. */
export function contextCommitMessage(i: { key: string; runId: string }): string {
  return [
    `${i.key}: the notes this run keeps`,
    '',
    "The factory's notes for this run's change. They open as their own pull request after the change merges.",
    '',
    `${TRAILER_REFS}: ${i.key}`,
    `${TRAILER_RUN}: ${i.runId}`,
    '',
  ].join('\n');
}

/**
 * 3.2 steps 2 and 3: the `context.held` row, then the push of the context branch (with the expected
 * head). A failed push writes `context.held_lost` and answers false: the code publish goes on and
 * the body promises nothing. `beforePush` runs right before the push (the kill check): what it
 * throws is thrown.
 */
export async function holdAndPush(
  deps: SplitDeps,
  ids: SplitIds,
  i: {
    repo: Repo;
    gitDir: string;
    branch: string;
    head: string;
    expect: string | null;
    codeHeadSha: string;
    beforePush: () => Promise<void>;
  },
): Promise<boolean> {
  await row(deps, ids, {
    event: 'context.held',
    data: { branch: i.branch, headSha: i.head, codeHeadSha: i.codeHeadSha },
  });
  if (i.head === i.expect) return true; // the branch is there already: nothing to push
  await i.beforePush();
  try {
    await deps.forge.push(i.repo, i.gitDir, i.head, i.branch, i.expect);
    return true;
  } catch (err) {
    const moved = err instanceof ForgeError && (err.code === 'head-moved' || err.code === 'not-fast-forward');
    deps.log?.warn('context.push_failed', {
      runId: ids.runId,
      error: err instanceof ForgeError ? err.code : err instanceof Error ? err.name : 'unknown',
    });
    await lose(deps, ids, moved ? 'head-moved' : 'push-failed');
    return false;
  }
}
