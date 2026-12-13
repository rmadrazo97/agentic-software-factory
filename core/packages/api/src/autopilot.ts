// AU-16 (docs/poc/plan-autonomy.md §1a, §3 "Autopilot: one switch, risk-tiered", §4): the owner's
// words, 2026-12-05: "maintenance, bug fixing or small features ship automatically; a high-impact or
// risky feature gets to the point where I just approve".
//
// Three parts, all pure and shared by the spec layer (`factory explain`, validate), the service and
// the CLI, so what explain says is what the service does:
//
// 1. Classification. While it is offered (`classificationOn`), triage's `--json-schema` gains two
//    required fields, `kind` and `risk` (`withClassification`); the service splits them off before
//    the draft's strict validation (`splitClassification`) and keeps them on the stored brief body,
//    never served and so outside the brief's hash (issue #37: the hash names the served body, which
//    the doors recompute). The model's risk is only an input: the service's effective risk is
//    the highest of the model's risk and a floor it computes itself (`effectiveRisk`): sensitive
//    areas (auth, payments, data deletion and migrations, secrets and crypto, infra and deploy, and
//    the policy's own `areas` capped at full review) by path or keyword raise it to high, and a
//    `feature` is at least medium. The floor never lowers anything. Off (the default install): the
//    triage schema, kit and brief are exactly v0.8's (X-1).
// 2. Rule filters. An AU-1 rule may name `kinds` and `maxRisk` (`auto-accept.ts`); absent, it
//    matches as before. A rule with either never matches an unclassified brief (fail closed).
// 3. The preset. `spec.autopilot: true` in the factory's local policy expands at config time into
//    explicit settings (`expandAutopilot`), each one only where the policy does not set it
//    itself (an explicit setting always wins). `factory explain` shows each expanded value with the
//    `autopilot` line as its origin, and what is missing for the parts that need more.
import type { AutoAcceptRequester, AutoAcceptRoute, AutoAcceptRule } from './auto-accept.js';
import { matchAny } from './paths.js';
import type { PolicySpec } from './policy.js';
import {
  type ApprovalSource,
  BRIEF_KINDS,
  type BriefKind,
  isBriefKind,
  isRiskLevel,
  maxRisk,
  RISK_LEVELS,
  type RiskLevel,
  SENSITIVE_CLASSES,
  type SensitiveClass,
} from './risk.js';
import type { AutoMergeMode } from './states.js';

export * from './risk.js';

// ---- 1. classification ----

/** The classification triage returns while it is offered. */
export interface BriefClassification {
  kind: BriefKind;
  risk: RiskLevel;
}

/** The floor a sensitive class sets, and a `feature` sets. */
export const SENSITIVE_FLOOR: RiskLevel = 'high';
export const FEATURE_FLOOR: RiskLevel = 'medium';

/**
 * Path globs per class (`matchGlob`: a pattern without `/` matches any one segment, so `auth*`
 * matches `src/auth/x.ts` and `authz.rs`). Wide on purpose: a false hit only asks for an approval.
 */
