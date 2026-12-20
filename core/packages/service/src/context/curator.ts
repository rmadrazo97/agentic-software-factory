// v1.x CUR, the scheduled curator run (plan-v1.x §4 "CUR"; context "How context learns"; decision 40;
// wave 2 wiring). Off unless every switch is merged (X-3): a `schedule` lane naming
// `core:context-review` in `factory.yaml` (`maxOpenPRs: 1`), `schedule` in the app's triggers, and the
// lane's cron in `DeployConfig.schedules`. The clock (TRG) then queues one `schedule` run per due time;
// the worker reaches this module by a dynamic import only for such a run (a default start never
// loads it, nor `@asf/curator`: inv-X-2).
//
// One run, one repo: the context at the run's commit (`stale.ts`), the per-path counts (`counts.ts`),
// then `@asf/curator`'s plan. CUR-2: nothing when the counts are empty; nothing while the repo's
// curator pull request is open; at most one file and 20 changed lines. A proposal the service
// planned itself (a file whose scope is gone, orphan or losing lines) is checked again through the
// guard and opened by the service on `factory/context-review/<id>`, a branch a person merges or
// closes. Context auto-merge (owner's request 2026-12-19): only while the applied Policy says
// `context.autoMerge: true`, the run records the branch and head it pushed on its own run row, and a
// later scheduled run merges that pull request with no person when every guard of `merge.ts` holds
// (context paths only, the size caps, green checks, mergeable, the head it published). Off: a person
// merges it, and the service never does (today's behaviour).
// A proposal that needs written text (a refresh, a rule) is the `core:context-review` skill's: its
// step is not wired in this wave (owner call, wave notes), so it is logged and held, never guessed.
// The run ends `done` whatever it decided; it publishes nothing on its own branch and has no item.
//
// Fix round (v1x-fix-map-cur): a proposal's ID is keyed by content, and a curator branch left
// without an open pull request is a proposal a person closed: never re-opened, and no existing
// branch is ever reused (the push must create it). Its pull request is not a development lane
// slot (`run/checks.ts`). Under MAP the run reads and proposes within its own app only.
import { CURATOR_AGENT, type EffectiveConfig, matchAny, matchGlobWhole, type Run } from '@asf/api';
import {
  aggregateCounts,
  type CuratorPlan,
  checkProposal,
  curatorSwitch,
  materialize,
  planCuration,
  type RepoSnapshot,
} from '@asf/curator';
import { commitFiles, ForgeError } from '@asf/seams';
import type { ServiceContext } from '../context.js';
// AU-17: the lessons proposal (`learn/propose.ts`), only while `policy.spec.learn: true`.
import { proposeLessons } from '../learn/propose.js';
import { appExclusion, appRootsOf, contextReviewScopeOf, denyFor, outsideAppPaths } from '../mounts.js';
import { createScratch } from '../publish/git-objects.js';
import { CURATOR_BRANCH_PREFIX, isCuratorBranch } from './branch.js';
import { itemCountEvents } from './counts.js';
import { contextAutoMergeOn, tryContextMerge } from './merge.js';
import { readRepoContext } from './stale.js';

export { CURATOR_BRANCH_PREFIX };

export type CuratorDeps = Pick<ServiceContext, 'store' | 'forge' | 'log' | 'clock' | 'factory' | 'defence' | 'control'>;

export type CuratorOutcome =
  | { decision: 'proposed'; pr: number; path: string }
  // Context auto-merge: an earlier curator pull request merged with no person; nothing new this run.
  | { decision: 'merged'; pr: number }
  | { decision: 'held'; reason: 'needs-text' | 'guard' | 'materialize' | 'branch-exists' }
  | { decision: 'idle' | 'blocked' | 'off'; reason: string };

/** The curator lane of a run (the lane its schedule queued it for), as `curatorSwitch` reads lanes. */
function lanesOf(
  config: Pick<EffectiveConfig, 'scanLanes'>,
): Record<string, { triggers: string[]; agent: string; maxOpenPRs: number }> {
  const out: Record<string, { triggers: string[]; agent: string; maxOpenPRs: number }> = {};
  for (const [name, l] of Object.entries(config.scanLanes ?? {})) {
    out[name] = { triggers: [l.trigger], agent: l.agent, maxOpenPRs: 1 };
  }
  return out;
}

