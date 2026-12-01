// The Publisher (plan §7, `context.ts`): the checkout tar for a step, and export and publish of
// the step's worktree. The service, never the sandbox, builds the commit, pushes and opens the
// pull request through the forge seam. Writes `head_sha`, `pr_number`, the step's `commit_sha`
// and the `publish.*` log rows itself; run and item state moves stay with the caller (WP-12).
import { type DraftBrief, isFactoryBranch, type Mask, type PublishCheck, type Repo, type StoreQueries } from '@asf/api';
import { type Forge, ForgeError } from '@asf/seams';
import type { AppliedConfig, PublishExtras, Publisher, PublishResult, ServiceLogger } from '../context.js';
import { checkoutTar } from './checkout.js';
import { exportTree } from './export.js';
import { BlobReader, commitExists, commitTree, createScratch } from './git-objects.js';
import { commitMessage, prBody, prTitle } from './message.js';
import { classifyParent } from './parent.js';
import { DEFAULT_TAR_LIMITS, readWorktreeTar, type TarLimits } from './tar-reader.js';

/** The store calls the publisher makes (a narrow view of `Store`, so tests can stub it). */
export type PublisherStore = Pick<
  StoreQueries,
  'getRun' | 'getWorkItem' | 'getBrief' | 'getStep' | 'updateRun' | 'setStepCommit' | 'appendLog'
>;

export interface PublisherDeps {
  store: PublisherStore;
  forge: Forge;
  factory: Pick<AppliedConfig, 'current'>;
  mask: Mask;
  log?: ServiceLogger;
  limits?: Partial<TarLimits>;
  /** Where scratch repos are made (default: the OS temp folder). */
  scratchRoot?: string;
}

/** What `publishStep` cannot decide on: the caller fails the run (`interrupted`/`sandbox`) or retries. */
export class PublishError extends Error {
  override readonly name = 'PublishError';
  constructor(
    readonly code:
      | 'unknown-run'
      | 'unknown-step'
      | 'no-config'
      | 'unknown-app'
      | 'bad-branch'
      | 'parent-missing'
      | 'forge-unavailable'
      /** The run left `running` (a kill or `pause --kill`) while the step was being published. */
      | 'run-ended',
    /** For `forge-unavailable` and `run-ended` after the push: the commit now at the branch head. */
    readonly pushedCommit: string | null = null,
  ) {
    super(`publish failed: ${code}`);
  }
}

export type { PublishExtras };

/** The context's `Publisher` (kept as a name for WP-13's callers and tests). */
export type FactoryPublisher = Publisher;

const MAX_REPORTED_PATHS = 50;
const DENY_MEMORY = 64;

