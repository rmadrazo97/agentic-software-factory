// plan-ofs WP2b: a copy of S/sandbox.ts. In profile 1 the default runner's block is read from
// `networkPolicy` and the runner's `x-asf.isolation` (view.ts `defaultSandboxOf`, §5.6 inverted).
//
// v0.6 (plan-v0.6 §3.6): a Runner's sandbox block against the combined ceilings, as the
// guardrails layer checks it and the effective configuration narrows it. One module, so
// validation and `EffectiveLane.sandbox` cannot disagree.
//
// Orders, strongest or narrowest first (the api's): isolation `vm` < `gvisor` < `container`,
// egress `none` < `package-mirrors` < `open`. A ceiling no policy sets reads fail closed: `vm`,
// `none`, no host (the built-in default sets `vm` and `package-mirrors`, so only `allowHosts` is
// ever unset in practice). An unset Runner field takes the spec's default (`vm`,
// `package-mirrors`, no host) narrowed to the ceiling: a default never fails validation, a value a
// Runner states above its ceiling does.
import type { EffectiveSandbox, EgressLevel, IsolationLevel } from '@asf/api';
import { EGRESS_ORDER, ISOLATION_ORDER, isolationRank } from '@asf/api';
import type { RunnerSandbox as Sandbox } from './view.js';

/** The spec's Runner defaults (docs/factory-as-code: "default `vm`, `package-mirrors`"). */
export const RUNNER_SANDBOX_DEFAULTS: Readonly<{ isolation: IsolationLevel; egress: EgressLevel }> = Object.freeze({
  isolation: 'vm',
  egress: 'package-mirrors',
});

/** The three sandbox ceilings after the combine; null: no policy sets it. */
export interface SandboxCeilings {
  isolation: IsolationLevel | null;
  egress: EgressLevel | null;
  allowHosts: string[] | null;
}

/** The effective ceilings (`EffectivePolicy.ceilings`): unset reads `vm`, `none`, no host. */
export function effectiveSandboxCeilings(c: SandboxCeilings): {
  isolation: IsolationLevel;
  egress: EgressLevel;
  allowHosts: string[];
} {
  return {
    isolation: c.isolation ?? 'vm',
    egress: c.egress ?? 'none',
    allowHosts: [...new Set(c.allowHosts ?? [])],
  };
}

/** Rank of an egress value; an unknown one ranks wider than `open` (a setting) — fail closed. */
export function egressRank(e: string): number {
  const r = (EGRESS_ORDER as readonly string[]).indexOf(e);
  return r < 0 ? EGRESS_ORDER.length : r;
}

/** True when `setting` is no wider than `ceiling`; an unknown ceiling reads as `none`. */
export function egressWithin(setting: string, ceiling: string): boolean {
  const bound = (EGRESS_ORDER as readonly string[]).includes(ceiling) ? egressRank(ceiling) : 0;
  return egressRank(setting) <= bound;
}

/**
 * True when `setting` is no weaker than `ceiling` (`rank(setting) ≤ rank(ceiling)`); an unknown
 * ceiling reads as `vm` and an unknown setting ranks below every level (api `isolationRank`).
 */
export function isolationWithin(setting: string, ceiling: string): boolean {
  const bound = (ISOLATION_ORDER as readonly string[]).includes(ceiling) ? isolationRank(ceiling) : 0;
  return isolationRank(setting) <= bound;
}

/** The hosts of `hosts` that `ceiling` does not list (unset ceiling: every one). */
export function hostsOutside(hosts: readonly string[], ceiling: readonly string[] | null): string[] {
  return [...new Set(hosts.filter((h) => !(ceiling ?? []).includes(h)))];
}

/**
 * `EffectiveLane.sandbox`: the Runner's block with its defaults, narrowed to the ceilings. Total
 * and fail closed: a value above its ceiling (which validation refuses first) becomes the ceiling,
 * a host the ceiling does not list is dropped.
 */
export function effectiveSandbox(runner: Sandbox | undefined, c: SandboxCeilings): EffectiveSandbox {
  const ceil = effectiveSandboxCeilings(c);
  const isolation = runner?.isolation ?? RUNNER_SANDBOX_DEFAULTS.isolation;
  const egress = runner?.egress ?? RUNNER_SANDBOX_DEFAULTS.egress;
  return {
    isolation: isolationWithin(isolation, ceil.isolation) ? isolation : ceil.isolation,
    egress: egressWithin(egress, ceil.egress) ? egress : ceil.egress,
    allowHosts: [...new Set(runner?.allowHosts ?? [])].filter((h) => ceil.allowHosts.includes(h)),
  };
}
