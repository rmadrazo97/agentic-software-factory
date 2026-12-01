// The local policies in force, combined by the spec's table (combine/table.ts), in the shape the
// guardrails layer and the effective configuration read. One implementation of the table serves
// both this and `SpecApi.combine`, so validation and the service cannot disagree.
import type { PolicySpec, Tier } from '@asf/api';
import { meet } from './combine/table.js';
import type { Policy } from './generated/policy.js';

export interface CombinedCeilings {
  maxTurns: number | null;
  timeoutMinutes: number | null;
  maxOpenPRs: number | null;
  maxBudgetUsd: number | null;
  /** Null: no policy sets it (no constraint). */
  models: string[] | null;
}

export interface CombinedPolicy {
  /** App → allowed triggers, intersected over the policies that list the app; null: every trigger. */
  apps: Map<string, string[] | null>;
  areas: { apps: string[] | null; paths: string[]; maxTier: Tier | null }[];
  approveMerge: { maxLines: number | null; require: string[] } | null;
  ceilings: CombinedCeilings;
  deny: string[];
}

/** A parsed Policy document's spec as the api's `PolicySpec` (the same fields). */
export function policySpecOf(p: Policy): PolicySpec {
  return p.spec as PolicySpec;
}

/** Projects a combined `PolicySpec` onto the fields the guardrails and effective config read. */
export function toCombined(spec: PolicySpec): CombinedPolicy {
  const am = spec.mergeTiers?.approveMerge;
  const c = spec.ceilings ?? {};
  return {
    apps: new Map(Object.entries(spec.apps ?? {}).map(([app, gate]) => [app, gate.triggers ?? null])),
    areas: (spec.areas ?? []).map((a) => ({ apps: a.apps ?? null, paths: [...a.paths], maxTier: a.maxTier ?? null })),
    approveMerge: am ? { maxLines: am.maxLines ?? null, require: am.require ?? [] } : null,
    ceilings: {
      maxTurns: c.maxTurns ?? null,
      timeoutMinutes: c.timeoutMinutes ?? null,
      maxOpenPRs: c.maxOpenPRs ?? null,
      maxBudgetUsd: c.maxBudgetUsd ?? null,
      models: c.models ?? null,
    },
    deny: spec.dataBoundaries?.deny ?? [],
  };
}

/** The listed local policies combined by the table (no built-in default, no pack policy). */
export function combineLocalSpecs(policies: readonly PolicySpec[]): PolicySpec {
  return policies.reduce<PolicySpec>((acc, p) => meet(acc, p, 'table'), {});
}

export function combinePolicies(policies: readonly Policy[]): CombinedPolicy {
  return toCombined(combineLocalSpecs(policies.map(policySpecOf)));
}