export const SENSITIVE_PATHS: Readonly<Record<Exclude<SensitiveClass, 'area'>, readonly string[]>> = {
  auth: [
    'auth*',
    '*auth',
    '*-auth*',
    '*_auth*',
    'login*',
    'logout*',
    'signin*',
    'signup*',
    'session*',
    'password*',
    'passwd*',
    'permission*',
    'rbac*',
    'acl',
    'acls',
    'jwt*',
    'sso',
    'saml*',
    'mfa*',
    'totp*',
  ],
  payments: [
    'payment*',
    'payout*',
    'billing*',
    'invoice*',
    'checkout*',
    'stripe*',
    'paypal*',
    'subscription*',
    'refund*',
    'wallet*',
    'pricing*',
  ],
  data: [
    'migrations',
    'migration*',
    'migrate*',
    '*.sql',
    'schema.rb',
    'schema.prisma',
    'alembic',
    'flyway*',
    'liquibase*',
    'seeds',
    'retention*',
    'purge*',
    'gdpr*',
  ],
  secrets: [
    'secret*',
    '*secrets*',
    'credential*',
    '*credentials*',
    'crypto*',
    '*crypt*',
    '*.pem',
    '*.key',
    '*.p12',
    '*.pfx',
    'keystore*',
    'vault*',
    'kms*',
    'cert*',
    'tls',
    'ssl',
  ],
  infra: [
    'deploy*',
    'infra*',
    'terraform',
    '*.tf',
    '*.tfvars',
    'k8s',
    'kubernetes',
    'helm',
    'charts',
    'ansible',
    'pulumi*',
    'cloudformation',
    'Dockerfile',
    'Dockerfile.*',
    'docker-compose*',
    'compose.yml',
    'compose.yaml',
    'Procfile',
    'fly.toml',
    'vercel.json',
    'netlify.toml',
    'render.yaml',
    'serverless.yml',
    'serverless.yaml',
    'app.yaml',
    'nginx*',
    'Jenkinsfile',
    '.gitlab-ci.yml',
    '.github',
    '.circleci',
  ],
};

/** Words per class, matched case-insensitively on the brief's title, intent, criteria and assumptions. */
export const SENSITIVE_WORDS: Readonly<Record<Exclude<SensitiveClass, 'area'>, RegExp>> = {
  auth: /\b(auth|authn|authz|authenticat\w*|authori[sz]\w*|log ?ins?|log-in|log ?outs?|sign[- ]?(in|up|on)|passwords?|passwd|oauth\w*|sso|saml|jwts?|sessions?|permissions?|access control|rbac|acls?|2fa|mfa|two-factor|totp)\b/i,
  payments:
    /\b(payments?|pay ?outs?|billing|bills?|invoic\w*|checkout|stripe|paypal|subscriptions?|refunds?|charges?|credit cards?|card numbers?|wallets?|pricing|prices?)\b/i,
  data: /\b(migrations?|migrat\w*|schema changes?|drop (table|column|database|index)|truncate|purg\w*|wip(e|es|ing)|eras(e|es|ing|ure)|data deletion|delet\w* (all|every|the) (users?|accounts?|customers?|records?|data|rows?)|delet\w* (users?|accounts?|customers?|records?|data)|backfill\w*|retention|gdpr|personal data)\b/i,
  secrets:
    /\b(secrets?|credentials?|api[- ]keys?|access tokens?|auth tokens?|api tokens?|private keys?|signing keys?|encrypt\w*|decrypt\w*|cipher\w*|crypto\w*|hash\w* passwords?|certificates?|tls|ssl|kms|vault)\b/i,
  infra:
    /\b(deploy\w*|infrastructure|infra|terraform|kubernetes|k8s|helm|dockerfile|docker|ci pipeline|ci config\w*|ci workflow|dns|load balancer|cdn|production (server|database|environment)|release pipeline|github actions)\b/i,
};

/** The policy's areas the floor reads: those capped at full review, for this app (or every app). */
export interface SensitiveArea {
  apps: readonly string[] | null;
  paths: readonly string[];
  maxTier?: string | null;
}

/** What the floor reads. */
export interface FloorInput {
  kind: BriefKind | null;
  /** The brief's words: title, intent, criteria, assumptions (any masked text). */
  text: readonly string[];
  /** The changed files, repo-relative; empty before a pull request exists. */
  paths?: readonly string[];
  /** The policy's `areas` (only `maxTier: full-review` ones count). */
  areas?: readonly SensitiveArea[];
  /** The app, for an area that names apps. */
  app?: string;
}

export interface RiskFloor {
  floor: RiskLevel;
  /** The sensitive classes hit, each once, in `SENSITIVE_CLASSES` order. */
  classes: SensitiveClass[];
  /** True when the kind (a `feature`) raised the floor. */
  byKind: boolean;
}

