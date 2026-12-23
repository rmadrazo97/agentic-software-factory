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
   * Draft decision 94: self-hosted runner labels per repo, keyed by its https://github.com/<owner>/<name> URL, that the CI credential check accepts in that repo's workflows as well as GitHub-hosted ubuntu-*, macos-* and windows-* labels. Only for a runner that gives each job a fresh, throwaway VM: the owner declares this; the factory does not verify it. A local policy only.
   */
  ciRunners?: {
    [k: string]: CiRunner;
  };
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
  /**
   * GH-115: the doors on which the owner may decide (accept, adjust, cancel): distinct names from cli, console, mcp and chat. Must include cli, which can never be removed. Absent: cli and console. A refused value never applies: the service keeps the doors of the last applied config. A local policy only.
   */
  decisionDoors?: string[];
  /**
   * Autonomy AU-3: fix steps per run for red checks, and as many again for change requests (separate budgets). Absent (with followUpOnExhausted absent): one shared budget of 2, and a run past it fails with reason checks. A local policy only.
   */
  fixSteps?: number;
  /**
   * Autonomy AU-12 (review S-M5): conflict fix steps per run. A factory pull request that conflicts with its base gets this many unattended steps that merge the base into its branch, resolve the conflicts and push a merge commit; then it waits for a person (needs you: conflict). 0: no step, straight to a person. Conflict fixes run only when this is set, fixSteps is set or autopilot is on (absent here: 1 step). With none of the three: no conflict fix, and a conflicting pull request waits for a person as before. A local policy only.
   */
  conflictSteps?: number;
  /**
   * Autonomy AU-3: a change request after the review budget is used hands the request over to a follow-up item that starts from the pull request's head; the run is cancelled with reason review instead of failing. A local policy only.
   */
  followUpOnExhausted?: boolean;
  reviewAgent?: ReviewAgent;
  packs?: PackTrust;
  /**
   * AU-17: the learning switch. true records fixed-field lessons per app (owner change requests, declined factory pull requests, review-agent findings, comment follow-ups; never text), lets the context-review curator propose context/lessons.md as a pull request (a person merges it, or the factory with context.autoMerge), and shows standing-rule suggestions in the digest and needs-you. Absent or false: off. A local policy only.
   */
  learn?: boolean;
  context?: ContextPolicy;
  remoteMcp?: RemoteMcpPolicy;
  /**
   * AU-16: the autopilot preset. true expands, where this policy does not set them itself, into standing accept rules up to medium risk (every app that takes requests), acceptFromTracker, the review agent, agent-reviewed auto-merge (on the policy's auto-merge tier; with an approve-merge tier and no auto-merge tier, a tier of every path up to 100 changed lines, inside the approve-merge tier), autoMergeMaxRisk low (low risk is accepted and merged with no person; medium starts on its own and waits for one /approve before the merge; high waits for /accept before the work and /approve before the merge), conflict fix steps, and the dependency watch, security scan and log watch triggers where factory.yaml has them. factory explain shows the expansion. Absent or false: off. A local policy only.
   */
  autopilot?: boolean;
  /**
   * AU-16: the highest effective risk (triage's risk raised by the service's floor for sensitive areas) the service may merge with no approval. Above it, a merge needs one approval: /approve on the pull request or the item's issue by the owner or a Ship member, for the current head. Absent: no risk limit. A local policy only.
   */
  autoMergeMaxRisk?: "low" | "medium" | "high";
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
  /**
   * Onboarding level 1: no build and test baseline was shown, so nothing checks this app's changes by tests. Requests still run, but no auto-accept rule accepts a brief for it and auto-merge never merges it: a person accepts and merges each change. Delete the line once the app has tests that pass.
   */
  untested?: true;
}
/**
 * For these paths, maxTier: full-review puts every change under full review. ship and build are refused: nothing reads an area's own teams. apps omitted means every app.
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
   * The auto-merge switch (decision 68). report-only (the default): nothing merges without a person. low-risk: the service merges a change in this tier once every check and blocker passes again at merge. agent-reviewed (autonomy AU-5): as low-risk, and also only when the review agent (reviewAgent) approved the head, no check-weakening flag is raised and the item was accepted by the owner or a standing rule. A pack policy cannot turn it on.
   */
  mode?: "report-only" | "agent-reviewed" | "low-risk";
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
export interface CiRunner {
  /**
   * Literal runner labels (letters, digits, . _ and - only; no expression). Not self-hosted, linux, macos, windows, x64, x86, arm or arm64 (every self-hosted runner has those) and not a GitHub-hosted label (those pass anyway). A runs-on list passes when each label is GitHub-hosted or declared; self-hosted counts as declared beside a declared label.
   *
   * @minItems 1
   * @maxItems 10
   */
  labels:
    | [string]
    | [string, string]
    | [string, string, string]
    | [string, string, string, string]
    | [string, string, string, string, string]
    | [string, string, string, string, string, string]
    | [string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string];
  /**
   * Why jobs on these labels are safe to run on the repo's pull requests: say how each job gets a fresh, throwaway VM. One line, shown by factory explain.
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
  /**
   * AU-16: the brief kinds the rule accepts (triage's classification). Absent: any brief, classified or not.
   *
   * @minItems 1
   */
  kinds?: [
    "maintenance" | "bugfix" | "small-feature" | "feature",
    ...("maintenance" | "bugfix" | "small-feature" | "feature")[]
  ];
  /**
   * AU-16: the highest effective risk the rule accepts (triage's risk raised by the service's floor, never lowered). Absent: any risk.
   */
  maxRisk?: "low" | "medium" | "high";
}
/**
 * Autonomy AU-4: an independent, read-only review agent after verify (core:review), posted as a comment review. Present switches it on. A local policy only.
 */
export interface ReviewAgent {
  /**
   * Finding severities that start a fix step when the verdict is request-changes. Default: high and medium.
   *
   * @minItems 1
   */
  fixOn?: ["high" | "medium" | "low", ...("high" | "medium" | "low")[]];
}
export interface PackTrust {
  /**
   * Trusted pack sources: git URL patterns.
   */
  allow?: string[];
}
/**
 * How context updates (AGENTS.md, context/**) land. A local policy only.
 */
export interface ContextPolicy {
  /**
   * true: the factory merges the context-review curator's own pull requests (its proposals and its lessons proposal) with no person, but only when every changed path is context (AGENTS.md or context/**, never .factory/** or .github/**), the curator's size caps hold, checks are green, the pull request is mergeable and its head is the one the curator published. Absent or false: a person merges them. A local policy only.
   */
  autoMerge?: boolean;
}
/**
 * Remote MCP door (the public listener a normal Claude chat reaches, mcp.public in the host file): what it serves beyond its default of three read tools that answer with fields only. Changed by pull request only. A local policy only.
 */
export interface RemoteMcpPolicy {
  /**
   * true: the read tools are the /session list (whoami, needs_you, status, config), answering in full as /session does, masked. Absent or false: whoami, needs_you and status, fields only (keys, states, codes, dates, console links; no run-written text).
   */
  text?: boolean;
  /**
   * true: the remote door also serves request, answer, pause, resume, retry, kill and close (answer only while mcp is a decision door; a request from it is never accepted by a standing rule or the autopilot: a person accepts it). With text false their answers are fields. ask needs both text and write. settings_propose, onboard, raise, the sandbox tools and get_step_input are never served there. Absent or false: nothing changes from the remote door.
   */
  write?: boolean;
}