export function createPublisher(deps: PublisherDeps): FactoryPublisher {
  const limits: TarLimits = { ...DEFAULT_TAR_LIMITS, ...deps.limits };
  // The deny list each checkout used, so a list that changed in between can only widen what
  // export keeps: a path left out of the checkout is never read as deleted (invariant 10).
  const denyUsed = new Map<string, readonly string[]>();
  const denyKey = (r: Repo, commit: string): string => `${r.owner}/${r.name}@${commit}`;

  async function refuse(
    ids: { runId: string; stepId: string; workItemId: string },
    check: PublishCheck,
    paths: readonly string[],
  ): Promise<PublishResult> {
    await deps.store.appendLog({
      event: 'publish.refused',
      data: { check, paths: paths.length },
      workItemId: ids.workItemId,
      runId: ids.runId,
      stepId: ids.stepId,
      decision: 'refused',
      reason: null,
      actor: 'service',
    });
    deps.log?.warn('publish.refused', { runId: ids.runId, check, paths: paths.length });
    const shown = paths.slice(0, MAX_REPORTED_PATHS).map((p) => deps.mask(p).slice(0, 300));
    return { kind: 'refused', check, paths: shown };
  }

  // A kill that lands after the step ended aborts the caller's signal (the publish is held live,
  // so the kill waits for it) and cancels the run. Both are read again right before each outside
  // effect: nothing is pushed, and no pull request is opened or updated, for a killed run.
  async function stillRunning(runId: string, pushed: string | null, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) throw new PublishError('run-ended', pushed);
    const now = await deps.store.getRun(runId);
    if (now?.state !== 'running' || signal?.aborted) throw new PublishError('run-ended', pushed);
  }

  return {
    async checkout(i) {
      if (i.overlayProtected && i.overlayProtected.length > 0) {
        // v0.2 §3.3: a session review's checkout (no publish follows it). The protected head is
        // read before the mirror fetch, so the fetch brings that commit in.
        const protectedHead = await deps.forge.defaultBranch(i.repo);
        const { gitDir } = await deps.forge.mirror(i.repo);
        return checkoutTar(gitDir, i.commit, i.deny, { commit: protectedHead.sha, globs: i.overlayProtected });
      }
      const { gitDir } = await deps.forge.mirror(i.repo);
      const tar = await checkoutTar(gitDir, i.commit, i.deny);
      denyUsed.delete(denyKey(i.repo, i.commit));
      denyUsed.set(denyKey(i.repo, i.commit), [...i.deny]);
      while (denyUsed.size > DENY_MEMORY) denyUsed.delete(denyUsed.keys().next().value as string);
      return tar;
    },

    async publishStep(runId, stepId, worktree, extras = {}) {
      const run = await deps.store.getRun(runId);
      if (!run) throw new PublishError('unknown-run');
      const step = await deps.store.getStep(stepId);
      if (!step || step.runId !== runId) throw new PublishError('unknown-step');
      const item = await deps.store.getWorkItem(run.workItemId);
      if (!item) throw new PublishError('unknown-run');
      const config = deps.factory.current();
      if (!config) throw new PublishError('no-config');
      const app = config.apps[run.app];
      if (!app) throw new PublishError('unknown-app');
      if (!isFactoryBranch(run.branch)) throw new PublishError('bad-branch');
      const repo = app.repo;
      const ids = { runId, stepId, workItemId: run.workItemId };
      const parentCommit = run.headSha ?? run.appCommit;
      const deny = [...new Set([...config.policy.deny, ...(denyUsed.get(denyKey(repo, parentCommit)) ?? [])])];

      // §7 step 2: the tar is data, read before anything else touches it.
      const tar = await readWorktreeTar(worktree, limits);
      if (!tar.ok) return refuse(ids, tar.check, tar.paths);

      const { gitDir: mirror } = await deps.forge.mirror(repo);
      const scratch = await createScratch(mirror, deps.scratchRoot);
      const reader = new BlobReader(scratch.gitDir);
      try {
        if (!(await commitExists(scratch.gitDir, parentCommit))) throw new PublishError('parent-missing');
        const parent = await classifyParent(scratch.gitDir, parentCommit, deny, reader);
        const exp = await exportTree({ scratch, reader, parentCommit, parent, entries: tar.entries, deny });
        if (!exp.ok) return refuse(ids, exp.check, exp.paths);
        if (exp.changes.length === 0) {
          deps.log?.info('publish.unchanged', { runId, stepId });
          return { kind: 'unchanged' };
        }

        const brief: DraftBrief | null = (await deps.store.getBrief(run.briefId))?.body ?? null;
        const changed = exp.changedPaths.length;
        const message = commitMessage({
          key: item.key,
          runId,
          kind: step.kind,
          title: brief?.title ?? null,
          changed,
          mask: deps.mask,
        });
        const commit = await commitTree(scratch.gitDir, exp.tree, parentCommit, message);

        // §7 step 7: push with the expected head; a moved branch fails closed.
        await stillRunning(runId, null, extras.signal);
        try {
          await deps.forge.push(repo, scratch.gitDir, commit, run.branch, run.headSha);
        } catch (err) {
          if (err instanceof ForgeError && (err.code === 'head-moved' || err.code === 'not-fast-forward')) {
            return refuse(ids, 'head-moved', []);
          }
          if (err instanceof ForgeError && err.code === 'refused-branch') throw new PublishError('bad-branch');
          throw err;
        }
        await deps.store.updateRun(runId, { headSha: commit });
        await deps.store.setStepCommit(stepId, commit);

        let prNumber: number;
        await stillRunning(runId, commit, extras.signal);
        try {
          const pr = await deps.forge.openOrUpdatePR(repo, {
            branch: run.branch,
            title: prTitle({ key: item.key, title: brief?.title ?? null, mask: deps.mask }),
            body: prBody({
              key: item.key,
              runId,
              kind: step.kind,
              brief,
              report: extras.report ?? null,
              changed,
              mask: deps.mask,
            }),
          });
          prNumber = pr.number;
        } catch (err) {
          if (err instanceof ForgeError) throw new PublishError('forge-unavailable', commit);
          throw err;
        }
        await deps.store.updateRun(runId, { prNumber });
        await deps.store.appendLog({
          event: 'publish.done',
          data: { commit, changedPaths: changed, prNumber },
          workItemId: run.workItemId,
          runId,
          stepId,
          decision: 'ok',
          reason: null,
          actor: 'service',
        });
        return { kind: 'published', commit, changedPaths: exp.changedPaths, prNumber, branch: run.branch };
      } finally {
        reader.close();
        await scratch.cleanup();
      }
    },
  };
}