/** One scheduled curator run for `run.app`'s repo. Never throws for a forge or git fault: it reports it. */
export async function curateOnce(ctx: CuratorDeps, run: Run): Promise<CuratorOutcome> {
  const config = ctx.factory.current();
  if (!config) return { decision: 'off', reason: 'no-config' };
  const app = config.apps[run.app];
  if (!app || run.agent !== CURATOR_AGENT) return { decision: 'off', reason: 'not-a-curator-run' };
  const sw = curatorSwitch(lanesOf(config), ['schedule']);
  if (!sw.on) return { decision: 'off', reason: sw.reason };
  const repo = app.repo;
  const { gitDir } = await ctx.forge.mirror(repo);
  const read = await readRepoContext(gitDir, run.appCommit);
  // v1.x MAP (fix round, correctness review w23 finding 3): with app roots, the run reads its own
  // app's view (another app's root that grants no read is left out) and proposes only inside its
  // own app's context-review scope; deny is read under the app roots too. MAP off: all no-ops.
  const deny = denyFor(config, repo);
  const view = appExclusion(config, repo, [run.app]);
  const roots = appRootsOf(config, repo);
  const scope = contextReviewScopeOf(config, repo);
  const writable = (path: string): boolean =>
    !view?.(path) &&
    !matchAny(deny, path) &&
    scope.some((g) => matchGlobWhole(g, path)) &&
    outsideAppPaths(config, repo, [run.app], [path]).length === 0;
  const snapshot: RepoSnapshot = {
    // Keyed by repo, not app: two apps of one repo never make two branches for one file.
    repo: `${repo.owner}/${repo.name}`.toLowerCase(),
    commit: run.appCommit,
    appRoots: roots.length > 0 ? roots : [''],
    trackedPaths: read.trackedPaths,
    files: read.files.filter((f) => !view?.(f.path) && !matchAny(deny, f.path)),
  };
  const counts = aggregateCounts(await itemCountEvents(ctx, config, run.app), read.commitsBehind);
  let openPrs = (await ctx.forge.listOpenPRs(repo)).filter((p) => isCuratorBranch(p.headRef));
  // ---- context auto-merge: with the setting on, an open curator pull request that meets every guard
  // is merged first, and the run ends there (its snapshot predates that merge). Off: nothing runs. ----
  const autoMerge = contextAutoMergeOn(config);
  if (autoMerge && openPrs.length > 0) {
    for (const pr of openPrs) {
      const r = await tryContextMerge(ctx, repo, pr);
      if (r.merged) return { decision: 'merged', pr: r.pr };
    }
    openPrs = (await ctx.forge.listOpenPRs(repo)).filter((p) => isCuratorBranch(p.headRef));
  }
  // ---- end context auto-merge ----
  // Correctness review w23 finding 2: a curator branch with no open pull request is a proposal a
  // person closed (the IDs are keyed by content, so an unchanged file plans the same ID again).
  // It is never re-opened, and its branch is never reused (security review w23 finding 4).
  const openRefs = new Set(openPrs.map((p) => p.headRef));
  const allBranches = await ctx.forge.listBranches(repo);
  const declined = allBranches
    .filter((b) => isCuratorBranch(b.name) && !openRefs.has(b.name))
    .map((b) => b.name.slice(CURATOR_BRANCH_PREFIX.length));
  const plan: CuratorPlan = planCuration({
    switch: sw,
    snapshot,
    counts,
    openCuratorPRs: openPrs.length,
    deny,
    now: ctx.clock.now().toISOString(),
    declined,
    writable,
  });
  // ---- AU-17: when the curator's own plan has nothing to publish and no curator pull request is
  // open, the run may propose the app's `context/lessons.md` from fixed-field lessons instead. Off
  // (no `learn: true`): `proposeLessons` returns null at once and nothing below changes. ----
  const ownIdle =
    plan.decision === 'idle' ||
    (plan.decision === 'propose' && (plan.selected === null || plan.selected.status !== 'ready'));
  if (ownIdle && openPrs.length === 0) {
    const lessons = await proposeLessons(ctx, {
      run,
      repo,
      gitDir,
      appRoot: app.path ?? '',
      writable,
      existing: (path) => snapshot.files.find((f) => f.path === path)?.content ?? null,
      branches: new Set(allBranches.map((b) => b.name)),
      autoMerge,
    });
    if (lessons !== null) {
      if (lessons.decision === 'proposed')
        await recordPublished(ctx, run, autoMerge, lessons.branch, lessons.head, lessons.pr);
      return lessons.decision === 'proposed' ? { decision: 'proposed', pr: lessons.pr, path: lessons.path } : lessons;
    }
  }
  // ---- end AU-17 ----
  if (plan.decision !== 'propose') {
    return {
      decision: plan.decision === 'blocked' ? 'blocked' : plan.decision === 'off' ? 'off' : 'idle',
      reason: plan.reason,
    };
  }
  const p = plan.selected;
  if (p === null) return { decision: 'idle', reason: 'none' };
  if (p.status !== 'ready') return { decision: 'held', reason: 'needs-text' };
  // The guard again, at publish (CUR-2's caps, the allowlist, deny, fixed files, hidden text), and
  // the run's own write scope (MAP: its app's context-review scope).
  if (!checkProposal(p, plan, snapshot, deny).ok || !writable(p.path)) return { decision: 'held', reason: 'guard' };
  const m = materialize(p, snapshot, autoMerge ? 'factory' : 'person');
  if (!m.ok) return { decision: 'held', reason: 'materialize' };
  const branch = `${CURATOR_BRANCH_PREFIX}${p.id}`;
  // Security review w23 finding 4: the branch is always the service's own new commit. A branch
  // that already exists (made by someone else, or a proposal a person closed) is never reused:
  // the push refuses it (`expectHead` null: must not exist), and nothing is opened.
  const scratch = await createScratch(gitDir);
  let commit: string;
  try {
    const file = m.publish.file;
    commit = await commitFiles(scratch.gitDir, {
      parent: p.baseCommit,
      ...(file.content === null ? { deletes: [file.path] } : { files: { [file.path]: file.content } }),
      message: m.publish.pullRequest.title,
    });
    try {
      await ctx.forge.push(repo, scratch.gitDir, commit, branch, null);
    } catch (e) {
      if (e instanceof ForgeError && e.code === 'head-moved') return { decision: 'held', reason: 'branch-exists' };
      throw e;
    }
  } finally {
    await scratch.cleanup();
  }
  const pr = await ctx.forge.openOrUpdatePR(repo, {
    branch,
    title: m.publish.pullRequest.title,
    body: m.publish.pullRequest.body,
  });
  await recordPublished(ctx, run, autoMerge, branch, commit, pr.number);
  return { decision: 'proposed', pr: pr.number, path: p.path };
}

