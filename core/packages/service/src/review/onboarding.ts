// An onboarding run in review (v0.3 §3.4 steps 5 and 6, invariant 26). The run has two pull
// requests: the app repo's (`runs.pr_number`, `AGENTS.md` only) and the control repo's
// (written by the service; its number as `controlPrOf` finds it). Both get full review and the service merges
// neither: no verify or fix step runs, and the forge's `merge` is never called from here. The run
// is `done` when both are merged by a person, `cancelled (closed)` when either is closed. Any fact
// that cannot be read leaves the run where it is (fail closed); the review wait's expiry still
// ends it.
import {
  controlBranch,
  type EffectiveConfig,
  REVIEW_WAIT_EXPIRY_DAYS,
  type Repo,
  type Run,
  repoOfOnboardUrl,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { Pr } from '@asf/seams';
import type { ServiceContext, TierDecision } from '../context.js';
import { recordMerged } from './merge.js';
import { DAY_MS, runRow, SERVICE } from './steps.js';

/** The tier of every onboarding pull request: full review, whatever the Policy says. */
export const ONBOARDING_TIER: TierDecision = { tier: 'full-review', reasons: ['onboarding'] };

function sameRepo(a: Repo, b: Repo): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}

/**
 * The new app's repo: the canonical URL the onboard item holds as its request text (V3-0's
 * `createOnboardItem`). Once the control pull request is merged the applied config lists the app
 * too; if both are known they must agree. Null when neither can be read, or they disagree.
 */
export async function onboardingRepo(
  ctx: ServiceContext,
  item: WorkItem,
  config: EffectiveConfig,
): Promise<Repo | null> {
  const text = item.requestTextId ? await ctx.store.getText(item.requestTextId) : null;
  const fromItem = text === null ? null : repoOfOnboardUrl(text.trim());
  const fromConfig = config.apps[item.app]?.repo ?? null;
  if (fromItem && fromConfig) return sameRepo(fromItem, fromConfig) ? fromItem : null;
  return fromItem ?? fromConfig;
}

/**
 * The control pull request's number: `runs.control_pr_number`, else the `onboard.published` row
 * (no store query writes the column yet), else the open pull request on the run's control branch.
 * Null when none says: the run waits (fail closed). The same order as V3-14's `finish.ts`.
 */
export async function controlPrOf(ctx: ServiceContext, run: Run, item: WorkItem): Promise<number | null> {
  if (run.controlPrNumber !== null) return run.controlPrNumber;
  for (const row of await ctx.store.listLog({ runId: run.id, limit: 1000 })) {
    if (row.event === 'onboard.published') return row.data.controlPr;
  }
  const branch = controlBranch(item.key, run.id);
  const open = await ctx.forge.listOpenPRs(ctx.config.controlRepo);
  return open.find((p) => p.headRef === branch)?.number ?? null;
}

/**
 * One poll of an onboarding run waiting on CI or review. Never merges. `expired`: the wait's
 * deadline has passed; both pull requests merged before it still finish the run (lifecycle
 * review M4), anything else ends it `expired`, unreadable facts included.
 */
export async function pollOnboarding(
  ctx: ServiceContext,
  config: EffectiveConfig,
  run: Run,
  item: WorkItem,
  expired = false,
): Promise<void> {
  const expire = () => ctx.control.kill(run.id, 'expired', SERVICE);
  let states: { app: Pr['state']; control: Pr['state'] } | null = null;
  try {
    const repo = await onboardingRepo(ctx, item, config);
    const controlNumber = run.prNumber === null ? null : await controlPrOf(ctx, run, item);
    if (repo && run.prNumber !== null && controlNumber !== null) {
      const appPr = await ctx.forge.getPR(repo, run.prNumber);
      const controlPr = await ctx.forge.getPR(ctx.config.controlRepo, controlNumber);
      states = { app: appPr.state, control: controlPr.state };
    }
  } catch (err) {
    if (!expired) throw err;
  }
  if (states?.app === 'merged' && states.control === 'merged') {
    await finishOnboarding(ctx, run, item);
    return;
  }
  if (expired) {
    await expire();
    return;
  }
  if (!states) {
    ctx.log.warn('review.onboarding_unreadable', { runId: run.id });
    return;
  }
  if (states.app === 'closed' || states.control === 'closed') {
    await ctx.control.kill(run.id, 'closed', SERVICE);
    return;
  }
  if (run.waitKind !== 'review' || run.tier !== ONBOARDING_TIER.tier) await handToOwner(ctx, run);
}

/**
 * Full review at once: no verify step for an onboarding run (the agent's `AGENTS.md` and the
 * service's control-repo text are read by the person who merges them). Item `in_review`.
 */
async function handToOwner(ctx: ServiceContext, run: Run): Promise<void> {
  const now = ctx.clock.now();
  try {
    await ctx.store.tx(async (q) => {
      const cur = await q.lockRun(run.id);
      if (cur?.state !== 'waiting') return;
      await q.appendLog({
        ...runRow(run),
        event: 'tier.chosen',
        data: { tier: ONBOARDING_TIER.tier, reasons: [...ONBOARDING_TIER.reasons] },
        decision: 'ok',
      });
      await q.updateRun(run.id, { tier: ONBOARDING_TIER.tier });
      if (cur.waitKind === 'review') return;
      await q.moveRun(run.id, {
        from: 'waiting',
        to: 'waiting',
        waitKind: 'review',
        expiresAt: new Date(now.getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY_MS),
        actor: SERVICE,
        item: { from: 'running', to: 'in_review' },
      });
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

/** Both pull requests merged by a person: run `done`, item `merged`, one merge row. */
async function finishOnboarding(ctx: ServiceContext, run: Run, item: WorkItem): Promise<void> {
  try {
    await ctx.store.tx(async (q) => {
      const cur = await q.lockRun(run.id);
      if (cur?.state !== 'waiting') return;
      await recordMerged(q, { ...cur, tier: cur.tier ?? ONBOARDING_TIER.tier }, item, null);
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    ctx.log.error('merge.record_failed', { runId: run.id, code: err.code });
  }
}
