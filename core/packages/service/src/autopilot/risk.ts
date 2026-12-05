// AU-16: the effective risk as the review brief and the status comments show it. Fixed words only
// (`riskLine`): never text from the brief, a comment or a path.
import { type EffectiveConfig, effectiveRisk, riskLine, riskWithin } from '@asf/api';
import type { ServiceContext } from '../context.js';

/**
 * The review brief's risk line for a run's head (its changed `files`); null when unclassified or
 * unreadable. Q-M1: `needsApproval` (the `/approve` hint) only when `candidate`: the service may
 * merge the head by itself (an `/approve` cannot ship anything else).
 */
export async function reviewRiskOf(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  files: readonly string[],
  config: Pick<EffectiveConfig, 'policy'>,
  candidate = true,
): Promise<{ line: string; needsApproval: boolean } | null> {
  try {
    const run = await ctx.store.getRun(runId);
    const brief = run ? await ctx.store.getBrief(run.briefId) : null;
    if (!run || !brief || brief.body.risk === undefined) return null;
    const r = effectiveRisk(brief.body, { paths: files, areas: config.policy.areas, app: run.app });
    const limit = config.policy.autoMergeMaxRisk;
    return { line: riskLine(r), needsApproval: candidate && limit !== undefined && !riskWithin(r.risk, limit) };
  } catch {
    return null;
  }
}
