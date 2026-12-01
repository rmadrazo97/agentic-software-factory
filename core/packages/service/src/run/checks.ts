// Start checks the worker runs on a claimed run before its first step (plan §12 "queued",
// §13 invariants 1, 8, 14, 16). Each check fails closed: missing data means "do not start".
// The harness pin, preflight and sandbox `create` checks run in the executor, for every step.
import { type EffectiveConfig, isFactoryBranch, type Run, type StartCheck, type WorkItem } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { laneOpenPrLimit, utcDayStart } from './limits.js';

export type StartCheckResult =
  | { ok: true; config: EffectiveConfig }
  | {
      ok: false;
      check: StartCheck;
      rules: string[];
      /** The run cannot ever pass this check: fail it now instead of leaving it queued. */
      fatal: boolean;
    };

const RULE_RE = /^[a-z0-9-]{1,64}$/;
const MAX_RULES = 20;

function refuse(check: StartCheck, rules: string[], fatal = false): StartCheckResult {
  const clean = rules.map((r) => (RULE_RE.test(r) ? r : 'unknown-rule')).slice(0, MAX_RULES);
  return { ok: false, check, rules: clean.length > 0 ? clean : [check], fatal };
}

type CheckCtx = Pick<ServiceContext, 'config' | 'store' | 'factory' | 'gates' | 'clock' | 'forge'>;

export async function runStartChecks(ctx: CheckCtx, run: Run, item: WorkItem): Promise<StartCheckResult> {
  const config = ctx.factory.current();
  if (!config) return refuse('config-invalid', ['no-applied-config']);
  const app = config.apps[run.app];
  if (!app) return refuse('config-invalid', ['unknown-app']);
  if (!config.policy.apps[run.app]?.triggers.includes('request'))
    return refuse('config-invalid', ['trigger-not-allowed']);

  if ((await ctx.store.getFactoryState()).paused) return refuse('paused', ['paused']);

  // Invariant 1: only the owner's items, on repos in the owner's account, start anything.
  if (item.requesterId !== ctx.config.owner.id || item.app !== run.app)
    return refuse('owner-mismatch', ['not-owner'], true);
  if (app.repo.owner.toLowerCase() !== ctx.config.owner.login.toLowerCase())
    return refuse('owner-mismatch', ['repo-not-owned'], true);

  if (!ctx.config.extraUsageOffConfirmedAt) return refuse('extra-usage-unconfirmed', ['extra-usage-unconfirmed']);

  // A run's tier and model ID are frozen at accept: when they are no longer allowed, this run
  // fails (`retry` makes a run on the current model) and the runs behind it go on (M2).
  const ceilings = config.policy.ceilings;
  if (!ceilings.models.includes(run.modelTier)) return refuse('model-not-allowed', ['model-not-allowed'], true);
  if (config.models.tiers[run.modelTier] !== run.modelId)
    return refuse('model-not-allowed', ['model-id-mismatch'], true);

  const over: string[] = [];
  if (config.runner.maxTurns > ceilings.maxTurns) over.push('max-turns');
  if (config.runner.timeoutMinutes > ceilings.timeoutMinutes) over.push('timeout-minutes');
  if (config.lane.maxOpenPRs > ceilings.maxOpenPRs) over.push('max-open-prs');
  if (over.length > 0) return refuse('limits-over-ceiling', over);

  if ((await dailyRunsUsed(ctx)) >= ctx.config.dailyRunCap) return refuse('daily-cap', ['daily-cap']);

  const open = await openLanePrs(ctx, config, run.lane);
  if (open === null) return refuse('lane-full', ['lane-unreadable']);
  if (open >= laneOpenPrLimit(config)) return refuse('lane-full', ['lane-full']);

  // Invariant 14: the CI credential check passes before any unattended run. A throw is a fail.
  let ci: Awaited<ReturnType<ServiceContext['gates']['ciCheck']>>;
  try {
    ci = await ctx.gates.ciCheck(run.app);
  } catch {
    return refuse('ci-check', ['ci-check-unavailable']);
  }
  if (!ci.passed || ci.treeSha === null) {
    const rules = [...new Set(ci.failures.map((f) => f.rule))];
    return refuse('ci-check', rules.length > 0 ? rules : ['ci-check-failed']);
  }

  return { ok: true, config };
}

/**
 * What the daily run cap counts today (UTC): runs started, plus v0.2's session review attempts
 * (run-less `verify` steps, §3.3), each of which costs one run (§12 call e).
 */
export async function dailyRunsUsed(ctx: Pick<ServiceContext, 'store' | 'clock'>): Promise<number> {
  const since = utcDayStart(ctx.clock.now());
  const [runs, sessionReviews] = await Promise.all([
    ctx.store.countRunsStartedSince(since),
    ctx.store.countSessionVerifyStepsSince(since),
  ]);
  return runs + sessionReviews;
}

/**
 * Open pull requests on the lane (M3), across every app: the lane's live runs with a PR, plus
 * every open `factory/**` PR on the apps' repos, which counts the PRs that failed, expired and
 * killed runs leave open. Null when a repo cannot be read (fail closed: do not start).
 */
export async function openLanePrs(
  ctx: Pick<ServiceContext, 'store' | 'forge'>,
  config: EffectiveConfig,
  lane: Run['lane'],
): Promise<number | null> {
  const repoKey = (r: { owner: string; name: string }) => `${r.owner}/${r.name}`.toLowerCase();
  const open = new Set<string>();
  for (const r of await ctx.store.listRuns({ states: ['running', 'waiting'] })) {
    if (r.lane !== lane || r.prNumber === null) continue;
    const repo = config.apps[r.app]?.repo;
    open.add(`${repo ? repoKey(repo) : `app:${r.app}`}#${r.prNumber}`);
  }
  // `factory/**` is the request lane's branch space (§11 ruleset 2); sessions use `session/`.
  if (lane === 'development') {
    const repos = new Map(Object.values(config.apps).map((a) => [repoKey(a.repo), a.repo]));
    for (const [key, repo] of repos) {
      try {
        for (const pr of await ctx.forge.listOpenPRs(repo)) {
          if (isFactoryBranch(pr.headRef)) open.add(`${key}#${pr.number}`);
        }
      } catch {
        return null;
      }
    }
  }
  return open.size;
}
