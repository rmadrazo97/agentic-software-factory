// Context pull request split (docs/context/context-pr-split.md 3.3, 3.6, 3.7; WP4): the store-driven
// pass that opens a split run's context pull request after its code merged, and follows it until it
// ends. A person merges it: the factory's own merge is WP6. Inert until WP5: nothing writes a
// `context.held` row yet, so the pass finds no candidate.
//
// Loaded only by a dynamic import from `split-tick.ts`, and only when the store holds a run whose
// split has not finished (inv-X-2): an install that never turned `policy.spec.context.autoMerge` on
// never loads it and makes no forge call here.
//
// Per pass, first the open context pull requests (one `getPR` each), then the candidates:
//   - candidates come from the store (3.3): a `context.held` row and no `context.split`,
//     `context.split_ended` or `context.held_lost` row, the item ended in the last
//     `CONTEXT_SPLIT_WINDOW_DAYS`;
//   - "the code merged": the run is `done` with a merged item, or (failed or cancelled) its pull
//     request was merged by hand, read as `failed-pr-merged.ts` reads it (capped and cached);
//   - not taken back (`mergedUndos`), the branch head equals the latest `context.held` head (one
//     branch listing per repo that has a candidate), and no pull request on the branch yet, open or
//     closed (a closed one is never reopened);
//   - the cap: at most `CONTEXT_SPLIT_MAX_OPEN_PER_REPO` open ones per repo that the factory may
//     merge (the setting is on, the code merged at the latest `codeHeadSha`, not taken back; owner
//     decision 2, 2026-12-20: whoever merged the code). One that waits for a person never counts
//     and is never held back.
// Every row holds codes, SHAs, numbers and the branch only. A fact that cannot be read leaves the
// run for a later pass (fail closed); a failure is logged by code, never thrown.
import {
  CONTEXT_SPLIT_MAX_OPEN_PER_REPO,
  CONTEXT_SPLIT_WINDOW_DAYS,
  type ContextSplitEndedReason,
  type EffectiveConfig,
  type Repo,
  type Run,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { failedPrsMerged } from '../intake/failed-pr-merged.js';
import { errorName, runRow } from '../review/steps.js';
import { takenBackBy } from '../undo/taken-back.js';
import { inBatches, type RunSplit, splitFinished, splitSettingOn } from './split-facts.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Merged heads kept in memory before the map starts again (a bound, not a cache policy). */
const MERGED_HEADS_KEPT = 1000;

export type SplitPassDeps = Pick<ServiceContext, 'store' | 'forge' | 'log' | 'clock'>;

/** In-memory pass state. Losing it (restart) costs one read per run again, nothing more. */
export interface SplitPassMemory {
  /** Run ID → the head its code pull request merged at (a merged pull request does not change). */
  mergedHead: Map<string, string>;
}

export function newSplitPassMemory(): SplitPassMemory {
  return { mergedHead: new Map() };
}

interface Facts {
  split: RunSplit;
  run: Run;
  item: WorkItem;
  repo: Repo;
  takenBack: boolean;
}

/** The fixed title of a run's context pull request: the item's key and the code pull request, never note text. */
export function splitTitle(key: string, codePr: number): string {
  return `Notes for ${key} (after #${codePr})`;
}

/** The fixed body: what it is and who merges it. Never note text (the diff shows the notes). */
export function splitBody(key: string, codePr: number): string {
  return [
    `The factory kept these notes for ${key} while its change was reviewed. They waited on their own`,
    `branch so that they reach the next plan only after the change merged. #${codePr} merged.`,
    '',
    'This pull request holds only the notes the service wrote. Merge it to keep them; close it to drop them.',
  ].join('\n');
}

function sameRepo(a: Repo, b: Repo): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}

