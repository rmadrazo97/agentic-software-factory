// Test fixtures: a full `MapConfig` built from the legacy multi-app example
// (packages/spec/src/testing/fixtures/examples-legacy/multi-app), plus a stand-in for the service's
// tier function.
import { matchAny, neverAutoMergeClass, type Repo, TIER_REASONS, type TierReason } from '@asf/api';
import type {
  ChooseTier,
  CrossAppLeg,
  EffectiveAppV1x,
  EffectivePolicyAppV1x,
  MapConfig,
  TierDecisionLike,
} from '../contract.js';

export const repo = (owner: string, name: string): Repo => ({ owner, name });

export const CONTROL = repo('acme', 'control');
export const PLATFORM = repo('acme', 'platform');
export const API = repo('acme', 'api');
export const MOBILE = repo('acme', 'mobile');

export interface ConfigParts {
  apps?: Record<string, EffectiveAppV1x>;
  policyApps?: Record<string, EffectivePolicyAppV1x>;
  areas?: MapConfig['policy']['areas'];
  deny?: string[];
  approveMerge?: MapConfig['policy']['approveMerge'];
  autoMerge?: MapConfig['policy']['autoMerge'];
}

export function makeConfig(p: ConfigParts = {}): MapConfig {
  return {
    commit: 'a'.repeat(40),
    runner: {
      harness: { type: 'claude-code', version: '2.1.0' },
      model: 'tier/coding-mid',
      maxTurns: 40,
      timeoutMinutes: 30,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 5,
    },
    attended: null,
    apps: p.apps ?? { app: { repo: API } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: p.policyApps ?? { app: { triggers: ['request'] } },
      areas: p.areas ?? [],
      approveMerge: p.approveMerge === undefined ? { maxLines: 400, require: ['ci'] } : p.approveMerge,
      autoMerge: p.autoMerge ?? null,
      ceilings: { maxTurns: 60, timeoutMinutes: 45, maxOpenPRs: 10, models: ['tier/coding-mid'] },
      deny: p.deny ?? [],
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'claude-x' } },
  };
}

/** The example's four apps: `shared` (control repo, read by all), `web` in a monorepo, `api`, `mobile`. */
export function exampleConfig(over: Partial<ConfigParts> = {}): MapConfig {
  return makeConfig({
    apps: {
      shared: { repo: CONTROL },
      web: { repo: PLATFORM, path: 'apps/web' },
      admin: { repo: PLATFORM, path: 'apps/admin' },
      api: { repo: API, environment: 'tools/dev/devcontainer.json' },
      mobile: { repo: MOBILE },
    },
    policyApps: {
      shared: { triggers: ['request', 'backlog'], readers: ['*'] },
      api: { triggers: ['request', 'backlog'], readers: ['web', 'mobile'] },
      web: { triggers: ['request', 'backlog'] },
      admin: { triggers: ['request'] },
      mobile: { triggers: ['request'] },
    },
    areas: [
      { apps: ['api'], paths: ['openapi.yaml', 'db/migrations/**'], maxTier: 'full-review' },
      { apps: ['shared'], paths: ['AGENTS.md', 'context/**'], maxTier: 'full-review' },
    ],
    deny: ['**/*.pem', '**/.env*', 'legacy/billing/**'],
    ...over,
  });
}

/**
 * A stand-in for `service/src/gates/tier.ts` `chooseTier`, faithful on what MAP changes: area caps
 * by app (paths matched as given), the line bound, the never-auto-merge list and data checks.
 * It records every call so tests can see what the service's function would have been asked.
 */
export function stubChooseTier(): ChooseTier & { calls: Parameters<ChooseTier>[0][] } {
  const calls: Parameters<ChooseTier>[0][] = [];
  const fn = ((i) => {
    calls.push(i);
    const reasons = new Set<TierReason>();
    if (!i.config) return { tier: 'full-review', reasons: ['no-policy'] };
    const approve = i.config.policy.approveMerge;
    if (!approve) reasons.add('no-approve-merge-tier');
    if (!i.pr || !i.checks) reasons.add('data-unavailable');
    if (i.pr) {
      if (approve && i.pr.additions + i.pr.deletions > approve.maxLines) reasons.add('too-many-lines');
      if (i.pr.files.some((f) => neverAutoMergeClass(f) !== null)) reasons.add('never-auto-merge-path');
      const capped = i.config.policy.areas.filter(
        (a) => a.maxTier === 'full-review' && (a.apps === null || a.apps.includes(i.app)),
      );
      if (i.pr.files.some((f) => capped.some((a) => matchAny(a.paths, f)))) reasons.add('area-cap');
    }
    const list = TIER_REASONS.filter((r) => reasons.has(r));
    const out: TierDecisionLike =
      list.length === 0 ? { tier: 'approve-merge', reasons: [] } : { tier: 'full-review', reasons: list };
    return out;
  }) as ChooseTier & { calls: Parameters<ChooseTier>[0][] };
  fn.calls = calls;
  return fn;
}

export const GREEN = [{ name: 'ci', status: 'success' }] as const;

export function leg(
  seq: number,
  phase: CrossAppLeg['phase'],
  apps: string[],
  r: Repo,
  state: CrossAppLeg['state'] = 'planned',
  prNumber: number | null = null,
): CrossAppLeg {
  return {
    workItemId: '00000000-0000-4000-8000-000000000001',
    seq,
    phase,
    apps,
    repo: r,
    state,
    runId: null,
    prNumber,
  };
}
