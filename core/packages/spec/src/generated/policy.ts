/* Generated from schemas/asf.dev/v1alpha1/policy.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * A name: a DNS label (a-z, 0-9, -), at most 63 characters.
 */
export type DnsLabel = string;
/**
 * A host team ('@org/team'), '*' (linked organisation members) or 'writers' (the control repository's writers, decision 60).
 */
export type HostTeam = string;
export type HostTeams = HostTeam[];
/**
 * A name registered in the service (a tool or a credential).
 */
export type RegisteredName = string;
export type AppNames = DnsLabel[];
/**
 * A path or glob relative to the app root: not absolute, no '..' segment.
 */
export type PathGlob = string;
export type PathGlobs = PathGlob[];
/**
 * A status check name, such as 'factory/verify'.
 */
export type StatusCheck = string;
export type StatusChecks = StatusCheck[];
export type Tier = string;
export type Hostname = string;

/**
 * kind: Policy (guardrails), .factory/policies/<name>.yaml or a pack's policies/<name>.yaml. Every field is optional. Spec: docs/factory-as-code/README.md#policy.
 */
export interface Policy {
  apiVersion: "asf.dev/v1alpha1";
  kind: "Policy";
  metadata: Metadata;
  spec: PolicySpec;
}
export interface Metadata {
  name: DnsLabel;
}
export interface PolicySpec {
  levels?: Levels;
  /**
   * Per-app run-time gate. Default with no entry: every trigger; no readers; no credentials.
   */
  apps?: {
    [k: string]: AppGate;
  };
  areas?: Area[];
  mergeTiers?: MergeTiers;
  ceilings?: Ceilings;
  dataBoundaries?: DataBoundaries;
  onboarding?: Onboarding;
  /**
   * Standing accept rules (AU-1, issue 20): a draft brief that matches one is accepted by the service on the owner's behalf and recorded with the rule's index and commit. A local policy only. Never for onboarding, program, private items, briefs with open questions, apps below level 2, cross-app items, expired rules or a non-owner author.
   *
   * @maxItems 50
   */
  autoAccept?: AutoAcceptRule[];
  /**
   * AU-1: the owner may accept a draft brief on the item's issue, with a /accept comment or the factory:accept label, by the owner's own forge account. A local policy only.
   */
  acceptFromTracker?: boolean;
  packs?: PackTrust;
}
/**
 * Permission levels (F-005).
 */
export interface Levels {
  ship?: HostTeams;
  build?: HostTeams;
  propose?: HostTeams;
}
export interface AppGate {
  /**
   * Lane triggers that may start work on this app. 'session' is always allowed and is not listed.
   */
  triggers?: ("backlog" | "schedule" | "request" | "alert" | "ci-failure" | "dependency-update" | "security-update")[];
  /**
   * Apps whose runs may read this app's repo; '*' means all.
   */
  readers?: ("*" | DnsLabel)[];
  /**
   * Names of credentials registered in the service. Names only, never values.
   */
  credentials?: RegisteredName[];
  /**
   * Required reviews on this app's repo (decision 75). required (the default): the default branch needs one approval and a code owner's review. optional: the client relaxed them on this repo; the CI credential check still wants a pull request, required status checks, no force-push, no deletion and CODEOWNERS, and low-risk auto-merge may merge here. A pack policy cannot set optional.
   */
  reviews?: "required" | "optional";
}
/**
 * For these paths, ship/build replace the level's teams. apps omitted means every app.
 */
export interface Area {
  apps?: AppNames;
  /**
   * @minItems 1
   */
  paths: [PathGlob, ...PathGlob[]];
  ship?: HostTeams;
  build?: HostTeams;
  maxTier?: "approve-merge" | "full-review";
}
export interface MergeTiers {
  autoMerge?: AutoMergeTier;
  approveMerge?: ApproveMergeTier;
}
/**
 * What may merge with no human (F-006).
 */
