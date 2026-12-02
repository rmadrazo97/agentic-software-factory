// The tier of a pull request whose repo holds app roots (onboarding §6: policy paths are relative
// to the app root; E-MAP-a: each pull request under its own tier). The service's own tier function
// (`service/src/gates/tier.ts` `chooseTier`) stays the one judge: it is called once per run app
// with that app's files made relative to its root, and the most reviewed answer wins. Two checks
// are added on the repo paths, which app-relative matching alone could miss: the never-auto-merge
// and always-human lists, and a file that belongs to no run app (`outside-app` refuses such a
// publish; a person's push can still add one).
//
// One app at the repo root (every install before MAP) passes the input through untouched, so the
// answer is the service's exactly (inv-X-1).
import {
  ALWAYS_HUMAN_PATHS,
  type EffectiveAutoMerge,
  matchAny,
  neverAutoMergeClass,
  type Repo,
  TIER_REASONS,
  type TierReason,
} from '@asf/api';
import { appsInRepo } from './apps.js';
import type { ChooseTier, MapConfig, TierDecisionLike, TierInputLike } from './contract.js';
import { filesOfApp, outsideAppHits } from './scope.js';

const FULL = 'full-review' as const;

function ordered(reasons: Iterable<TierReason>): TierReason[] {
  const set = new Set(reasons);
  return TIER_REASONS.filter((r) => set.has(r));
}

/** The more reviewed of several decisions, with the union of their reasons (as the service's). */
export function stricter(decisions: readonly TierDecisionLike[]): TierDecisionLike {
  if (decisions.length === 0) return { tier: FULL, reasons: ['no-policy'] };
  if (decisions.every((d) => d.tier !== FULL)) return { tier: 'approve-merge', reasons: [] };
  return { tier: FULL, reasons: ordered(decisions.flatMap((d) => d.reasons)) };
}

export interface AppTierInput extends Omit<TierInputLike, 'config' | 'app'> {
  config: MapConfig | null;
  repo: Repo;
  /** The run's apps in `repo` (one for an ordinary item; a leg's apps for a cross-app item). */
  runApps: readonly string[];
}

/** The tier of a pull request in `repo` for `runApps`, by the service's `chooseTier`. */
export function chooseAppTier(i: AppTierInput, chooseTier: ChooseTier): TierDecisionLike {
  const { repo, runApps, ...rest } = i;
  const first = [...runApps].sort()[0];
  if (first === undefined) return { tier: FULL, reasons: ['data-unavailable'] };
  const base: TierInputLike = { ...rest, app: first };
  if (!i.config || !i.pr) return chooseTier(base);
  const config = i.config;
  const apps = appsInRepo(config, repo);
  // Pass-through: the repo's only app, at its root, owns every path, as before MAP.
  if (runApps.length === 1 && apps.length === 1 && apps[0]?.name === first && apps[0].root === '') {
    return chooseTier(base);
  }

  const pr = i.pr;
  const decisions: TierDecisionLike[] = [];
  for (const app of [...new Set(runApps)].sort()) {
    const files = filesOfApp(config, repo, app, pr.files);
    if (files.length === 0) continue;
    decisions.push(chooseTier({ ...base, app, pr: { ...pr, files } }));
  }
  if (decisions.length === 0) decisions.push(chooseTier(base));
  const extra: TierReason[] = [];
  if (outsideAppHits(config, repo, runApps, pr.files).length > 0) extra.push('data-unavailable');
  if (pr.files.some((f) => neverAutoMergeClass(f) !== null || matchAny(ALWAYS_HUMAN_PATHS, f))) {
    extra.push('never-auto-merge-path');
  }
  if (extra.length > 0) decisions.push({ tier: FULL, reasons: extra });
  return stricter(decisions);
}

/**
 * Whether `mergeTiers.autoMerge.apps` covers the run (the would-auto-merge report, still
 * `report-only`, inv-43): every run app must be listed. No tier, or no list read as "every app"
 * only when the field was omitted (`apps: null`).
 */
export function autoMergeCoversApps(
  autoMerge: EffectiveAutoMerge | null | undefined,
  runApps: readonly string[],
): boolean {
  if (!autoMerge || runApps.length === 0) return false;
  if (autoMerge.apps === null) return true;
  const listed = autoMerge.apps;
  return runApps.every((a) => listed.includes(a));
}
