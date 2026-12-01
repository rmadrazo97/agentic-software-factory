// The onboarding gate gaps the service computes itself (plan-v0.5 3.4 step 4): from the new
// repo's protected head (`Forge.readProtected`: the two workflow files) and its default branch's
// `BranchRules.requiredChecks`. Never from the step's `OnboardReport`: an agent cannot report a
// gate as present. Everything unreadable fails closed: the gap is reported.
import { CODE_HEALTH_STATUS, ONBOARD_GAP_CODES, type OnboardGapCode, type Repo } from '@asf/api';
import type { Forge } from '@asf/seams';

/**
 * Where the owner commits the two job templates (`packs/core/templates/ci/{code-health,diff-coverage}/`)
 * in an app repo (ours: the template's name under `.github/workflows/`, either YAML extension).
 */
export const CODE_HEALTH_WORKFLOW_PATHS = [
  '.github/workflows/code-health.yml',
  '.github/workflows/code-health.yaml',
] as const;
export const DIFF_COVERAGE_WORKFLOW_PATHS = [
  '.github/workflows/diff-coverage.yml',
  '.github/workflows/diff-coverage.yaml',
] as const;

export type GapForge = Pick<Forge, 'readProtected' | 'defaultBranch' | 'branchRules'>;

/** The facts the gaps are read from; null where the forge did not say. */
export interface GateFacts {
  /** Workflow files present (non-empty) at the protected head; null: the head could not be read. */
  present: ReadonlySet<string> | null;
  /** The default branch's required checks; null: the forge does not say or refused (never `[]`). */
  requiredChecks: readonly string[] | null;
}

/** Pure: the gap codes, in `ONBOARD_GAP_CODES` order. Unknown is a gap. */
export function gateGaps(f: GateFacts): OnboardGapCode[] {
  const has = (paths: readonly string[]) => f.present !== null && paths.some((p) => f.present?.has(p));
  const gaps = new Set<OnboardGapCode>();
  if (!has(CODE_HEALTH_WORKFLOW_PATHS)) gaps.add('code-health-job-missing');
  if (f.requiredChecks === null || !f.requiredChecks.includes(CODE_HEALTH_STATUS)) gaps.add('code-health-not-required');
  if (!has(DIFF_COVERAGE_WORKFLOW_PATHS)) gaps.add('diff-coverage-missing');
  return ONBOARD_GAP_CODES.filter((c) => gaps.has(c));
}

/** Reads the facts of `repo` from the forge. Never throws: a failed read is `null` (a gap). */
export async function readGateFacts(forge: GapForge, repo: Repo): Promise<GateFacts> {
  const paths = [...CODE_HEALTH_WORKFLOW_PATHS, ...DIFF_COVERAGE_WORKFLOW_PATHS];
  let present: Set<string> | null = null;
  try {
    const { files } = await forge.readProtected(repo, paths);
    present = new Set(paths.filter((p) => (files.get(p)?.toString('utf8').trim().length ?? 0) > 0));
  } catch {
    present = null;
  }
  let requiredChecks: string[] | null = null;
  try {
    const branch = await forge.defaultBranch(repo);
    // V5-4: a refused rules request throws; that is "does not say" (null), never "none required".
    requiredChecks = (await forge.branchRules(repo, branch.name)).requiredChecks;
  } catch {
    requiredChecks = null;
  }
  return { present, requiredChecks };
}

/** The service's gate gaps for a new app's repo (3.4 step 4). */
export async function onboardGateGaps(forge: GapForge, repo: Repo): Promise<OnboardGapCode[]> {
  return gateGaps(await readGateFacts(forge, repo));
}