export async function contextSplitPass(
  ctx: SplitPassDeps,
  mem: SplitPassMemory,
  config: EffectiveConfig,
  splits: ReadonlyMap<string, RunSplit>,
): Promise<void> {
  const now = ctx.clock.now();
  const live = [...splits.values()].filter((s) => s.held !== null && !splitFinished(s));
  if (live.length === 0) return;
  const runs = new Map(
    (
      await inBatches(
        live.map((s) => s.runId),
        (ids) => ctx.store.getRuns(ids),
      )
    ).map((r) => [r.id, r]),
  );
  const itemIds = [...new Set([...runs.values()].map((r) => r.workItemId))];
  const items = new Map((await inBatches(itemIds, (ids) => ctx.store.getWorkItems(ids))).map((i) => [i.id, i]));
  const gone = takenBackBy(await ctx.store.mergedUndos());
  const facts: Facts[] = [];
  for (const split of live) {
    const run = runs.get(split.runId);
    const item = run ? items.get(run.workItemId) : undefined;
    const repo = run ? config.apps[run.app]?.repo : undefined;
    if (!run || !item || !repo) continue;
    facts.push({ split, run, item, repo, takenBack: gone.has(item.key) });
  }
  const on = splitSettingOn(config);

  // 1. The open ones: merged or closed by a person, or taken back (3.6).
  const stillOpen: Facts[] = [];
  for (const f of facts.filter((x) => x.split.opened !== null)) {
    try {
      if (await follow(ctx, f)) stillOpen.push(f);
    } catch (err) {
      ctx.log.warn('context.split_follow_failed', { runId: f.run.id, error: errorName(err) });
      stillOpen.push(f); // unknown: it still counts as open
    }
  }

  // 2. The candidates, oldest held first.
  const candidates = facts
    .filter((x) => x.split.opened === null)
    .sort((a, b) => (a.split.held?.at.getTime() ?? 0) - (b.split.held?.at.getTime() ?? 0));
  const ready: Facts[] = [];
  for (const f of candidates) {
    if (f.takenBack) continue; // taken back before the open: it never opens (3.6)
    if (now.getTime() - f.item.updatedAt.getTime() > CONTEXT_SPLIT_WINDOW_DAYS * DAY_MS) continue;
    if (f.run.prNumber === null) continue;
    if (f.run.state === 'done') {
      if (f.item.state === 'merged') ready.push(f);
    } else if (f.run.state === 'failed' || f.run.state === 'cancelled') {
      ready.push(f); // merged by hand? read below, capped
    }
  }
  const byHand = ready.filter((f) => f.run.state !== 'done');
  const handMerged = await failedPrsMerged(
    ctx.forge,
    byHand.map((f) => ({ repo: f.repo, branch: f.run.branch, prNumber: f.run.prNumber as number })),
    now.getTime(),
    ctx.log,
  );
  const merged = ready.filter((f) => f.run.state === 'done' || handMerged[byHand.indexOf(f)] === true);
  if (merged.length === 0) return;

  const heads = new Map<string, Map<string, string> | null>();
  const branchHead = async (repo: Repo, branch: string): Promise<string | null | undefined> => {
    const k = `${repo.owner}/${repo.name}`.toLowerCase();
    if (!heads.has(k)) {
      try {
        heads.set(k, new Map((await ctx.forge.listBranches(repo)).map((b) => [b.name, b.sha])));
      } catch (err) {
        ctx.log.warn('context.split_branches_unreadable', { error: errorName(err) });
        heads.set(k, null);
      }
    }
    const m = heads.get(k);
    return m === null || m === undefined ? undefined : (m.get(branch) ?? null);
  };

  for (const f of merged) {
    const held = f.split.held;
    if (held === null || f.run.prNumber === null) continue;
    try {
      const head = await branchHead(f.repo, held.branch);
      if (head === undefined) continue; // unreadable: a later pass
      if (head !== held.headSha) {
        ctx.log.info('context.split_waiting', { runId: f.run.id, why: head === null ? 'no-branch' : 'head-moved' });
        continue;
      }
      // No pull request on the branch yet, open or closed: a closed one is never reopened (3.6).
      const closed = await ctx.forge.closedPRs(f.repo, held.branch);
      if (closed.length > 0) {
        await end(ctx, f.run, closed.some((p) => p.merged) ? 'merged-by-person' : 'declined');
        continue;
      }
      const mine = await factoryMayMerge(ctx, mem, f, on);
      if (mine === undefined) continue; // unreadable: a later pass
      if (mine) {
        let open = 0;
        // An open one whose merged head cannot be read counts (fail closed: the cap holds).
        for (const o of stillOpen) {
          if (sameRepo(o.repo, f.repo) && (await factoryMayMerge(ctx, mem, o, on)) !== false) open += 1;
        }
        if (open >= CONTEXT_SPLIT_MAX_OPEN_PER_REPO) {
          ctx.log.info('context.split_waiting', { runId: f.run.id, why: 'cap' });
          continue;
        }
      }
      const pr = await ctx.forge.openOrUpdatePR(f.repo, {
        branch: held.branch,
        title: splitTitle(f.item.key, f.run.prNumber),
        body: splitBody(f.item.key, f.run.prNumber),
      });
      const opened = {
        branch: held.branch,
        headSha: pr.headSha,
        pr: pr.number,
        codePr: f.run.prNumber,
        notes: pr.files.length,
      };
      await ctx.store.appendLog({ ...runRow(f.run), event: 'context.split', data: opened, decision: 'info' });
      ctx.log.info('context.split_opened', { runId: f.run.id, pr: pr.number });
      stillOpen.push({ ...f, split: { ...f.split, opened: { ...opened, at: now } } });
    } catch (err) {
      // A failed open is tried again on a later pass (3.3).
      ctx.log.warn('context.split_open_failed', { runId: f.run.id, error: errorName(err) });
    }
  }
}

