// The effective `.factory/` configuration (plan §9): what `spec` (WP-2) produces from the three
// files at the control repo's protected head, and what the service enforces. Only the
// `enforced` leaves of the subset table appear here; a refused leaf never loads.
import { z } from 'zod';
import { type AppDisplay, AppDisplaySchema } from './app-display.js';
// AU-8 (issue 14): an app's attached skills.
import type { EffectiveAppSkill } from './app-skills.js';
// AU-1: standing accept rules in the effective policy.
import type { AutoAcceptRule } from './auto-accept.js';
import type { CiRunnerDeclaration } from './ci-runners.js';
import { type DecisionDoor, DecisionDoorsViewSchema } from './decision-doors.js';
import type { DeployLaunchFields, DeployMode } from './deploy.js';
import type { DeployModelKey, ModelAccount, OpenRouterRouteConfig } from './deploy-model.js';
import type { Repo } from './ids.js';
import { AppNameSchema, RepoSchema, ShaSchema } from './ids.js';
import type { FactoryLock, LockedPack, PackTreeEntry } from './pack.js';
import type { EgressLevel, HistoryLevel, IsolationLevel, PolicySpec } from './policy.js';
import type { ReviewSeverity } from './review-agent.js';
// AU-16
import type { RiskLevel } from './risk.js';
import type { FixtureHit, ScanFindingLike, SecretScanFixtures } from './secret-fixtures.js';
import type { AppReviews, AutoMergeMode, ModelPlan, ModelProvider, Tier } from './states.js';
import {
  BUDGET_NOTICE_KINDS,
  CONTAINMENT,
  DELIVERED_ISOLATION,
  EGRESS_ORDER,
  INJECTION_MODE,
  ISOLATION_ORDER,
  METER_MODES,
  MODEL_ROUTES,
  TIERS,
} from './states.js';
import type { BriefOnboardApp, OnboardGapCode, OnboardLevelV08, OnboardReport } from './steps.js';
// AU-7: `apps.<n>.toolchains` (internal only: no served schema carries it, inv-X-1).
import type { AppToolchains } from './toolchains.js';

export interface EffectiveRunner {
  harness: { type: 'claude-code'; version: string };
  /** A model tier, `tier/<name>`; resolved through `models.tiers`. */
  model: string;
  maxTurns: number;
  timeoutMinutes: number;
  /**
   * v0.7 (plan-v0.7 §5, 3.2): `limits.maxBudgetUsd`, the run's dollar cap (usage mode), at most
   * `policy.ceilings.maxBudgetUsd` (V7-2). Absent (a config built before v0.7, or a `seat` model
   * map): no dollar cap, so a key-route run does not start (fail closed, V7-5).
   */
  limits?: { maxBudgetUsd: number };
}

export interface EffectiveLane {
  /**
   * The request lane's name in factory.yaml (any DNS label in the full spec; v0.1's spec layer may
   * still narrow it). Runs record the lane kind (`Run.lane`: `development` = the request lane).
   */
  name: string;
  triggers: ['request'];
  agent: 'core:implementer';
  intake: 'core:triage';
  maxOpenPRs: number;
  /**
   * v0.5 §5: the effective agent's `tools` (the pack Agent's `spec.tools`, `PackAgent.tools`, as
   * combined by the spec layer, V5-2). Only `RAISE_TOOL` may appear. A `build` or `fix` launch
   * carries the `raise` tool only when this and `policy.ceilings.tools` both hold it. Absent:
   * none (fail closed).
   */
  agentTools?: string[];
  /**
   * v0.6 §5 (3.6): the effective Runner's sandbox block (`Runner.sandbox`), after the spec layer
   * checked `rank(isolation) ≤ rank(ceilings.isolation)` and narrowed `egress` and `allowHosts` to
   * the ceilings (V6-2). Absent (a config built before v0.6): read as `{vm, none, []}`: the
   * strongest isolation and no egress (fail closed).
   */
  sandbox?: EffectiveSandbox;
}

/**
 * v0.6 §5: what a lane's runs ask of the sandbox. `allowHosts` are lowercase DNS names (no `*`,
 * port, path or IP literal: `buildEgressPlan` refuses them, inv-53).
 */
export interface EffectiveSandbox {
  isolation: IsolationLevel;
  egress: EgressLevel;
  allowHosts: string[];
}

/** v0.6: a lane's sandbox block when the configuration has none (fail closed). */
export const DEFAULT_EFFECTIVE_SANDBOX: Readonly<EffectiveSandbox> = Object.freeze({
  isolation: 'vm',
  egress: 'none',
  allowHosts: [],
});

/**
 * v0.6 §5 (3.2, 3.3, 3.7): the deployment's sandbox and proxy facts, from `service.yaml` (V6-11).
 * Paths and pins only, never a secret: an E2B key, if Embed needs one (spike RT-1a), is read from
 * `apiKeyPath` (0600) by wiring and given to the adapter's constructor only. No injection field:
 * injection is the constant `INJECTION_MODE` (inv-54).
 */
export interface DeploySandboxConfig {
  adapter: 'e2b';
  /** The E2B Embed control-plane URL on the KVM host. */
  e2bUrl: string;
  /**
   * The one URL every microVM's daemon (envd) is reached at: E2B Embed's client proxy, which picks
   * the microVM by request header. Absent: `https://49983-<id>.<domain>`, which needs wildcard DNS
   * and a certificate for the domain E2B returns; Embed on one host returns none.
   */
  envdUrl?: string;
  /** The template the microVM boots from, and its pinned build (`template-mismatch` otherwise). */
  templateId: string;
  templateDigest: string;
  /** Live microVMs at once (spike RT-2; `service/run` enforces it, not the adapter). */
  maxConcurrent: number;
  /** Package-mirror hosts (`package-mirrors` and `open` lanes): read-only through the proxy. */
  mirrors: string[];
  /** A 0600 file holding the E2B API key; absent when Embed needs none. */
  apiKeyPath?: string;
}