/** An area path's literal head (before its first wildcard), for a word match; null when too short. */
function areaWord(glob: string): string | null {
  const head = glob.split(/[*?[{]/)[0]?.replace(/\/+$/, '') ?? '';
  return head.length >= 3 ? head.toLowerCase() : null;
}

/** The floor the service sets (see the header). Pure. Never below `low`. */
export function riskFloor(i: FloorInput): RiskFloor {
  const hit = new Set<SensitiveClass>();
  const paths = i.paths ?? [];
  const words = i.text.join('\n');
  for (const cls of SENSITIVE_CLASSES) {
    if (cls === 'area') continue;
    if (paths.some((p) => matchAny(SENSITIVE_PATHS[cls], p))) hit.add(cls);
    if (SENSITIVE_WORDS[cls].test(words)) hit.add(cls);
  }
  const capped = (i.areas ?? []).filter(
    (a) => a.maxTier === 'full-review' && (a.apps === null || i.app === undefined || a.apps.includes(i.app)),
  );
  if (capped.length > 0) {
    const lower = words.toLowerCase();
    for (const a of capped) {
      if (paths.some((p) => matchAny(a.paths, p))) hit.add('area');
      if (
        a.paths.some((g) => {
          const w = areaWord(g);
          return w !== null && lower.includes(w);
        })
      )
        hit.add('area');
    }
  }
  const classes = SENSITIVE_CLASSES.filter((c) => hit.has(c));
  let floor: RiskLevel = 'low';
  const byKind = i.kind === 'feature';
  if (byKind) floor = maxRisk(floor, FEATURE_FLOOR);
  if (classes.length > 0) floor = maxRisk(floor, SENSITIVE_FLOOR);
  return { floor, classes, byKind };
}

export interface EffectiveRisk extends RiskFloor {
  /** The model's risk; null when the brief was not classified. */
  model: RiskLevel | null;
  kind: BriefKind | null;
  /** max(model, floor); null when the brief was not classified (unknown: never within a limit). */
  risk: RiskLevel | null;
}

/** The brief fields the risk reads (a stored brief body or a draft with its classification). */
export interface ClassifiedBody {
  title: string;
  intent: string;
  acceptance: readonly string[];
  assumptions?: readonly string[] | undefined;
  kind?: BriefKind | undefined;
  risk?: RiskLevel | undefined;
}

/**
 * The effective risk of a brief (and, with `paths`, of its change): the higher of the model's risk
 * and the service's floor. Never lowered: a floor only raises. Unclassified: `risk` null.
 */
export function effectiveRisk(
  body: ClassifiedBody,
  o: { paths?: readonly string[]; areas?: readonly SensitiveArea[]; app?: string } = {},
): EffectiveRisk {
  const kind = body.kind ?? null;
  const model = body.risk ?? null;
  const f = riskFloor({
    kind,
    text: [body.title, body.intent, ...body.acceptance, ...(body.assumptions ?? [])],
    ...(o.paths ? { paths: o.paths } : {}),
    ...(o.areas ? { areas: o.areas } : {}),
    ...(o.app !== undefined ? { app: o.app } : {}),
  });
  return { ...f, kind, model, risk: model === null ? null : maxRisk(model, f.floor) };
}

/** One fixed line for status, the issue comment and the review brief (codes and fixed words only). */
export function riskLine(r: EffectiveRisk): string {
  if (r.risk === null) return 'risk: unclassified (waits for a person)';
  const why: string[] = [];
  if (r.model !== null && r.model !== r.risk) why.push(`triage said ${r.model}`);
  if (r.classes.length > 0) why.push(`sensitive: ${r.classes.join(', ')}`);
  if (r.byKind && r.risk !== 'low') why.push('a feature is at least medium');
  return `${r.kind ?? 'change'}, risk ${r.risk}${why.length > 0 ? ` (${why.join('; ')})` : ''}`;
}

/**
 * What triage is told about the two fields, in the `--json-schema` itself: offered only while
 * classification is on, so the core pack's triage skill (and its kit text) stays v0.8's (X-1).
 */
export const KIND_GUIDE =
  'What kind of change this is. maintenance: upkeep with no change in behaviour (dependencies, tooling, cleanup, docs). ' +
  'bugfix: behaviour that is wrong today is made right. small-feature: a small new behaviour in one place. ' +
  'feature: new behaviour that spans several places or that users will notice.';
export const RISK_GUIDE =
  'What happens if the change is wrong. low: easy to see and to undo, no user data or money involved. ' +
  'medium: users would notice, or several parts of the app change. high: it touches sign-in or permissions, ' +
  'payments or billing, deleting or migrating data, secrets or encryption, deployment or infrastructure, ' +
  'or anything hard to undo. When unsure, pick the higher risk: the factory checks the request against ' +
  'its own list of sensitive areas and can only raise the risk you give.';

/** The output fields triage returns while classification is offered. */
export const CLASSIFICATION_FIELDS = ['kind', 'risk'] as const;

/**
 * Triage's `--json-schema` with `kind` and `risk` added as required properties. Derived from the
 * schema the step would get otherwise (the usual one, or AU-19's with `visuals`), so neither drifts.
 */
export function withClassification(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = {
    ...((schema.properties as Record<string, unknown> | undefined) ?? {}),
    kind: {
      type: 'string',
      enum: [...BRIEF_KINDS],
      description: KIND_GUIDE,
    },
    risk: {
      type: 'string',
      enum: [...RISK_LEVELS],
      description: RISK_GUIDE,
    },
  };
  const required = [...new Set([...((schema.required as string[] | undefined) ?? []), ...CLASSIFICATION_FIELDS])];
  return { ...schema, properties, required };
}

/**
 * Splits `kind` and `risk` off triage's structured output. Not offered: the output untouched (a
 * `kind` field then fails the usual strict validation, as today). Offered: `rest` without the two
 * fields, and the classification when both are valid (null otherwise: the brief stays unclassified,
 * so no risk-limited rule accepts it and no risk-limited merge happens without a person).
 */
export function splitClassification(
  structured: unknown,
  offered: boolean,
): { rest: unknown; classification: BriefClassification | null } {
  if (!offered || typeof structured !== 'object' || structured === null || Array.isArray(structured)) {
    return { rest: structured, classification: null };
  }
  const { kind, risk, ...rest } = structured as Record<string, unknown>;
  return { rest, classification: isBriefKind(kind) && isRiskLevel(risk) ? { kind, risk } : null };
}

/** Whether triage is asked for `kind` and `risk`: the preset, a rule filter, or a merge risk limit. */
export function classificationOn(policy: {
  autopilot?: unknown;
  autoAccept?: readonly Pick<AutoAcceptRule, 'kinds' | 'maxRisk'>[] | undefined;
  autoMergeMaxRisk?: RiskLevel | undefined;
}): boolean {
  if (policy.autopilot !== undefined && policy.autopilot !== false) return true;
  if (policy.autoMergeMaxRisk !== undefined) return true;
  return (policy.autoAccept ?? []).some((r) => r.kinds !== undefined || r.maxRisk !== undefined);
}

// ---- one-tap merge approval ----

/** The comment an authorized person writes on the pull request or the item's issue: the whole comment, trimmed. */
export const APPROVE_COMMENT = '/approve';

/** One comment as the forge records it (`ItemComment`, with where it was read). */
export interface ApprovalComment {
  id: number;
  /** The forge's numeric user ID of a person; null for a bot, any App (ours too), a ghost. */
  authorId: number | null;
  createdAt: Date;
  body: string;
  source: ApprovalSource;
}

export interface MergeApproval {
  approverId: number;
  commentId: number;
  source: ApprovalSource;
  at: Date;
}

/**
 * The first `/approve` that approves the head (pure): a whole-comment `/approve` by the owner's forge
 * ID or by a forge ID in `shipIds` (a person the people registry places at Ship now), made at or
 * after `headSince` (the time the factory published the head; whole seconds, as the forge records
 * them). A new head has a later `headSince`, so an approval of an earlier head never counts. Null
 * `headSince` (unknown): none counts (fail closed).
 */
export function mergeApprovalOf(i: {
  comments: readonly ApprovalComment[];
  ownerId: number;
  shipIds: ReadonlySet<number>;
  headSince: Date | null;
}): MergeApproval | null {
  if (i.headSince === null) return null;
  const since = Math.floor(i.headSince.getTime() / 1000) * 1000;
  const ok = [...i.comments]
    .filter((c) => c.body.trim() === APPROVE_COMMENT)
    .filter((c) => c.authorId !== null && (c.authorId === i.ownerId || i.shipIds.has(c.authorId)))
    .filter((c) => c.createdAt.getTime() >= since)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const first = ok[0];
  return first
    ? { approverId: first.authorId as number, commentId: first.id, source: first.source, at: first.createdAt }
    : null;
}

// ---- 3. the preset ----

/** Who the preset's rules accept for: the owner and their agents, follow-ups, Ship and Build members. */
export const AUTOPILOT_REQUESTERS: readonly AutoAcceptRequester[] = [
  'owner',
  'owner-agent',
  'follow-up',
  'level:ship',
  'level:build',
];
/** The routes the preset's rules accept (every route a rule may name). */
export const AUTOPILOT_ROUTES: readonly AutoAcceptRoute[] = ['direct', 'brief', 'spec'];
/**
 * The preset's rules carry no date of their own: they stand while `autopilot` is on, and switching
 * it off removes them. Written as the last calendar date so the AU-1 expiry check still applies.
 */
export const AUTOPILOT_RULE_EXPIRES = '9999-12-31';
/**
 * R-L (owner call): low risk is accepted and merged with no person; medium starts on its own (it
 * builds in the sandbox, nothing ships) and waits for one `/approve` before the merge; high waits
 * for `/accept` before the work and `/approve` before the merge. The risk floor only raises.
 */
export const AUTOPILOT_ACCEPT_MAX_RISK: RiskLevel = 'medium';
export const AUTOPILOT_MERGE_MAX_RISK: RiskLevel = 'low';
/**
 * P-H1: the auto-merge tier the preset adds when the policy has an approve-merge tier but no
 * auto-merge tier. Every path: what may never merge by itself is excluded before the tier is read
 * (protected paths, dependency manifests, `areas` caps), and sensitive paths raise the risk above
 * `autoMergeMaxRisk`. At most 100 changed lines (or the approve-merge tier's own, when lower).
 */
export const AUTOPILOT_AUTO_MERGE_PATHS: readonly string[] = ['**'];
export const AUTOPILOT_AUTO_MERGE_MAX_LINES = 100;
/** AU-5's mode (`mergeTiers.autoMerge.mode: agent-reviewed`): CI, verify and the review agent's approval. */
export const AGENT_REVIEWED_MODE = 'agent-reviewed' as const satisfies AutoMergeMode;

/** The modules the preset schedules, by the trigger it adds to each request app's gate. */
export const AUTOPILOT_MODULES = [
  { module: 'dependency-watch', trigger: 'security-update' },
  { module: 'security-scan', trigger: 'schedule' },
  { module: 'log-watch', trigger: 'alert' },
] as const;
export type AutopilotModule = (typeof AUTOPILOT_MODULES)[number]['module'];

/** What the factory side of the tree tells the expansion (`factory.yaml`). */
export interface AutopilotFactoryFacts {
  /** `factory.yaml` app names, in file order. */
  apps: readonly string[];
  /** Per app: the triggers `factory.yaml` lists for it (`apps.<app>.triggers`), when it lists any. */
  appTriggers?: Readonly<Record<string, readonly string[] | undefined>>;
  /** `schedule` lanes in `factory.yaml` with their agent. */
  scheduleLanes: readonly { lane: string; agent: string }[];
  /** `alert` lanes in `factory.yaml`. */
  alertLanes: readonly string[];
  /** The security add-on pack is pinned in `factory.yaml` and the lock. */
  securityPack: boolean;
}

/** The result of the expansion: the policy with the preset's settings, and the explain notes. */
export interface AutopilotExpansion {
  spec: PolicySpec;
  /** Dotted spec paths the preset set (each absent from the policy before). */
  expanded: string[];
  /** Dotted spec paths the policy set itself, which the preset left as written. */
  explicit: string[];
  /** What is missing for a part of the preset, in fixed words (explain shows it; never refused). */
  missing: string[];
}

type AppGate = NonNullable<PolicySpec['apps']>[string];

/** The triggers that start work on `app` before the preset (factory.yaml, else the policy, else request). */
function triggersOf(spec: PolicySpec, f: AutopilotFactoryFacts, app: string): readonly string[] {
  const fromFactory = f.appTriggers?.[app];
  if (fromFactory !== undefined) return fromFactory;
  const gate = spec.apps && Object.hasOwn(spec.apps, app) ? spec.apps[app] : undefined;
  return gate?.triggers ?? ['request'];
}

/**
 * `spec.autopilot: true` as explicit settings (see the header). Pure. Off (absent or false): the
 * spec unchanged and no notes. Each setting is set only where the policy does not set it:
 *
 * - `autoAccept`: one rule per app that takes requests: every route a rule may name, requesters
 *   owner, owner-agent, follow-up, level:ship, level:build, every kind, `maxRisk: medium` (R-L).
 *   High waits for one person's accept (the CLI, the page, or `/accept` on the issue).
 * - `acceptFromTracker: true`.
 * - `reviewAgent: {}` (AU-4: on, default severities).
 * - `mergeTiers.autoMerge.mode: agent-reviewed` (AU-5) when the policy has an auto-merge tier.
 *   P-H1: without one, but with an approve-merge tier, the preset adds the tier itself:
 *   `{ paths: ["**"], maxLines: min(100, approveMerge.maxLines), mode: agent-reviewed }`. Every
 *   safety line still holds, because the tier only narrows: it acts on approve-merge pull requests
 *   alone (protected paths, dependency manifests, `areas` caps, onboarding and Program are full
 *   review before it is read), the review agent must approve the head with no check-weakening flag,
 *   `autoMergeMaxRisk: low` holds anything riskier for `/approve`, and nothing merges on a repo
 *   the owner has not marked `reviews: optional`. Without an approve-merge tier, nothing is added
 *   and `missing` says so.
 * - `autoMergeMaxRisk: low`: above it, a merge needs one approval (`/approve`, or GitHub's own).
 *   So medium is one tap (`/approve`), high two (`/accept`, then `/approve`).
 * - Schedules: each request app's gate gains `security-update` (the dependency watch), `schedule`
 *   (a security scan lane exists and the security pack is pinned) and `alert` (an alert lane exists),
 *   only when the app's gate does not list triggers itself. The deployment's half (the scanner pin,
 *   the cron line, the hook source) lives in `service.yaml`, which explain never reads: `missing`
 *   names it, and the service never refuses its start for it.
 */
export function expandAutopilot(spec: PolicySpec, f: AutopilotFactoryFacts): AutopilotExpansion {
  if (spec.autopilot !== true) return { spec, expanded: [], explicit: [], missing: [] };
  const out: PolicySpec = structuredClone(spec);
  const expanded: string[] = [];
  const explicit: string[] = [];
  const missing: string[] = [];
  const requestApps = f.apps.filter((app) => triggersOf(spec, f, app).includes('request'));

  if (spec.autoAccept === undefined) {
    out.autoAccept = requestApps.map(
      (app): AutoAcceptRule => ({
        app,
        routes: [...AUTOPILOT_ROUTES],
        requesters: [...AUTOPILOT_REQUESTERS],
        expires: AUTOPILOT_RULE_EXPIRES,
        kinds: [...BRIEF_KINDS],
        maxRisk: AUTOPILOT_ACCEPT_MAX_RISK,
      }),
    );
    expanded.push('autoAccept');
    if (requestApps.length === 0) missing.push('autoAccept: no app in factory.yaml takes requests');
  } else explicit.push('autoAccept');

  if (spec.acceptFromTracker === undefined) {
    out.acceptFromTracker = true;
    expanded.push('acceptFromTracker');
  } else explicit.push('acceptFromTracker');

  // AU-4: `reviewAgent` present switches the review agent on (default severities).
  if (spec.reviewAgent === undefined) {
    out.reviewAgent = {};
    expanded.push('reviewAgent');
  } else explicit.push('reviewAgent');

  const tier = out.mergeTiers?.autoMerge;
  const approve = out.mergeTiers?.approveMerge;
  if (tier === undefined && approve !== undefined) {
    // P-H1: the preset's own tier, inside the approve-merge tier the owner wrote (see the header).
    const maxLines = Math.min(AUTOPILOT_AUTO_MERGE_MAX_LINES, approve.maxLines ?? AUTOPILOT_AUTO_MERGE_MAX_LINES);
    out.mergeTiers = {
      ...out.mergeTiers,
      autoMerge: { paths: [...AUTOPILOT_AUTO_MERGE_PATHS], maxLines, mode: AGENT_REVIEWED_MODE },
    };
    expanded.push('mergeTiers.autoMerge');
  } else if (tier === undefined) {
    missing.push('mergeTiers.autoMerge (paths, maxLines): without it every pull request waits for a person');
  } else if (tier.mode === undefined) {
    tier.mode = AGENT_REVIEWED_MODE;
    expanded.push('mergeTiers.autoMerge.mode');
  } else explicit.push('mergeTiers.autoMerge.mode');
  if (approve === undefined) {
    missing.push('mergeTiers.approveMerge: the auto-merge tier only takes approve-merge pull requests');
  }

  if (spec.autoMergeMaxRisk === undefined) {
    out.autoMergeMaxRisk = AUTOPILOT_MERGE_MAX_RISK;
    expanded.push('autoMergeMaxRisk');
  } else explicit.push('autoMergeMaxRisk');

  for (const app of requestApps) {
    const gate: AppGate | undefined = spec.apps && Object.hasOwn(spec.apps, app) ? spec.apps[app] : undefined;
    if (gate?.reviews !== 'optional') {
      missing.push(`apps.${app}.reviews: optional (decision 75): without it ${app} never merges by itself`);
    }
  }

  // Schedules: the triggers the modules need, added only where the factory and the policy leave the
  // app's triggers unset (an app that lists its own triggers keeps exactly those).
  const securityScanLanes = f.scheduleLanes.filter((l) => l.agent.startsWith('security:'));
  const add: string[] = ['security-update'];
  if (securityScanLanes.length > 0 && f.securityPack) add.push('schedule');
  if (f.alertLanes.length > 0) add.push('alert');
  if (securityScanLanes.length === 0)
    missing.push('security-scan: no schedule lane with a security: agent in factory.yaml');
  else if (!f.securityPack) missing.push('security-scan: the security pack is not pinned in factory.yaml');
  if (f.alertLanes.length === 0) missing.push('log-watch: no alert lane in factory.yaml');
  missing.push(
    'dependency-watch: needs depWatch.scannerDigest in service.yaml (explain does not read it; factory status shows it)',
  );
  if (add.includes('schedule')) {
    missing.push(
      `security-scan: needs a cron line for ${securityScanLanes.map((l) => l.lane).join(', ')} in service.yaml schedules (explain does not read it)`,
    );
  }
  if (add.includes('alert')) {
    missing.push('log-watch: needs a hook source naming the app in service.yaml hooks (explain does not read it)');
  }
  for (const app of requestApps) {
    const gate: AppGate | undefined = spec.apps && Object.hasOwn(spec.apps, app) ? spec.apps[app] : undefined;
    if (gate?.triggers !== undefined || f.appTriggers?.[app] !== undefined) {
      explicit.push(`apps.${app}.triggers`);
      continue;
    }
    out.apps = { ...(out.apps ?? {}) };
    out.apps[app] = { ...(out.apps[app] ?? {}), triggers: ['request', ...add] };
    expanded.push(`apps.${app}.triggers`);
  }

  return { spec: out, expanded, explicit, missing };
}