/**
 * Context auto-merge: the branch, head and pull request this run pushed and opened, on its own run
 * row, so a later run can tell the head is the curator's (`merge.ts` `publishedBy`; trusted only
 * once the run ended `done`, and recovery never adopts a commit onto a curator run). Only while the setting is on (off: the
 * row is as before). A failed write is logged: that pull request then waits for a person.
 */
async function recordPublished(
  ctx: CuratorDeps,
  run: Run,
  autoMerge: boolean,
  branch: string,
  head: string,
  prNumber: number,
): Promise<void> {
  if (!autoMerge) return;
  try {
    // Review hardening: the pull request too, so the merge is bound to the one this run opened.
    await ctx.store.updateRun(run.id, { branch, headSha: head, prNumber });
  } catch (e) {
    ctx.log.warn('curator.record_failed', { runId: run.id, error: e instanceof Error ? e.name : 'unknown' });
  }
}

/** One curator run, logged by codes and counts only (no path text, no file text). */
export async function runCuratorRun(ctx: CuratorDeps, run: Run): Promise<CuratorOutcome | null> {
  try {
    const out = await curateOnce(ctx, run);
    ctx.log.info(`curator.${out.decision}`, {
      app: run.app,
      runId: run.id,
      ...('reason' in out ? { reason: out.reason } : {}),
      ...('pr' in out ? { pr: out.pr } : {}),
    });
    return out;
  } catch (e) {
    ctx.log.warn('curator.failed', { app: run.app, runId: run.id, error: e instanceof Error ? e.name : 'unknown' });
    return null;
  }
}