export interface DeployProxyConfig {
  /** The pinned Envoy binary and its sha256 (`sha256:<hex>`). */
  envoyBin: string;
  envoyDigest: string;
  /** The address both listeners bind, and the one sandboxes and the seat box reach. */
  listenHost: string;
  /**
   * The seat listener's fixed port, so the seat box's firewall rule is static (3.1). The sandbox
   * listener takes any other port; a sandbox proxy on this port is refused (`seat-listener`).
   */
  seatPort: number;
  /**
   * The OS user Envoy runs as (request V6-5): the host firewall (`renderNft`) is keyed on its uid,
   * so it is never 0 and never the service's own. The service needs root or CAP_SETUID/SETGID.
   */
  envoyUser: { uid: number; gid: number };
  /** Where per-run folders are made (absolute; 0711, each run's 0700 and owned by `envoyUser`). */
  runRoot: string;
}

/**
 * v0.6 §3.4 (request V6-6 §3, §4): the seat box's runner login, a second service key forced to
 * `sudo /usr/local/lib/asf/asf-seat-runner` (never the v0.1 runner's `asf-ctl` key). The ssh
 * config file is the PoC VM's (`vm.sshConfigPath`). Absent: no seat-box host, so no step starts.
 */
export interface DeploySeatBoxConfig {
  sshTarget: string;
  sshKeyPath: string;
  /**
   * The seat box's IPv4 address as a microVM would reach it (review m9). When set, every `create`
   * probes it from inside, on the host probe ports, and refuses the VM if it answers.
   */
  address?: string;
}

/** v0.8 adds the launch fields (`deploy.ts`: credentials, dump, pages, tracker, listen, channel, organisation). */
export interface DeployConfig extends DeployLaunchFields {
  /** Decision 80: `local` runs on the owner's Mac (`DEPLOY_MODES`, `deploy.ts`). Absent: `cloud`. */
  mode?: DeployMode;
  /**
   * Decision 80: whether this install does client work. Local mode starts only when it is the
   * literal `false` (absent is unknown, so refused: fail closed). Cloud mode does not read it.
   */
  clientWork?: boolean;
  /** Null: no sandbox adapter configured, so no run starts (`isolation-unavailable`). */
  sandbox: DeploySandboxConfig | null;
  /** Null: no proxy configured, so no run starts (`proxy-required`). */
  proxy: DeployProxyConfig | null;
  /** The seat box (candidate A); absent: no `seat-box` harness host is wired. */
  seatBox?: DeploySeatBoxConfig;
  /**
   * v0.7 (plan-v0.7 3.1, ours until v0.8's registry): where the key route's key lives on the KVM
   * host. Absent: no key route is wired, so no key-route run starts.
   */
  modelKey?: DeployModelKey;
  /** v0.7 (3.4): the provider limit and tier a person read in the console. Absent on a key route: no start. */
  modelAccount?: ModelAccount;
  /**
   * v0.7 (3.5, inv-66): `harness.version` → the binary's `sha256:<hex>` in the template. A version
   * with no digest refuses the step. Absent: no digest, so no step on the `sandbox` host starts.
   */
  harness?: { digests: Record<string, string> };
  /**
   * v0.7 (3.2): usage mode per provider, set only after spike T-1 passed for it. Absent or false:
   * count mode. Never a run's or a pack's choice.
   */
  meter?: { usage: Partial<Record<ModelProvider, boolean>> };
  /**
   * v0.7 (3.1; request ahead-v07-openrouter §4): route `openrouter`'s config, checked by the route
   * itself (`openRouterRoute`). Absent, or off: the route is not wired; a model map that selects
   * it refuses every start, and start-up says so (`startup.key_route`, a "Needs you" line).
   * `model` is filled by wiring from the model map's tier slug.
   */
  openrouter?: OpenRouterRouteConfig;
  /**
   * v0.7 review fix W1: route `openrouter`'s own key file (one key per file, as `modelKey`). Its
   * `secretRef` must be the one `openrouter.secretRef` names and differ from `modelKey`'s; else the
   * route is not wired (start-up says why). Absent: route `openrouter` is not wired.
   */
  openrouterKey?: DeployModelKey;
}

// ---- v0.7 (plan-v0.7 §5): the key route, prices and the month ----

export type { DeployModelKey, ModelAccount, OpenRouterRouteConfig, SpikeResult } from './deploy-model.js';
export { DeployModelKeySchema, ModelAccountSchema, SecretRefSchema } from './deploy-model.js';

/**
 * The model map as the service enforces it (plan-v0.7 §5). `prices` and `monthlyBudgetUsd` are
 * required with `plan: api` (V7-2) and ignored with `seat` (until V7-11). Which route a map selects:
 * `routeOf(provider, plan)`.
 */
export interface EffectiveModels {
  provider: ModelProvider;
  plan: ModelPlan;
  tiers: Record<string, string>;
  prices?: Prices;
  monthlyBudgetUsd?: number;
}

/**
 * One price row (plan-v0.7 §5; cost invariants 1 and 3): the provider's list or contract price in
 * USD per million tokens for each of the four counts, and `maxCallUsd` (call 7), the dearest single
 * call a person expects of the model (full context in, largest output out), which prices a call
 * that lost its count. Nothing else: no fee, markup, multiplier, discount or invoice line exists
 * here (decision 42), and the schema is strict, so such a key fails `validate` (inv-61).
 */
export interface PriceRow {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  maxCallUsd: number;
}