/** One open context pull request: true while it stays open and the factory keeps following it. */
async function follow(ctx: SplitPassDeps, f: Facts): Promise<boolean> {
  const opened = f.split.opened;
  if (opened === null) return false;
  const pr = await ctx.forge.getPR(f.repo, opened.pr);
  if (pr.state === 'merged') {
    // The factory's own merge writes `context.merged` first (WP6), so this one was a person's.
    await end(ctx, f.run, 'merged-by-person');
    return false;
  }
  if (pr.state === 'closed') {
    await end(ctx, f.run, f.takenBack ? 'taken-back' : 'declined');
    return false;
  }
  if (!f.takenBack) return true;
  // Taken back while it is open (3.6): closed by the service. Without `closePR` it stays open, the
  // factory never merges it, and when a person closes it the row says taken-back.
  if (!ctx.forge.closePR) return true;
  await ctx.forge.closePR(f.repo, opened.pr, opened.branch);
  await end(ctx, f.run, 'taken-back');
  return false;
}

async function end(ctx: SplitPassDeps, run: Run, reason: ContextSplitEndedReason): Promise<void> {
  await ctx.store.appendLog({ ...runRow(run), event: 'context.split_ended', data: { reason }, decision: 'info' });
  ctx.log.info('context.split_ended', { runId: run.id, reason });
}

/**
 * Whether the factory may merge this run's notes alone (3.4 as the owner decided it, 2026-12-20:
 * whoever merged the code): the setting is on, the item is not taken back, and the code pull
 * request merged at the latest `context.held` `codeHeadSha` (a hand merge at an older head must not
 * release notes written for a later step). Off: none may, so none counts toward the cap. The merged
 * head is one `getPR` per run, kept once read. Undefined: it could not be read.
 */
async function factoryMayMerge(
  ctx: SplitPassDeps,
  mem: SplitPassMemory,
  f: Facts,
  on: boolean,
): Promise<boolean | undefined> {
  if (!on || f.takenBack || f.split.held === null || f.run.prNumber === null) return false;
  let head = mem.mergedHead.get(f.run.id);
  if (head === undefined) {
    try {
      const pr = await ctx.forge.getPR(f.repo, f.run.prNumber);
      if (pr.state !== 'merged') return false;
      head = pr.headSha;
    } catch {
      return undefined;
    }
    if (mem.mergedHead.size >= MERGED_HEADS_KEPT) mem.mergedHead.clear();
    mem.mergedHead.set(f.run.id, head);
  }
  return head === f.split.held.codeHeadSha;
}
