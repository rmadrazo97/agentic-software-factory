// The local policies in force, combined by the spec's table (combine/table.ts), in the shape the
// guardrails layer and the effective configuration read. One implementation of the table serves
// both this and `SpecApi.combine`, so validation and the service cannot disagree.
import type { PolicySpec, Tier } from '@asf/api';
import { BUILT_IN_POLICY, combine, meet } from './combine/table.js';
import { CORE_PACK_ALIAS } from './core-pack.js';
import type { Factory } from './generated/factory.js';
import type { Policy } from './generated/policy.js';
import type { ManifestFile, Tree } from './tree.js';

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

/** The local policy files listed in `spec.policies` (the ones in force). */
export function policiesInForce(tree: Tree): ManifestFile[] {
  const listed = ((tree.factory?.parsed.value as Factory | undefined)?.spec.policies ?? []).filter(
    (r) => !r.includes(':'),
  );
  return listed.map((n) => tree.policies.get(n)).filter((p): p is ManifestFile => p !== undefined);
}

/** The core pack's policies listed in `spec.policies` (`core:<name>`), with their lines. */
export function packPolicyRefs(tree: Tree): { name: string; line: number }[] {
  const f = tree.factory;
  if (!f) return [];
  const prefix = `${CORE_PACK_ALIAS}:`;
  return ((f.parsed.value as Factory).spec.policies ?? []).flatMap((ref, i) =>
    ref.startsWith(prefix) ? [{ name: ref.slice(prefix.length), line: f.parsed.locate(['spec', 'policies', i]) }] : [],
  );
}

/**
 * Every policy in force, by the table and the floor rule: the built-in default, the listed local
 * policies over it, then the listed pack policies (`packs`, already looked up), which only tighten.
 */
export function treePolicy(tree: Tree, packs: readonly PolicySpec[] = []): PolicySpec {
  const local = policiesInForce(tree).map((p) => policySpecOf(p.parsed.value as Policy));
  return combine({ builtIn: BUILT_IN_POLICY, local, packs });
}