/** The only keys a price row has (the no-markup rule: anything else is refused). */
export const PRICE_ROW_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite', 'maxCallUsd'] as const;

/** Six decimals at most, so dollars are exact integers of micro-dollars (`numeric(12,6)`). */
function sixDecimals(n: number): boolean {
  return Math.abs(Math.round(n * 1_000_000) - n * 1_000_000) < 1e-6;
}

/** A positive dollar figure of at most six decimals. */
export const UsdSchema = z
  .number()
  .finite()
  .positive()
  .max(1_000_000)
  .refine(sixDecimals, { message: 'at most six decimal places' });

export const PriceRowSchema = z.strictObject({
  input: UsdSchema,
  output: UsdSchema,
  cacheRead: UsdSchema,
  cacheWrite: UsdSchema,
  maxCallUsd: UsdSchema,
});

/**
 * A concrete model ID or slug that may key a price row: lower case, no alias (`-latest`, `~`), no
 * preset (`@`), router or variant (`:`), no wildcard. Anthropic IDs (`claude-opus-5-5`) and
 * OpenRouter slugs (`anthropic/claude-sonnet-5.5`) both fit.
 */
export const PriceModelIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?$/)
  .max(128)
  .refine((id) => !id.endsWith('-latest'), { message: 'a concrete model ID, not an alias' });

/**
 * Whether a price row's key is a concrete model of `provider` (V7-2 applies it to the model map):
 * an Anthropic model ID (`claude-…`), or an OpenRouter `author/model` slug. So no row can be keyed
 * by a pseudo-model such as `fee` (decision 42).
 */
export function priceModelFits(provider: ModelProvider, id: string): boolean {
  if (!PriceModelIdSchema.safeParse(id).success) return false;
  return provider === 'anthropic' ? /^claude-[a-z0-9]+(-[a-z0-9]+)*$/.test(id) : /^[a-z0-9-]+\/[a-z0-9._-]+$/.test(id);
}

/** `models.prices` for one provider: the shape of `PricesSchema` and every key `priceModelFits`. */
export function pricesSchemaFor(provider: ModelProvider) {
  return PricesSchema.refine((t) => Object.keys(t).every((id) => priceModelFits(provider, id)), {
    message: `every price row names a concrete ${provider} model`,
  });
}

/** `models.prices`: concrete model ID → row, at least one row. */
export type Prices = Record<string, PriceRow>;
export const PricesSchema = z
  .record(PriceModelIdSchema, PriceRowSchema)
  .refine((t) => Object.keys(t).length > 0, { message: 'at least one price row' })
  .refine((t) => Object.keys(t).length <= 50, { message: 'at most 50 price rows' });

/**
 * v0.5 §5: `mergeTiers.autoMerge`, read for the would-auto-merge report. `apps: null` means the
 * field was omitted, which the spec reads as every app. Decision 68: `mode`, the switch; absent
 * (an older config) or anything but `low-risk` is `report-only`, and nothing merges by it.
 */
export interface EffectiveAutoMerge {
  apps: string[] | null;
  paths: string[];
  maxLines: number;
  require: string[];
  mode?: AutoMergeMode;
}

/**
 * v0.8 (plan-v0.8 3.5): `levels.{ship,build,propose}`, each a list of host teams: `'*'` (the
 * linked organisation's members) or `@org/team`; lists intersect across policies. A person in none
 * is a non-member; a missing or unreadable team holds nobody.
 */
/** `dataBoundaries.history` as the service applies it (request ahead-v08-onboard 3). */
export const HISTORY_MODES = ['none', 'aggregates'] as const satisfies readonly Exclude<HistoryLevel, 'full'>[];
export type HistoryMode = (typeof HISTORY_MODES)[number];

export interface EffectiveLevels {
  ship: string[];
  build: string[];
  propose: string[];
}

