// The verify step (plan §6): once CI has finished on the head, a read-only step reviews the diff
// against the brief and returns a `ReviewBrief`. The service masks it, adds the facts it computed
// itself, posts it, sets `factory/verify`, chooses the tier and hands the PR to the owner.
import {
  type EffectiveConfig,
  FACTORY_FILES,
  maskDeep,
  REVIEW_WAIT_EXPIRY_DAYS,
  type Repo,
  type ReviewBrief,
  ReviewBriefSchema,
  type Run,
  STEP_LIMITS,
  StoreConflictError,
  VERIFY_STATUS_CONTEXT,
  type VerifyInput,
  VerifyInputSchema,
  type WorkItem,
} from '@asf/api';
import { git, type Pr } from '@asf/seams';
import type { ServiceContext, TierDecision } from '../context.js';
import { areaCapHits, chooseTier, coverageFact, neverAutoMergeHits, stricterTier } from '../gates/tier.js';
import { readDiff } from './diff.js';
import { inline, renderReviewComment } from './render.js';
import { allCriteriaMet, type Check, ciGreen, verifyStatus } from './rules.js';
import { briefInput, budgetLeftMs, DAY_MS, failRun, runIs, runRow, runStep, SERVICE } from './steps.js';

export interface VerifyRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  config: EffectiveConfig;
  /** The repo's own CI checks on the head (without `factory/verify`), all finished. */
  checks: readonly Check[];
}

export async function startVerify(ctx: ServiceContext, v: VerifyRequest): Promise<void> {
  const { run, pr } = v;
  const budgetMs = budgetLeftMs(run, v.config.runner.timeoutMinutes);
  if (budgetMs <= 0) return failRun(ctx, run.id, 'limit');
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) return failRun(ctx, run.id, 'harness');

  const { gitDir } = await ctx.forge.mirror(v.repo);
  const { diff, truncated } = await readDiff(gitDir, pr.baseSha, pr.headSha);
  const green = ciGreen(v.checks);
  const input: VerifyInput = VerifyInputSchema.parse({
    kind: 'verify',
    key: v.item.key,
    brief: briefInput(brief.body),
    baseSha: pr.baseSha,
    headSha: pr.headSha,
    diff,
    diffTruncated: truncated,
    checks: v.checks.map((c) => ({ name: inline(c.name, STEP_LIMITS.checkName) || 'check', status: c.status })),
  });

  const outcome = await runStep(ctx, {
    kind: 'verify',
    workItemId: run.workItemId,
    runId: run.id,
    stdinText: ctx.pack.stdin.verify,
    input,
    checkout: { repo: v.repo, commit: pr.headSha },
    budgetMs,
  });
  // Paused before the step began: the run still waits on CI and is verified after `resume`.
  if (outcome.kind === 'paused') return;
  if (outcome.kind === 'refused') return failRun(ctx, run.id, outcome.reason);
  const { result } = outcome;
  if (result.killed) return;
  // A kill or expiry after the step ended: no status, comment or tier for an ended run (m1).
  if (!(await runIs(ctx, run.id, 'waiting'))) return;
  // A limit after green checks keeps the PR and leaves `factory/verify` unset (§12).
  if (result.timedOut) return failRun(ctx, run.id, 'limit');
  const parsed = result.result.ok ? ReviewBriefSchema.safeParse(result.result.structured) : null;
  if (!parsed?.success) return failRun(ctx, run.id, 'harness');
  const review: ReviewBrief = maskDeep(parsed.data);

  const state = verifyStatus({
    brief: review,
    criteria: brief.body.acceptance.length,
    diffTruncated: truncated,
    ciGreen: green,
  });
  let statusSet: 'success' | 'failure' | null = state;
  try {
    await ctx.forge.setStatus(
      v.repo,
      pr.headSha,
      VERIFY_STATUS_CONTEXT,
      state,
      state === 'success' ? 'Verify passed: every criterion met, CI green' : 'Verify did not pass: full review',
    );
  } catch {
    statusSet = null;
  }

  const tierChecks: Check[] = [...v.checks, ...(statusSet ? [{ name: VERIFY_STATUS_CONTEXT, status: statusSet }] : [])];
  const tier = await decideTier(ctx, v, tierChecks, truncated);

  const now = ctx.clock.now();
  const body = renderReviewComment(review, {
    key: v.item.key,
    runId: run.id,
    headSha: pr.headSha,
    tier,
    checks: v.checks,
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.files.length,
    neverAutoMerge: neverAutoMergeHits(pr.files),
    areaCapped: areaCapHits(v.config, run.app, pr.files),
    coverage: coverageFact(v.checks),
    diffTruncated: truncated,
    verifyStatus: statusSet,
  });
  // The brief is stored either way; a failed comment is retried by nobody, so say so in the log.
  await ctx.forge
    .comment(v.repo, pr.number, body)
    .catch(() => ctx.log.warn('review.comment_failed', { runId: run.id }));

  try {
    await ctx.store.tx(async (q) => {
      await q.appendLog({
        ...runRow(run, result.stepId),
        event: 'verify.done',
        data: {
          verdict: review.verdict,
          allMet: allCriteriaMet(review, brief.body.acceptance.length),
          diffTruncated: truncated,
          statusSet,
        },
        decision: 'ok',
      });
      await q.appendLog({
        ...runRow(run),
        event: 'tier.chosen',
        data: { tier: tier.tier, reasons: tier.reasons },
        decision: 'ok',
      });
      await q.updateRun(run.id, { tier: tier.tier });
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

/**
 * The tier by the Policy at the PR's merge base on the control repo's protected branch (§12), and
 * by the applied Policy: the more reviewed of the two. A merge-base Policy that cannot be read
 * gives full review.
 */
export async function decideTier(
  ctx: ServiceContext,
  v: Pick<VerifyRequest, 'run' | 'pr' | 'repo' | 'config'>,
  checks: readonly Check[],
  diffTruncated: boolean,
): Promise<TierDecision> {
  const configs: (EffectiveConfig | null)[] = [v.config];
  const control = ctx.config.controlRepo;
  const sameRepo =
    control.owner.toLowerCase() === v.repo.owner.toLowerCase() &&
    control.name.toLowerCase() === v.repo.name.toLowerCase();
  if (sameRepo && v.pr.baseSha !== v.config.commit) configs.push(await policyAt(ctx, v.repo, v.pr.baseSha));
  const decisions = configs.map((config) => chooseTier({ app: v.run.app, pr: v.pr, checks, config, diffTruncated }));
  return stricterTier(decisions);
}

async function policyAt(ctx: ServiceContext, repo: Repo, commit: string): Promise<EffectiveConfig | null> {
  try {
    const { gitDir } = await ctx.forge.mirror(repo);
    const files = new Map<string, Buffer | null>();
    for (const path of FACTORY_FILES) {
      const r = await git(['cat-file', 'blob', `${commit}:${path}`], { gitDir, check: false });
      files.set(path, r.code === 0 ? r.stdoutBuffer : null);
    }
    const loaded = ctx.spec.load({ files, commit, controlRepo: ctx.config.controlRepo });
    return loaded.ok ? loaded.config : null;
  } catch {
    return null;
  }
}
