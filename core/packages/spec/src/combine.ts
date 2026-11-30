// Combines the listed local policies by the spec's table (docs/factory-as-code, "Reuse and
// merging"), for the fields v0.1 enforces. v0.1 admits one policy (`local`); combining several
// keeps the guardrails layer correct for the full spec, so a later rung only drops a subset row.
import type { Tier } from '@asf/api';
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

function minOf(a: number | null, b: number | undefined): number | null {
  if (b === undefined) return a;
  return a === null ? b : Math.min(a, b);
}

function intersect(a: string[] | null, b: readonly string[] | undefined): string[] | null {
  if (b === undefined) return a;
  return a === null ? [...b] : a.filter((x) => b.includes(x));
}

function union(a: readonly string[], b: readonly string[] | undefined): string[] {
  return b === undefined ? [...a] : [...a, ...b.filter((x) => !a.includes(x))];
}

export function combinePolicies(policies: readonly Policy[]): CombinedPolicy {
  const out: CombinedPolicy = {
    apps: new Map(),
    areas: [],
    approveMerge: null,
    ceilings: { maxTurns: null, timeoutMinutes: null, maxOpenPRs: null, maxBudgetUsd: null, models: null },
    deny: [],
  };
  for (const { spec } of policies) {
    for (const [app, gate] of Object.entries(spec.apps ?? {})) {
      const prev = out.apps.get(app) ?? null;
      out.apps.set(app, intersect(prev, gate.triggers));
    }
    for (const area of spec.areas ?? []) {
      out.areas.push({
        apps: area.apps ? [...area.apps] : null,
        paths: [...area.paths],
        maxTier: area.maxTier ?? null,
      });
    }
    const am = spec.mergeTiers?.approveMerge;
    if (am) {
      out.approveMerge = {
        maxLines: minOf(out.approveMerge?.maxLines ?? null, am.maxLines),
        require: union(out.approveMerge?.require ?? [], am.require),
      };
    }
    const c = spec.ceilings ?? {};
    out.ceilings = {
      maxTurns: minOf(out.ceilings.maxTurns, c.maxTurns),
      timeoutMinutes: minOf(out.ceilings.timeoutMinutes, c.timeoutMinutes),
      maxOpenPRs: minOf(out.ceilings.maxOpenPRs, c.maxOpenPRs),
      maxBudgetUsd: minOf(out.ceilings.maxBudgetUsd, c.maxBudgetUsd),
      models: intersect(out.ceilings.models, c.models),
    };
    out.deny = union(out.deny, spec.dataBoundaries?.deny);
  }
  return out;
}