export interface EffectivePolicy {
  name: string;
  /**
   * App → allowed triggers. An app absent here allows nothing. v0.8: `credentials`, the registry
   * names (`DeployConfig.credentials[].name`) a run of the app gets (inv-79); absent: none.
   * Decision 75: `reviews`, set only when the Policy marks the app's repo `optional`; absent (or
   * anything else) reads as `required`.
   */
  apps: Record<
    string,
    {
      triggers: string[];
      credentials?: string[];
      reviews?: AppReviews;
      /**
       * v1.x MAP: `Policy.apps.<n>.readers` after the combine (`"*"` or app names): whose runs may
       * read this app's repo. Absent: none (and a pack policy alone can never set it: MAP-2).
       */
      readers?: string[];
      /** Onboarding level 1 (no test baseline): auto-accept and auto-merge refuse the app. */
      untested?: true;
    }
  >;
  /**
   * v0.8 (3.5): who holds which level. Absent or null: no level from teams, so only the configured
   * owner acts (v0.7's single-owner rule) and every other person is a non-member.
   */
  levels?: EffectiveLevels | null;
  /**
   * v0.8 (3.5): `dataBoundaries.history`: `none` or `aggregates` (`full` stays refused; the
   * Policy's default is `aggregates`, filled by V8-2). Absent (an older spec): `none`, fail closed.
   * `dataBoundaries.deny` stays the flat `deny` below (request ahead-v08-onboard 3's nested
   * `dataBoundaries` is not taken: one field, one name).
   */
  history?: HistoryMode;
  areas: { apps: string[] | null; paths: string[]; maxTier: Tier }[];
  /** Null: no approve-merge tier, so everything is full review. */
  approveMerge: { maxLines: number; require: string[] } | null;
  /**
   * v0.5 §5: `mergeTiers.autoMerge` (subset class `report-only`). Null or absent: no auto-merge
   * tier, so every report holds `no-auto-merge-tier`. The service-written onboarding Policy never
   * holds `autoMerge.apps` (3.4 step 4).
   */
  autoMerge?: EffectiveAutoMerge | null;
  /**
   * v0.5 §5 adds three, each optional so a configuration built before v0.5 still types; the
   * spec layer (V5-2) sets all three from v0.5 on:
   * - `maxRaisedPerDay`, `maxOpenRaised`: absent reads as `RAISE_DEFAULTS` (Solo's 2 and 3); a
   *   value that is not a non-negative integer reads as 0 (raising paused). 0 per day pauses.
   * - `tools`: `ceilings.tools`; absent or null allows no tool at all, so no `raise` (§13 call 8).
   */
  ceilings: {
    maxTurns: number;
    timeoutMinutes: number;
    maxOpenPRs: number;
    models: string[];
    maxRaisedPerDay?: number;
    maxOpenRaised?: number;
    tools?: string[] | null;
    /**
     * v0.6 §5 (3.6): combined by min (the strongest wins); a pack policy cannot weaken it, only a
     * local policy can. Absent: `vm`.
     */
    isolation?: IsolationLevel;
    /** v0.6: the narrowest egress a lane may have. Absent: `none`. */
    egress?: EgressLevel;
    /** v0.6: hosts a lane's `allowHosts` must be within (intersected). Absent: none allowed. */
    allowHosts?: string[];
    /**
     * v0.7 (plan-v0.7 §5): the most `runner.limits.maxBudgetUsd` may be, combined by min (a pack
     * policy cannot raise it). Absent: no key-route run starts (V7-2, V7-5).
     */
    maxBudgetUsd?: number;
  };
  /** `dataBoundaries.deny`: kept out of every checkout, refused in every change, kept on export. */
  deny: string[];
  /**
   * v0.3 §3.5: `packs.allow`, the git URL prefixes a pack may come from, after the combine (local
   * lines replace the built-in default `[OFFICIAL_PACK_PREFIX]`; pack policies intersect).
   * Absent: the built-in default.
   */
  packsAllow?: string[];
  /**
   * Issue 24: `onboarding.secretScan` after the combine (local policies only), keyed by the repo's
   * `https://github.com/<owner>/<name>` URL: the declared fixture globs and their reason
   * (`secret-fixtures.ts`). Absent: none declared, so every secret finding blocks onboarding.
   */
  onboarding?: { secretScan: Record<string, SecretScanFixtures> };
  /**
   * Draft decision 94: `ciRunners` after the combine (local policies only), keyed by the repo's
   * `https://github.com/<owner>/<name>` URL: the self-hosted runner labels rule 4 of the CI
   * credential check accepts for that repo (`ci-runners.ts`). Absent: none, so only GitHub-hosted
   * labels pass.
   */
  ciRunners?: Record<string, CiRunnerDeclaration>;
  // ---- AU-1 (issue #20) ----
  /**
   * `autoAccept` after the combine (local policies only), in file order: the index a
   * `brief.accepted` row names. Absent: no rule, so every brief waits for a person.
   */
  autoAccept?: AutoAcceptRule[];
  /** `acceptFromTracker` (local policies only). Absent: the owner accepts on the CLI or the page only. */
  acceptFromTracker?: boolean;
  // ---- end AU-1 ----
  /**
   * GH-115 part 1: `decisionDoors` (local policies only), the doors on which the owner may decide
   * (accept, adjust, cancel), in the order of `DECISION_DOORS`. Always set and always includes
   * `cli`: `DEFAULT_DECISION_DOORS` (cli, console) when no local policy sets it. Read and shown
   * only in this step; later changes check it with `decisionDoorOn`.
   */
  decisionDoors: DecisionDoor[];
  /** GH-115 part 1: set (true) only when a local policy sets `decisionDoors` (else the default applies). */
  decisionDoorsSet?: true;
  // ---- AU-16 ----
  /**
   * Set only when the local policy says `autopilot: true`: which settings the preset expanded (spec
   * paths) and what it found missing (fixed words). The expanded settings themselves are in their
   * own fields above, as if written. Absent: the preset is off.
   */
  autopilot?: { expanded: string[]; missing: string[] };
  /** `autoMergeMaxRisk` (local policies only). Absent: no risk limit on a merge (today's behaviour). */
  autoMergeMaxRisk?: RiskLevel;
  // ---- end AU-16 ----
  // ---- autonomy AU-3, AU-4 ----
  /**
   * AU-3: `Policy.fixSteps` after the combine (local policies only), 0 to 5: each run gets that many
   * fix steps for red checks and as many again for change requests. Absent (and
   * `followUpOnExhausted` absent): v0.1's one shared budget of `MAX_FIX_STEPS`, ending `checks`.
   */
  fixSteps?: number;
  /**
   * AU-12 (review S-M5): `Policy.conflictSteps` after the combine (the lowest; local policies only),
   * 0 to 5. Set, or with `fixSteps` or `autopilot` set: a conflicting pull request gets conflict fix
   * steps (this many, else 1). None of the three: no conflict fix (a conflict waits for a person).
   */
  conflictSteps?: number;
  /** AU-3: set (true) only when a local policy sets it: a change request past the budget hands over. */
  followUpOnExhausted?: true;
  /** AU-4: set only when a local policy turns the review agent on; `fixOn` filled (default high, medium). */
  reviewAgent?: { fixOn: ReviewSeverity[] };
  // ---- end AU-3, AU-4 ----
  /**
   * AU-17: `learn: true` in a local policy (no local policy sets false). Absent: off, so no lesson
   * is recorded, no lessons proposal made and no rule suggested (X-1).
   */
  learn?: true;
  /**
   * `context.autoMerge: true` in a local policy (no local policy sets false). Absent: a person
   * merges every curator context pull request (today's behaviour; X-1).
   */
  context?: { autoMerge: true };
  /**
   * Remote MCP door P6: `remoteMcp` of the local policy, set only when a local policy turns `text` or
   * `write` on (off wins between local policies). Absent: the public listener's default, three read
   * tools with fields only (X-1).
   */
  remoteMcp?: { text: boolean; write: boolean };
  /**
   * Operate from the console (PRD §4.7): the `access` keys the policy sets to true, and only those.
   * Absent (no key true): the switch is off and everything behaves as today (X-1).
   */
  access?: { fromGitHub?: true; remoteDecisions?: true };
}

