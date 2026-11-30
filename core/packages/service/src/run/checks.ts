// Start checks the worker runs on a claimed run before its first step (plan §12 "queued",
// §13 invariants 1, 8, 14, 16). Each check fails closed: missing data means "do not start".
// The harness pin, preflight and sandbox `create` checks run in the executor, for every step.
import type { EffectiveConfig, Run, StartCheck, WorkItem } from '@asf/api';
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

type CheckCtx = Pick<ServiceContext, 'config' | 'store' | 'factory' | 'gates' | 'clock'>;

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

  const ceilings = config.policy.ceilings;
  if (!ceilings.models.includes(run.modelTier)) return refuse('model-not-allowed', ['model-not-allowed']);
  if (config.models.tiers[run.modelTier] !== run.modelId) return refuse('model-not-allowed', ['model-id-mismatch']);

  const over: string[] = [];
  if (config.runner.maxTurns > ceilings.maxTurns) over.push('max-turns');
  if (config.runner.timeoutMinutes > ceilings.timeoutMinutes) over.push('timeout-minutes');
  if (config.lane.maxOpenPRs > ceilings.maxOpenPRs) over.push('max-open-prs');
  if (over.length > 0) return refuse('limits-over-ceiling', over);

  const used = await ctx.store.countRunsStartedSince(utcDayStart(ctx.clock.now()));
  if (used >= ctx.config.dailyRunCap) return refuse('daily-cap', ['daily-cap']);

  if ((await ctx.store.countOpenRunPrs(run.app)) >= laneOpenPrLimit(config)) return refuse('lane-full', ['lane-full']);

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
