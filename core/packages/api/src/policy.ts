// One Policy document's guardrail fields (spec "Policy"; v0.3 §3.5), shared by `config.ts`
// (`SpecApi.combine`, `EffectiveConfig`) and `pack.ts` (`CorePack.policies`). Types only.
// AU-1: the standing accept rule's shape.
import type { AutoAcceptRule } from './auto-accept.js';
import type { DecisionDoor } from './decision-doors.js';
import type { ReviewSeverity } from './review-agent.js';
// AU-16: the risk a merge may carry without an approval.
import type { RiskLevel } from './risk.js';
import type { AppReviews, AutoMergeMode, Tier } from './states.js';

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
  apps?: Record<
    string,
    { triggers?: string[]; readers?: string[]; credentials?: string[]; reviews?: AppReviews; untested?: true }
  >;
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
  /**
   * Draft decision 94: self-hosted runner labels the owner declares per repo URL (`ci-runners.ts`),
   * which rule 4 of the CI credential check accepts. A local policy only: a pack policy cannot
   * declare them (refused by `checkSubset`; the combine floor drops them).
   */
  ciRunners?: Record<string, { labels: string[]; reason: string }>;
  // ---- AU-1 (issue #20; plan-autonomy §4.1) ----
  /**
   * Standing accept rules (`auto-accept.ts`). A local policy only: a pack policy cannot declare
   * them (refused by `checkSubset`; the combine floor drops them). Absent: no brief is accepted
   * without a person.
   */
  autoAccept?: AutoAcceptRule[];
  /**
   * The owner may accept a draft on the item's issue (`/accept` comment or `factory:accept` label,
   * by the owner's forge account). A local policy only. Absent or false: only the CLI and the page accept.
   */
  acceptFromTracker?: boolean;
  /**
   * GH-115 part 1: the doors on which the owner may decide (`DECISION_DOORS`); must include `cli`.
   * A local policy only. Absent: cli and console.
   */
  decisionDoors?: DecisionDoor[];
  // ---- end AU-1 ----
  // ---- AU-16 (plan-autonomy §3; local policies only: a pack policy cannot set them) ----
  /**
   * The autopilot preset (`autopilot.ts` `expandAutopilot`): expanded at config time into explicit
   * settings, each only where this policy does not set it. Absent or false: nothing expands.
   */
  autopilot?: boolean;
  /**
   * The highest effective risk the service may merge with no approval (`autoMerge` modes): above
   * it, a merge needs one approval (`/approve` on the pull request or the item's issue by the owner
   * or a Ship member, for the current head; or GitHub's own approval). Absent: no risk limit.
   */
  autoMergeMaxRisk?: RiskLevel;
  // ---- end AU-16 ----
  // ---- autonomy AU-3, AU-4 (local policies only: a pack policy cannot set them) ----
  /** AU-3: fix steps per budget (red checks, change requests), 0 to 5. Absent: one shared budget of 2. */
  fixSteps?: number;
  /**
   * AU-12 (review S-M5): conflict fix steps per run, 0 to 5. Conflict fixes run only when this,
   * `fixSteps` or `autopilot` is set (absent here: 1 step); with none, a conflict waits for a person.
   */
  conflictSteps?: number;
  /** AU-3: a change request after the review budget is used starts a follow-up item instead of failing. */
  followUpOnExhausted?: boolean;
  /** AU-4: the independent review agent after verify; `fixOn`, the severities that start a fix step. */
  reviewAgent?: { fixOn?: ReviewSeverity[] };
  // ---- end AU-3, AU-4 ----
  // ---- AU-17: `learn`, the learning switch (fixed-field lessons, the lessons proposal, rule
  // suggestions). A local policy only (a pack policy cannot set it). Absent or false: off. ----
  learn?: boolean;
  // ---- context auto-merge (owner's request 2026-12-19): how context updates land. A local policy
  // only (a pack policy cannot set it). `autoMerge: true`: the factory merges the curator's own
  // context pull requests (`core:context-review`'s proposals and its lessons proposal) with no
  // person, when every changed path is context and every guard holds. Absent or false: a person
  // merges them (today's behaviour). ----
  context?: { autoMerge?: boolean };
  /**
   * Remote MCP door P6 (spec 3.2, 5.3): what the public listener (`mcp.public`) serves beyond its
   * default (three read tools answering with fields only). `text`: the read tools are the `/session`
   * list, answering in full (masked). `write`: `request`, `answer`, `pause`, `resume`, `retry`, `kill`
   * and `close` too. A local policy only (a pack policy cannot set it), changed by pull request.
   * Absent or false: off.
   */
  remoteMcp?: { text?: boolean; write?: boolean };
  /**
   * Operate from the console (docs/console-v2/operate-from-console-prd.md §4, §4.7): `fromGitHub`,
   * the switch (a person's level on an app comes from their base permission on its repo), and
   * `remoteDecisions`, reserved: nothing acts on it. The owner's decisions at the console's remote
   * address are switched on by the `decisions` block of the console's own `remote.yaml`. The control
   * repo's own policy only (OFS `x-asf.policy.access`; the frozen legacy schema has no home for it).
   * Absent or false: today's behaviour.
   */
  access?: { fromGitHub?: boolean; remoteDecisions?: boolean };
}
