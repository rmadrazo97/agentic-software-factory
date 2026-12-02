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
// closes: it never auto-merges (context paths are always human), and the service never merges it.
// A proposal that needs written text (a refresh, a rule) is the `core:context-review` skill's: its
// step is not wired in this wave (owner call, wave notes), so it is logged and held, never guessed.
// The run ends `done` whatever it decided; it publishes nothing on its own branch and has no item.
import { CURATOR_AGENT, type EffectiveConfig, type Run } from '@asf/api';
import {
  aggregateCounts,
  type CuratorPlan,
  checkProposal,
  curatorSwitch,
  materialize,
  planCuration,
  type RepoSnapshot,
} from '@asf/curator';
import { commitFiles } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { createScratch } from '../publish/git-objects.js';
import { itemCountEvents } from './counts.js';
import { readRepoContext } from './stale.js';

/** The curator's branch prefix: one branch per proposal. */
export const CURATOR_BRANCH_PREFIX = 'factory/context-review/';

export type CuratorDeps = Pick<ServiceContext, 'store' | 'forge' | 'log' | 'clock' | 'factory' | 'defence'>;

export type CuratorOutcome =
  | { decision: 'proposed'; pr: number; path: string }
  | { decision: 'held'; reason: 'needs-text' | 'guard' | 'materialize' }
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
  const snapshot: RepoSnapshot = {
    repo: run.app,
    commit: run.appCommit,
    appRoots: [''],
    trackedPaths: read.trackedPaths,
    files: read.files,
  };
  const counts = aggregateCounts(await itemCountEvents(ctx, config, run.app), read.commitsBehind);
  const open = (await ctx.forge.listOpenPRs(repo)).filter((p) => p.headRef.startsWith(CURATOR_BRANCH_PREFIX)).length;
  const plan: CuratorPlan = planCuration({
    switch: sw,
    snapshot,
    counts,
    openCuratorPRs: open,
    deny: config.policy.deny,
    now: ctx.clock.now().toISOString(),
  });
  if (plan.decision !== 'propose') {
    return {
      decision: plan.decision === 'blocked' ? 'blocked' : plan.decision === 'off' ? 'off' : 'idle',
      reason: plan.reason,
    };
  }
  const p = plan.selected;
  if (p === null) return { decision: 'idle', reason: 'none' };
  if (p.status !== 'ready') return { decision: 'held', reason: 'needs-text' };
  // The guard again, at publish (CUR-2's caps, the allowlist, deny, fixed files, hidden text).
  if (!checkProposal(p, plan, snapshot, config.policy.deny).ok) return { decision: 'held', reason: 'guard' };
  const m = materialize(p, snapshot);
  if (!m.ok) return { decision: 'held', reason: 'materialize' };
  const branch = `${CURATOR_BRANCH_PREFIX}${p.id}`;
  if (!(await ctx.forge.listBranches(repo)).some((b) => b.name === branch)) {
    const scratch = await createScratch(gitDir);
    try {
      const file = m.publish.file;
      const commit = await commitFiles(scratch.gitDir, {
        parent: p.baseCommit,
        ...(file.content === null ? { deletes: [file.path] } : { files: { [file.path]: file.content } }),
        message: m.publish.pullRequest.title,
      });
      await ctx.forge.push(repo, scratch.gitDir, commit, branch, null);
    } finally {
      await scratch.cleanup();
    }
  }
  const pr = await ctx.forge.openOrUpdatePR(repo, {
    branch,
    title: m.publish.pullRequest.title,
    body: m.publish.pullRequest.body,
  });
  return { decision: 'proposed', pr: pr.number, path: p.path };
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