export interface EffectiveConfig {
  /** The control-repo commit the three files were read at. */
  commit: string;
  runner: EffectiveRunner;
  /**
   * v0.8 (plan-v0.8 §4, 3.6; request V8-2 §1): `runners.next`, the candidate runner
   * `replay --runner next` measures beside `runner`; held to the same subset rows, ceilings and
   * model map; never runs live work. Absent: the factory declares no candidate (replay refuses
   * `--runner next`).
   */
  nextRunner?: EffectiveRunner;
  lane: EffectiveLane;
  /**
   * The `session` lane's `maxOpenPRs`. v0.2: enforced at the review step (§3.2): the first
   * `min(maxOpenPRs, ceilings.maxOpenPRs)` ready session pull requests hold a review slot. Null (no
   * `attended` lane declared) means 0: no slot, no review brief (fail closed).
   */
  attended: { maxOpenPRs: number } | null;
  /**
   * App name → repo. `repo: .` resolves to the control repo. v0.3 §3.4: an app may live in another
   * HTTPS repo of the owner's. `triggers` (v0.3) is `policy.apps.<name>.triggers` copied per app
   * (onboarding levels 1 and 2: `['request']`); absent means read `policy.apps`, and an
   * app absent there allows nothing.
   */
  apps: Record<
    string,
    {
      repo: Repo;
      triggers?: string[];
      /** v1.x MAP: `apps.<n>.path`, no trailing `/`. Absent or null: the repo root (v0.8). */
      path?: string | null;
      /** v1.x MAP: `apps.<n>.environment`, relative to the app root. Absent or null: none. */
      environment?: string | null;
      /** AU-12: `apps.<n>.maxParallelRuns`, runs of the app at once (running or waiting). Absent: no app limit. */
      maxParallelRuns?: number;
      /** AU-7: `apps.<n>.toolchains` (factory.yaml) for `factory vm toolchain sync`. Absent: the VM default. */
      toolchains?: AppToolchains;
      // AU-8 (issue 14): `apps.<n>.skills`, resolved (local bodies read at the commit). Absent: none (X-1).
      // Issue 14 (tiers): the factory-wide `spec.skills` first, then the app's own (`tieredSkillRefs`).
      skills?: EffectiveAppSkill[];
      /** AU-2: `apps.<n>.tracker`, the app's own tracker (`issues`). Absent: the control tracker only. */
      tracker?: 'issues';
      /** `apps.<n>.display`: how people see the app (its colour, its name). Text for people. Absent: none set. */
      display?: AppDisplay;
      /**
       * `apps.<n>.related`, as written: other listed apps that share context for planning. Two-way
       * in meaning (`relatedApps` reads both sides). Absent: none listed on this side.
       */
      related?: string[];
    }
  >;
  /**
   * Issue 14: `spec.skills`, the factory-wide skill tier's refs as written (every app's
   * `apps.<n>.skills` starts with them, resolved). Absent when the factory lists none (X-1).
   */
  skills?: string[];
  policy: EffectivePolicy;
  models: EffectiveModels;
  /**
   * v0.3 §3.5: `packs.core` as the resolve layer checked it: `factory.yaml`'s git URL and ref
   * agree with `factory.lock`, and the URL passes `packs.allow`. Absent or null: no valid lock
   * at this commit, so every run fails start check `lock` (no built-in fallback).
   */
  pack?: LockedPack | null;
  /**
   * v0.8 agentic defence (VS-6): the pinned add-on packs that resolved with the lock (`security`:
   * the log- and script-triage agents of `alert` runs). Absent: no add-on pack is on.
   */
  addOnPacks?: {
    security?: LockedPack<'security'>;
    /** v1.x NPR (wave 3 wiring): the `new-product` pack; its skill joins `spec` steps while pinned. */
    'new-product'?: LockedPack<'new-product'>;
    /** AU-19: the `visual` pack; its skills join `triage` and `spec` steps of the apps it is attached to. */
    visual?: LockedPack<'visual'>;
  };
  /**
   * v1.x TRG (wave 1 wiring; correctness review 6): `factory.yaml`'s scan lanes, by name: a lane with
   * the one trigger `schedule` or `alert` and its agent. Set only when the factory declares one, so a
   * v0.8 configuration is the same value (X1). A `schedule` lane fires only while
   * `DeployConfig.schedules[<name>]` holds its cron (the clock, `service/src/triggers/clock.ts`).
   */
  scanLanes?: Record<string, { trigger: 'schedule' | 'alert'; agent: string }>;
  /**
   * v1.x CHT (decision 65): `factory.yaml` `spec.chat`, set only when the factory writes the block.
   * `history` (default false): the team chat door reads the channels its bot is in (mentions, and
   * the install asks for the history scopes). Absent or false: `/factory` in DMs only, minimal
   * scopes. Read only while `DeployConfig.chat` is set; a pack cannot set it (`factory.yaml` is
   * local, under the always-human `.factory/**`). Use `chatHistoryOn` to read it.
   */
  chat?: EffectiveChat;
}

/** v1.x CHT (decision 65): the team chat settings the factory's code sets. */
export interface EffectiveChat {
  history: boolean;
}

