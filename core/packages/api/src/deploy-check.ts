// Ship v1 (F2): the deploy state a merged item shows. The product repo owns its deploy workflow; the
// factory only reads the check named `deploy` on the merge commit (`forge.checks`) and reports it.
// Display only: no gate, merge, accept or undo reads it, so a forged check named `deploy` changes
// nothing. The word is `passed`, not `live`: the factory reports the client's check and does not
// test production.
import { z } from 'zod';
import { ShaSchema } from './ids.js';
import type { CheckStatus } from './steps.js';

/** The one check name read, exactly (case-sensitive). v1 has no setting for it. */
export const DEPLOY_CHECK_NAME = 'deploy';

/** How long the service may reuse one read of a repo and commit. */
export const DEPLOY_CHECK_CACHE_MS = 30_000;

/**
 * `passed` success; `failed` failure (the forge maps a cancelled run to failure, so "failed or
 * cancelled"); `pending` not completed; `skipped` neutral or skipped; `none` no check named
 * `deploy`; `unknown` the forge read failed. A failed read is never a pass.
 */
export const DEPLOY_CHECK_STATES = ['passed', 'failed', 'pending', 'skipped', 'none', 'unknown'] as const;
export type DeployCheckState = (typeof DEPLOY_CHECK_STATES)[number];

/** On `status {key}` of a merged item: the state of `deploy` on its merge commit `sha`. */
export const DeployCheckSchema = z
  .object({
    state: z.enum(DEPLOY_CHECK_STATES),
    sha: ShaSchema,
  })
  .strict();
export type DeployCheck = z.infer<typeof DeployCheckSchema>;

const FROM_STATUS: Record<CheckStatus, DeployCheckState> = {
  success: 'passed',
  failure: 'failed',
  pending: 'pending',
  neutral: 'skipped',
};

/** Worst first, when a forge gives more than one row named `deploy`. */
const SEVERITY: Record<CheckStatus, number> = { failure: 3, pending: 2, neutral: 1, success: 0 };

/**
 * The deploy state from the merge commit's checks. `null`: the forge read failed (`unknown`). Only
 * the row named exactly `deploy` counts; none is `none`. `forge.checks` already keeps the latest row
 * per name; if more than one is given anyway, the worst wins, so a pass never hides a failure.
 */
export function deployCheckState(
  checks: readonly { readonly name: string; readonly status: CheckStatus }[] | null,
): DeployCheckState {
  if (checks === null) return 'unknown';
  let worst: CheckStatus | null = null;
  for (const c of checks) {
    if (c.name !== DEPLOY_CHECK_NAME) continue;
    if (worst === null || SEVERITY[c.status] > SEVERITY[worst]) worst = c.status;
  }
  return worst === null ? 'none' : FROM_STATUS[worst];
}

/**
 * The `deploy` field for a merged item, or `undefined` (leave the field out) when the item has no
 * merge SHA: not merged, or merged before the service recorded one.
 */
export function deployCheckOf(
  mergeSha: string | null | undefined,
  checks: readonly { readonly name: string; readonly status: CheckStatus }[] | null,
): DeployCheck | undefined {
  if (mergeSha === null || mergeSha === undefined || !ShaSchema.safeParse(mergeSha).success) return undefined;
  return { state: deployCheckState(checks), sha: mergeSha };
}
