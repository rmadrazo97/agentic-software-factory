// One Policy document's guardrail fields (spec "Policy"; v0.3 §3.5), shared by `config.ts`
// (`SpecApi.combine`, `EffectiveConfig`) and `pack.ts` (`CorePack.policies`). Types, and the two
// bounds of issue 24's secret-scan fixtures (`secret-fixtures.ts` re-exports them).
import type { AppReviews, AutoMergeMode, Tier } from './states.js';

/** Issue 24: at most this many fixture globs per repo, each at most `glob` characters; the reason at most `reason`. */
export const SECRET_FIXTURE_LIMITS = { globs: 50, glob: 200, reason: 300 } as const;

/**
 * Issue 24: a fixture glob's characters: letters, digits, `.`, `_`, `-`, `@`, `+`, `/` and `*`. No
 * `?`, `[`, space or backslash, so the glob compiles to the same regular expression in JavaScript
 * and in POSIX ERE. No leading `/`, no `.` or `..` segment, no empty segment (checked in
 * `fixtureGlobProblem`).
 */
export const SECRET_FIXTURE_GLOB_RE = /^[A-Za-z0-9._@+*/-]+$/;

export type EgressLevel = 'none' | 'package-mirrors' | 'open';
export type IsolationLevel = 'vm' | 'gvisor' | 'container';
export type HistoryLevel = 'none' | 'aggregates' | 'full';

/**
 * One Policy document's guardrail fields as parsed (spec "Policy"), every field optional: a field
 * left unset adds no constraint. The input and output of `SpecApi.combine`. Lists are
 * intersected or unioned, numbers take the min, ordered levels the least permissive, per the
 * spec's table; no field uses max.
 */
export interface PolicySpec {
  levels?: { ship?: string[]; build?: string[]; propose?: string[] };
  /** Decision 75: `reviews`, the per-repo opt-out of required reviews (`APP_REVIEWS`). */
  apps?: Record<string, { triggers?: string[]; readers?: string[]; credentials?: string[]; reviews?: AppReviews }>;
  areas?: { apps?: string[]; paths: string[]; ship?: string[]; build?: string[]; maxTier?: Tier }[];
  mergeTiers?: {
    autoMerge?: { apps?: string[]; paths?: string[]; maxLines?: number; require?: string[]; mode?: AutoMergeMode };
    approveMerge?: { paths?: string[]; maxLines?: number; require?: string[] };
  };
  ceilings?: {
    tools?: string[];
    models?: string[];
    egress?: EgressLevel;
    allowHosts?: string[];
    maxTurns?: number;
    maxBudgetUsd?: number;
    timeoutMinutes?: number;
    maxOpenPRs?: number;
    maxRaisedPerDay?: number;
    maxOpenRaised?: number;
    isolation?: IsolationLevel;
  };
  dataBoundaries?: { deny?: string[]; history?: HistoryLevel };
  packs?: { allow?: string[] };
  /**
   * Issue 24: onboarding's secret-scan fixtures, keyed by repo URL (`secret-fixtures.ts`). A local
   * policy only: a pack policy cannot declare them (the combine floor drops them).
   */
  onboarding?: { secretScan?: Record<string, { fixtures: string[]; reason: string }> };
}