/** Decision 65: channel history is on only when the factory's code says `chat.history: true`. */
export function chatHistoryOn(config: Pick<EffectiveConfig, 'chat'> | null | undefined): boolean {
  return config?.chat?.history === true;
}

// ---- v0.3 §3.5: policy combine (spec "Reuse and merging") ----

// `PolicySpec` and its levels live in `policy.ts` (so `pack.ts` can name them without a cycle).
export type { EgressLevel, HistoryLevel, IsolationLevel, PolicySpec } from './policy.js';

/** `SpecApi.renderOnboarding` input (v0.3 §3.4 step 4): validated fields only, never agent prose. */
export interface OnboardingRender {
  /** The control repo's `.factory/factory.yaml` and `.factory/policies/local.yaml` at the protected head. */
  factoryYaml: Buffer;
  localPolicy: Buffer;
  /**
   * The control repo's `.factory/factory.lock` at the protected head, when it has one. The rendered
   * config is validated with it, so an add-on pack skill another app already lists (for example
   * `visual:explain`) still finds its pin; without it every onboarding of such an install is refused.
   */
  factoryLock?: Buffer | null;
  /** The new app's name (unused in `factoryYaml`) and its HTTPS repo. */
  app: string;
  repo: Repo;
  /**
   * Sets `Policy.apps.<app>.triggers`: levels 1 and 2 `['request']` (level 1 also `untested`). v0.8: the service's
   * assessed level (1 to 4; `report.level` stays the sandbox's 1 or 2); levels 3 and 4 render
   * `LEVEL_TRIGGERS[level]` (the three event kinds) and the report's level must be `min(level, 2)`.
   */
  level: OnboardLevelV08;
  /** The step's validated, masked report; `command` and `gaps` are rendered as code spans only. */
  report: OnboardReport;
  /** The item key, for the report's heading. */
  key: string;
  /**
   * The accepted estimate's colour and related apps (`BriefBody.onboardApp`), written into the new
   * `apps.<app>` entry. Absent: none written.
   */
  onboardApp?: BriefOnboardApp;
  /**
   * v0.5 3.4 step 4: the gate gaps the service computed itself (never the agent's report), rendered
   * beside `report.gaps` as fixed lines. Absent: none computed (a caller before v0.5).
   */
  serviceGaps?: readonly OnboardGapCode[];
  /**
   * Decision 75: what the service read on the new repo's default branch. `optional` (the client
   * relaxed required reviews there) renders `apps.<app>.reviews: optional` and a report line, so
   * the person who merges the control pull request records the choice; absent or `required`:
   * nothing is written (reviews required).
   */
  reviews?: AppReviews;
  /**
   * Issue 24: the owner's declared secret-scan fixtures for this repo (`Policy.onboarding.secretScan`)
   * and the hits the service's own tree scan counted in them, per rule (`hits`) and per rule and
   * path (`paths`; counts only, never a value). The report shows the globs, the reason and the
   * paths as code, and the counts. Absent: none declared.
   */
  secretScan?: SecretScanFixtures & { hits: FixtureHit[]; paths?: ScanFindingLike[] };
}

/** One validation problem, printed as `file:line rule-id message fix`. */
export const SpecProblemSchema = z
  .object({
    file: z.string(),
    line: z.number().int().positive().nullable(),
    rule: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/),
    /** Layer that refused: parse, schema, resolve, guardrails, subset. */
    layer: z.enum(['parse', 'schema', 'resolve', 'guardrails', 'subset']),
    message: z.string(),
    fix: z.string(),
  })
  .strict();
export type SpecProblem = z.infer<typeof SpecProblemSchema>;

export function formatSpecProblem(p: SpecProblem): string {
  return `${p.file}:${p.line ?? 0} ${p.rule} ${p.message} ${p.fix}`;
}

export type SpecResult = { ok: true; config: EffectiveConfig } | { ok: false; problems: SpecProblem[] };

/**
 * What `@asf/spec` exposes to the service (`ServiceContext.spec`) and the CLI's `validate`.
 * Pure: no I/O. `files` maps each of `FACTORY_FILES` to its bytes, or null when absent.
 */
export interface SpecApi {
  load(i: { files: Map<string, Buffer | null>; commit: string; controlRepo: Repo }): SpecResult;
  /** Refuses a new model map that changes the model ID of a tier already in `previous` (write-once). */
  checkModelMap(previous: Record<string, string>, next: Record<string, string>): SpecProblem[];
  /**
   * v0.3 §3.5: parses `.factory/factory.lock` (parse and schema layers; `lockVersion: 1`, the
   * `core` entry, a full commit SHA, `sha256:<hex>`). Null bytes (no lock) is a problem, never a
   * default. Whether it agrees with `factory.yaml` and `packs.allow` is checked by `load`.
   */
  readLock(bytes: Buffer | null): { ok: true; lock: FactoryLock } | { ok: false; problems: SpecProblem[] };
  /**
   * v0.3 §3.5: a pack's content hash, `sha256:<hex>` of the entries sorted by path as
   * `<mode> <path> <blob-sha>` lines (one `\n` after each). The same function for `factory
   * install` and the service's apply, so the two cannot disagree.
   */
  treeHash(entries: readonly PackTreeEntry[]): string;
  /**
   * v0.3 §3.5: the spec's combine table and its floor rule, pure. Local policies replace a
   * built-in default for the fields they set; pack policies then combine with the result by the
   * table, so a pack policy can only tighten (invariant 25).
   */
  combine(i: { builtIn: PolicySpec; local: readonly PolicySpec[]; packs: readonly PolicySpec[] }): PolicySpec;
  /**
   * v0.3 §3.4 step 4: the control-repo pull request's files, from validated fields only: the new
   * `apps.<app>` entry in `factory.yaml`, `Policy.apps.<app>.triggers` in the local policy, and
   * `onboardingReportPath(app)`. Refuses (problems) when the result would not validate or would
   * change anything but adding exactly that one app.
   */
  renderOnboarding(
    i: OnboardingRender,
  ): { ok: true; files: Record<string, string> } | { ok: false; problems: SpecProblem[] };
  /**
   * v0.4 §3.3: every effective value with its origin, from the same resolve and combine code
   * `load` applies (so the rows equal the service's `EffectiveConfig`). Local and pure, like
   * `load`: the CLI runs it on the person's checkout; `service.yaml` and the `OTEL_*` variables
   * are never read. `target` keeps the rows whose `path` equals it or starts with `<target>.` or
   * `<target>/` or `<target>[` (e.g. `agent/build`, `policy.ceilings`, `policy.areas`); absent, every row. Invalid files answer
   * their problems, as `load` would.
   */
  explain(files: ReadonlyMap<string, Buffer | null>, target?: string, opts?: ExplainOptions): ExplainResult;
}