export interface AutoMergeTier {
  apps?: AppNames;
  paths?: PathGlobs;
  maxLines?: number;
  require?: StatusChecks;
  /**
   * The auto-merge switch (decision 68). report-only (the default): nothing merges without a person. low-risk: the service merges a change in this tier once every check and blocker passes again at merge. A pack policy cannot turn it on.
   */
  mode?: "report-only" | "low-risk";
}
/**
 * What may merge with one click.
 */
export interface ApproveMergeTier {
  maxLines?: number;
  require?: StatusChecks;
}
/**
 * Upper bounds on Runner, Lane and Agent settings. Checked, never clamped.
 */
export interface Ceilings {
  tools?: RegisteredName[];
  models?: Tier[];
  egress?: "none" | "package-mirrors" | "open";
  allowHosts?: Hostname[];
  maxTurns?: number;
  maxBudgetUsd?: number;
  timeoutMinutes?: number;
  maxOpenPRs?: number;
  /**
   * Requests one agent may raise per day. 0 stops raising.
   */
  maxRaisedPerDay?: number;
  /**
   * Undecided agent-raised requests across the factory.
   */
  maxOpenRaised?: number;
  /**
   * The weakest sandbox isolation a Runner may request.
   */
  isolation?: "vm" | "gvisor" | "container";
}
/**
 * What may reach a model.
 */
export interface DataBoundaries {
  deny?: PathGlobs;
  history?: "none" | "aggregates" | "full";
}
/**
 * How onboarding treats a repo before it is an app (issue 24). A local policy only.
 */
export interface Onboarding {
  /**
   * Secret-scan fixtures per repo, keyed by its https://github.com/<owner>/<name> URL. A finding in a declared path is counted as a fixture, not a blocking finding; private keys, live payment keys, .env*, a secrets folder at any depth, *.pem and *.key (any case) always block.
   */
  secretScan?: {
    [k: string]: SecretFixtures;
  };
}
export interface SecretFixtures {
  /**
   * Globs relative to the repo root (as dataBoundaries.deny): letters, digits, . _ - @ + / and * only. Each must be narrow: a whole test folder (test, tests, fixture(s), golden, mock(s), fake(s), testdata, __tests__), a whole test word before a literal extension in the file name (also spec: *.test.ts, *_spec.rb), a literal file, or a fully literal chain of two or more folders and a literal extension; not a wildcard around one or two characters; no segment that could name .env*, secrets, *.pem or *.key in any case. See docs/onboarding/README.md section 3.
   *
   * @minItems 1
   * @maxItems 50
   */
  fixtures: [string, ...string[]];
  /**
   * Why these paths hold token-shaped text that is not a secret. One line, shown in the onboarding report.
   */
  reason: string;
}
export interface AutoAcceptRule {
  app: DnsLabel;
  /**
   * Triage routes the rule accepts. program and onboard are never accepted by a rule.
   *
   * @minItems 1
   */
  routes: ["direct" | "brief" | "spec", ...("direct" | "brief" | "spec")[]];
  /**
   * Who asked: owner (the owner's own request or issue), owner-agent (the owner's request from an agent session, self-reported), raised (an agent-raised item with checked evidence), follow-up (the owner's comment on an item's issue or pull request), level:ship and level:build (a team member's tracker issue whose author the people registry places at that level, checked on the poll and again before the accept). level:propose is never auto-accepted.
   *
   * @minItems 1
   */
  requesters: [
    "owner" | "owner-agent" | "raised" | "follow-up" | "level:ship" | "level:build",
    ...("owner" | "owner-agent" | "raised" | "follow-up" | "level:ship" | "level:build")[]
  ];
  /**
   * YYYY-MM-DD (UTC): from 00:00 that day the rule no longer applies.
   */
  expires: string;
}
export interface PackTrust {
  /**
   * Trusted pack sources: git URL patterns.
   */
  allow?: string[];
}