/** `SpecApi.explain` options. The control repo resolves `repo: .`; pack policies take origin `pack`. */
export interface ExplainOptions {
  controlRepo?: Repo;
  /**
   * The locked pack's policies, when the caller fetched them (otherwise pack rows are absent). A
   * list is combined as the listed `core:<name>` policies; a map by name (`loadPack(...).policies`,
   * request V4-3) is looked up like `load` does, and a listed name missing from it is refused.
   */
  packPolicies?: readonly PolicySpec[] | ReadonlyMap<string, PolicySpec>;
}

/** A JSON value an explain row may show: a scalar or a list of scalars (no nested text blocks). */
const ExplainValueSchema = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(500), z.number(), z.boolean()])).max(200),
]);

/**
 * One `explain` row (v0.4 §3.3): a dotted effective-config `path`, its `value`, where it came from
 * (a `.factory/` file and 1-based line, the built-in default, or the locked pack's policy) and,
 * when a ceiling bounds it, that ceiling's path (`by`) and value.
 */
export const ExplainRowSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_][A-Za-z0-9_.:/[\]-]*$/),
    value: ExplainValueSchema,
    origin: z.union([
      z.object({ file: z.string().min(1).max(200), line: z.number().int().positive() }).strict(),
      z.literal('built-in'),
      z.literal('pack'),
    ]),
    bound: z
      .object({
        by: z.string().min(1).max(200),
        value: ExplainValueSchema,
      })
      .strict()
      .optional(),
  })
  .strict();
export type ExplainRow = z.infer<typeof ExplainRowSchema>;
export type ExplainResult = { ok: true; rows: ExplainRow[] } | { ok: false; problems: SpecProblem[] };

/** Wire view of the applied configuration (the `config` action). */
export const ConfigViewSchema = z
  .object({
    controlRepo: RepoSchema,
    owner: z.object({ login: z.string(), id: z.number().int().positive() }).strict(),
    appliedCommit: ShaSchema.nullable(),
    lastFailedCommit: ShaSchema.nullable(),
    /** Problems of the last failed commit (the service keeps the last valid version). */
    problems: z.array(SpecProblemSchema),
    /**
     * v0.3: each app's allowed triggers (absent from an older service). `path`: its root in the repo,
     * when it has one. `display` and `related`: its colour and related apps, when set.
     */
    apps: z.array(
      z
        .object({
          name: AppNameSchema,
          repo: RepoSchema,
          url: z.url(),
          triggers: z.array(z.string()).optional(),
          path: z.string().min(1).optional(),
          /**
           * `apps.<n>.display`: the app's colour and its name for people (masked). Each absent: none
           * set (the console picks a colour, and shows the id for the name), or an older service.
           */
          display: AppDisplaySchema.optional(),
          /**
           * The apps related to this one, both ways (`relatedApps`): those it lists and those that
           * list it, sorted. Absent: none, or an older service.
           */
          related: z.array(AppNameSchema).optional(),
        })
        .strict(),
    ),
    runner: z
      .object({
        harnessType: z.literal('claude-code'),
        harnessVersion: z.string(),
        modelTier: z.string(),
        modelId: z.string().nullable(),
        maxTurns: z.number().int().positive(),
        timeoutMinutes: z.number().int().positive(),
      })
      .strict()
      .nullable(),
    lanes: z
      .object({
        development: z.object({ maxOpenPRs: z.number().int().nonnegative() }).strict(),
        attended: z.object({ maxOpenPRs: z.number().int().nonnegative() }).strict().nullable(),
      })
      .strict()
      .nullable(),
    dailyRunCap: z.number().int().nonnegative(),
    paused: z.boolean(),
    /**
     * GH-115 part 1: the effective decision doors of the applied config (the default with none)
     * and their origin. Absent: a service before GH-115.
     */
    decisionDoors: DecisionDoorsViewSchema.optional(),
    /**
     * GH-120: the identity-only GitHub client the console signs the owner in with (device flow; its
     * client ID is public). Present only when the console can decide: its door is on, the service
     * holds its token and that client is set. Absent: copy-the-command cards.
     */
    consoleSignIn: z
      .object({
        clientId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        kind: z.enum(['github-app', 'oauth-app']),
      })
      .strict()
      .optional(),
    /** What `factory start` needs (plan §10): the fixed kit start text and the loopback MCP door. */
    session: z.object({ kitText: z.string().min(1).max(20_000), mcpUrl: z.url() }).strict(),
    /**
     * v0.3 §3.5: the applied `packs.core` lock entry; null when no valid lock is applied (every run
     * then fails start check `lock`). Absent: a service before v0.3.
     */
    pack: z
      .object({
        ref: z.string().min(1).max(200),
        commit: ShaSchema,
        contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
        /**
         * GH-107: `packs.core.git` from the applied factory.yaml (the console links the version to
         * it). Absent: not set, or a service before GH-107; never an empty string.
         */
        git: z.string().min(1).max(2048).optional(),
        /** GH-107: `packs.core.path`, the pack's folder in that repository (e.g. `packs/core`). Absent: the repo root. */
        path: z.string().min(1).max(1024).optional(),
      })
      .strict()
      .nullable()
      .optional(),
    /** v0.3 §3.6: the MCP door's authorization server; null with OAuth off. Absent: before v0.3. */
    oauth: z.object({ issuer: z.url() }).strict().nullable().optional(),
    /**
     * v0.6 §5: the sandbox block. Null: no sandbox adapter configured (no run starts). Absent: a
     * service before v0.6. `mirrors` lists each mirror and whether it is read-only (spike ID-2: a
     * tool whose mirror had to become a tunnel shows `readOnly: false`). `injection` is always
     * `off` in v0.6 (inv-54).
     */
    /**
     * v0.7 (plan-v0.7 §5 `actions.ts`): the route and the month. `monthCounted` false: count mode,
     * where the month is the harness-reported sum, "reported, not counted" (3.3). Provider limit,
     * tier and check date from `DeployConfig.modelAccount`; `prices` the applied model map's rows.
     * Null on `seat` (uncounted). Absent: a service before v0.7.
     */
    budget: z
      .object({
        route: z.enum(MODEL_ROUTES),
        meterMode: z.enum(METER_MODES),
        monthlyBudgetUsd: z.number().nonnegative().nullable(),
        monthSpentUsd: z.number().nonnegative(),
        monthCounted: z.boolean(),
        providerLimitUsd: z.number().nonnegative().nullable(),
        tierUsd: z.number().nonnegative().nullable(),
        checkedOn: z.iso.date().nullable(),
        prices: z.array(z.object({ model: PriceModelIdSchema }).extend(PriceRowSchema.shape).strict()).max(50),
        /**
         * v0.7 (3.3; request V7-8 §2): the notices sent this UTC month (`budget_notices`): `period`
         * `YYYY-MM-01`, or the day for `day`. Absent from a service that cannot read them.
         */
        notices: z
          .array(z.object({ period: z.iso.date(), kind: z.enum(BUDGET_NOTICE_KINDS) }).strict())
          .max(64)
          .optional(),
      })
      .strict()
      .nullable()
      .optional(),
    /**
     * Context auto-merge: whether the factory merges the curator's own context pull requests with no
     * person (`policy.spec.context.autoMerge`). Read-only. Absent: no applied config, or an older
     * service.
     */
    context: z.object({ autoMerge: z.boolean() }).strict().optional(),
    /**
     * Remote MCP door P6: the public listener's switches (`policy.spec.remoteMcp`): `text`, answers
     * in full; `write`, the run-control tools. Both false: three read tools, fields only. Read-only.
     * Absent: no applied config, or an older service.
     */
    remoteMcp: z.object({ text: z.boolean(), write: z.boolean() }).strict().optional(),
    /**
     * GitHub sign-in F1: whether GitHub's roles decide who may do what (`policy.spec.access.fromGitHub`,
     * decision github-signin §5.5). false: the owner is the only decider, as before. Read-only. Absent:
     * no applied config, or an older service.
     */
    access: z.object({ fromGitHub: z.boolean() }).strict().optional(),
    sandbox: z
      .object({
        adapter: z.string().regex(/^[a-z0-9-]{1,40}$/),
        delivers: z.object({ isolation: z.enum(DELIVERED_ISOLATION), egress: z.enum(EGRESS_ORDER) }).strict(),
        containment: z.enum(CONTAINMENT),
        lane: z
          .object({ isolation: z.enum(ISOLATION_ORDER), egress: z.enum(EGRESS_ORDER), allowHosts: z.array(z.string()) })
          .strict()
          .nullable(),
        mirrors: z.array(z.object({ host: z.string().max(253), readOnly: z.boolean() }).strict()).max(100),
        injection: z.literal(INJECTION_MODE),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type ConfigView = z.infer<typeof ConfigViewSchema>;

export const TierSchema = z.enum(TIERS);

/** A wave-A placeholder (V3-0, V4-0) for a `SpecApi` method that is not built yet. */
export class SpecNotBuilt extends Error {
  override readonly name = 'SpecNotBuilt';
  constructor(readonly method: 'readLock' | 'treeHash' | 'combine' | 'renderOnboarding' | 'explain') {
    super(`spec: ${method} is not built yet`);
  }
}

/**
 * The four v0.3 `SpecApi` methods (and v0.4's `explain`) as placeholders that throw
 * `SpecNotBuilt`, so a caller fails closed (no lock read means no pack and no run). For test
 * doubles of `SpecApi` that never reach them.
 */
export function unbuiltSpecParts(): Pick<
  SpecApi,
  'readLock' | 'treeHash' | 'combine' | 'renderOnboarding' | 'explain'
> {
  return {
    ...unbuiltExplain(),
    readLock: () => {
      throw new SpecNotBuilt('readLock');
    },
    treeHash: () => {
      throw new SpecNotBuilt('treeHash');
    },
    combine: () => {
      throw new SpecNotBuilt('combine');
    },
    renderOnboarding: () => {
      throw new SpecNotBuilt('renderOnboarding');
    },
  };
}

/**
 * v0.4: `SpecApi.explain` as a placeholder that throws `SpecNotBuilt` (V4-0), for `@asf/spec`
 * until V4-3 builds it and for test doubles of `SpecApi` that never reach it.
 */
export function unbuiltExplain(): Pick<SpecApi, 'explain'> {
  return {
    explain: () => {
      throw new SpecNotBuilt('explain');
    },
  };
}
