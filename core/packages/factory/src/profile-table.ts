// A2 the profile table (plan-ofs §6.2, P2, P3): every leaf of every OFS and x-asf schema is
// classified `enforced`, `inert` or `refused`. An unclassified leaf is refused, and every `x-` key
// other than `x-asf` at one of the attachment points below is refused (`foreign-extension`).
//
// Paths are `formatPath` strings (`repositories[].owner`, `apps.*.path`): `*` is a map value, `[]` an
// array item. A row is one leaf, or (refused rows only) a whole subtree: a subtree row can only take
// away, so a new upstream leaf under it is refused too. `schema-walk.test.ts` walks every schema and
// fails on a leaf without a row, on a row without a leaf, and on an `enforced`/`inert` subtree row.
//
// The table is data. The rule text says what A3/A4 check for an enforced leaf (later work packages);
// `ps` marks a protected setting (P5: owner-reviewed, never a `TypedEdit`, destination in host trust).
// This module classifies; it does not check values (A1 does, with the schemas; A3/A4 with the rules).
import { diag, type FactoryDiagnostic } from './diagnostics.js';
import { formatPath, parsePath, type SchemaPath } from './schema-walk.js';

export type ProfileClass = 'enforced' | 'inert' | 'refused';

export interface ProfileRow {
  readonly path: string;
  readonly class: ProfileClass;
  /** What profile 1 requires of the leaf (enforced), why it is inert, or why it is refused. */
  readonly rule: string;
  /** Refused rows only: the row covers every leaf below `path` too. */
  readonly subtree?: true;
  /** A protected setting (P5). */
  readonly ps?: true;
}

/** The documents the table classifies: OFS resources, x-asf blocks, and the (unvalidated) deployment block. */
export const PROFILE_DOCS = [
  'factory.schema.json',
  'worker.schema.json',
  'automation.schema.json',
  'runner.schema.json',
  'webhook.schema.json',
  'scorer.schema.json',
  'benchmark-suite.schema.json',
  'benchmark-task.schema.json',
  'factory.x-asf.schema.json',
  'repository.x-asf.schema.json',
  'harness.x-asf.schema.json',
  'worker-defaults.x-asf.schema.json',
  'network.x-asf.schema.json',
  'integration.x-asf.schema.json',
  'worker.x-asf.schema.json',
  'stage.x-asf.schema.json',
  'automation.x-asf.schema.json',
  'runner.x-asf.schema.json',
  'webhook.x-asf.schema.json',
  'deployment.schema.json',
] as const;
export type ProfileDocId = (typeof PROFILE_DOCS)[number];

export interface ProfileDoc {
  readonly rows: readonly ProfileRow[];
  /**
   * Where another document's table takes over: an `x-asf` key at an OFS extension slot
   * (`repositories[].x-asf`), or the open `deployment` leaf, whose leaves this table classifies. Any other `x-` key is foreign.
   */
  readonly attach?: Readonly<Record<string, ProfileDocId>>;
  /** Recursion in the schema: an inner path that repeats an outer one (a nested blueprint scope). */
  readonly aliases?: Readonly<Record<string, string>>;
}

export type ProfileTable = Readonly<Record<ProfileDocId, ProfileDoc>>;

const e = (path: string, rule: string, o: { ps?: true } = {}): ProfileRow => ({ path, class: 'enforced', rule, ...o });
const i = (path: string, rule = 'text for people; never decides anything'): ProfileRow => ({
  path,
  class: 'inert',
  rule,
});
const r = (path: string, rule: string): ProfileRow => ({ path, class: 'refused', rule });
const rs = (path: string, rule: string): ProfileRow => ({ path, class: 'refused', rule, subtree: true });

const NO_OVERRIDES = 'profile 1 settles execution settings in workerDefaults only';
const VERBATIM = 'verbatim from the legacy schema; checked as today';

// ---- factory.yaml ----
const factoryRows: ProfileRow[] = [
  e('schemaVersion', '"0.1"; any other value (incl. v1alpha1) → unsupported-schema-version'),
  e('name', 'a dnsLabel'),
  i('description'),
  e('codeForges[]', 'omitted or [github]'),
  e('repositories[].owner', 'each repository holds ≥1 app; no case-insensitive duplicate (owner, name)'),
  e('repositories[].name', 'each repository holds ≥1 app; no case-insensitive duplicate (owner, name)'),
  e('repositories[].codeForge', 'omitted or github'),
  r('repositories[].deferred', 'repositories are mounted per App.readers'),
  e('secrets[]', 'the catalogue: every referenced name is listed; listing grants nothing (§6.9)'),
  rs('mcpServers', 'no MCP servers in runs'),
  e('networkPolicy', 'required; null = open egress (§5.6)'),
  e('networkPolicy.allowedHosts[]', 'public DNS names only; ⊆ ceilings.allowHosts'),
  r('networkPolicy.deniedHosts[]', 'egress is an allowlist'),
  rs('cloudProviders', 'no cloud provider federation'),
  e('integrations[].type', 'only slack, at most once'),
  r('workerDefaults.model', 'write harness'),
  e('workerDefaults.harness.type', 'claude-code'),
  e('workerDefaults.harness.model', 'a key of x-asf.models.tiers, in ceilings.models; "" refused'),
  r('workerDefaults.harness.reasoningLevel', 'not supported by the harness route'),
  e('workerDefaults.harness.auth', '{source: environment} or {source: secret, secretName} (use: model)'),
  e('workerDefaults.harness.auth.source', 'environment (the seat route) or secret'),
  e('workerDefaults.harness.auth.secretName', 'bound on the host with use: model (§7.3)'),
  e('workerDefaults.runner', 'names the one runner file'),
  e('workerDefaults.secrets[]', 'the sorted set of secret names behind every App.credentials entry'),
  rs('workerDefaults.mcpServers', 'no MCP servers in runs'),
  rs('scorerDefaults', 'scorers are not supported in profile 1'),
  e('blueprint.worker', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.start.to', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.start.to[].stage', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.start.to[].when', 'an asf: key of the closed list (§6.4)'),
  i('blueprint.stages.*.displayName'),
  i('blueprint.stages.*.description'),
  i('blueprint.stages.*.inputs', 'documentation only; typed engine records carry data (§6.9)'),
  i('blueprint.stages.*.outputs', 'documentation only; typed engine records carry data (§6.9)'),
  e('blueprint.stages.*.worker', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.prompt', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.prompt.file', 'a lock-listed stages/<name>.md'),
  e('blueprint.stages.*.to', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.to[].stage', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.to[].when', 'an asf: key of the closed list (§6.4)'),
  e('blueprint.stages.*.start.to', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.start.to[].stage', 'structurally equal to the vendored fragments (§6.4)'),
  e('blueprint.stages.*.start.to[].when', 'an asf: key of the closed list (§6.4)'),
  e('blueprint.stages.*.gates.*.when', 'an asf: key of the closed list (§6.4)'),
  i('blueprint.stages.*.gates.*.prompt'),
  i('blueprint.stages.*.gates.*.outputs'),
];

// ---- workers/<w>/worker.md ----
const workerRows: ProfileRow[] = [
  i('description'),
  e('workerRole', 'as vendored'),
  r('spawnableBy[]', 'OFS forbids it beside a blueprint'),
  r('model', NO_OVERRIDES),
  rs('harness', NO_OVERRIDES),
  r('runner', NO_OVERRIDES),
  r('secrets[]', NO_OVERRIDES),
  rs('mcpServers', NO_OVERRIDES),
  rs('requiredRepos', NO_OVERRIDES),
  rs('networkPolicy', 'the networkPolicy chain stops at factory.yaml in profile 1'),
];

// ---- automations/<a>/automation.md ----
const automationRows: ProfileRow[] = [
  i('displayName'),
  e('enabled', 'only on scan and ask automations (automation-enabled-unsupported)'),
  r('worker', 'profile 1 targets stages only (§6.4 entry stages)'),
  e('stage', 'by lane kind (§6.6)'),
  r('model', NO_OVERRIDES),
  rs('harness', NO_OVERRIDES),
  r('runner', NO_OVERRIDES),
  r('secrets[]', NO_OVERRIDES),
  rs('mcpServers', NO_OVERRIDES),
  rs('requiredRepos', NO_OVERRIDES),
  e('triggers[].provider', 'the trigger vocabulary (§6.6); exactly one trigger'),
  e('triggers[].event', 'the trigger vocabulary (§6.6)'),
  e('triggers[].filter', 'plain lists only; apps must exist (§6.6)'),
  e('triggers[].schedule.name', 'the automation name (§6.6)'),
  e('triggers[].schedule.cron', '5 fields, UTC, at most once an hour (§6.6)'),
];

// ---- runners/<r>.yaml ----
const TOOLCHAINS = 'toolchains come from App.toolchains';
const runnerRows: ProfileRow[] = [
  i('description'),
  e('platform.os', 'linux'),
  i('platform.arch'),
  e('platform.linux.dockerImage', 'asf-local-vm (local) or <templateId>@<templateDigest> (cloud); never pulled'),
  r('platform.linux.registryCredentialSecretName', TOOLCHAINS),
  rs('platform.mac', TOOLCHAINS),
  rs('instanceShape', TOOLCHAINS),
  rs('setupCommands', TOOLCHAINS),
  rs('capabilities', TOOLCHAINS),
];

// ---- webhooks/<h>.yaml (§6.6) ----
const webhookRows: ProfileRow[] = [
  e('authMode', 'token or signature; url-token → webhook-auth-unsupported'),
  e('signatureScheme', 'asf-alert-hmac-sha256 or github-hmac-sha256'),
  e('secretName', 'bound on the host with use: hook'),
  e('deliveryIdHeader', 'a header token that bears no credential'),
  e('enabled', 'as is'),
];

const UNSUPPORTED = 'unsupported-in-profile';

// ---- x-asf blocks (§6.3) ----
const policy = (leaf: string, rule = VERBATIM): ProfileRow => e(`policy.${leaf}`, rule);
/** Sign in with GitHub (§5.5): GitHub's roles replace the levels; read only while `access.fromGitHub` is off. */
const LEVELS_REMOVED = 'removed: read while access.fromGitHub is off; refused with it (guardrail.levels-removed)';
/** An area's own teams were never read (the legacy tree refuses them too), so a restriction there would do nothing. */
const AREA_TEAMS =
  "nothing reads an area's own teams, so they would restrict nobody: delete the field; maxTier: full-review puts the area's paths under full review, and GitHub's repo roles and CODEOWNERS decide who may act on them";
const factoryXAsfRows: ProfileRow[] = [
  e('profile', 'const 1'),
  e('packs.*.git', 'passes packs.allow; agrees with the lock'),
  e('packs.*.ref', 'a tag or a full SHA; agrees with the lock'),
  e('packs.*.path', 'agrees with the lock'),
  e('skills[]', 'attachable skill refs (§6.7)'),
  e('models.provider', VERBATIM),
  e('models.tiers.*', 'write-once per tier'),
  e('models.prices.*.input', VERBATIM),
  e('models.prices.*.output', VERBATIM),
  e('models.prices.*.cacheRead', VERBATIM),
  e('models.prices.*.cacheWrite', VERBATIM),
  e('models.prices.*.maxCallUsd', VERBATIM),
  e('models.monthlyBudgetUsd', VERBATIM),
  e('models.seat.extraUsageOffConfirmedAt', 'an attestation; never a TypedEdit', { ps: true }),
  e('nextRunner.harness.type', 'replay only'),
  e('nextRunner.harness.version', 'replay only'),
  e('nextRunner.model', 'replay only'),
  e('nextRunner.sandbox.isolation', 'replay only'),
  e('nextRunner.sandbox.egress', 'replay only'),
  e('nextRunner.sandbox.allowHosts[]', 'replay only'),
  e('nextRunner.limits.maxTurns', 'replay only'),
  e('nextRunner.limits.maxBudgetUsd', 'replay only'),
  e('nextRunner.limits.timeoutMinutes', 'replay only'),
  policy('levels.ship[]', LEVELS_REMOVED),
  policy('levels.build[]', LEVELS_REMOVED),
  policy('levels.propose[]', LEVELS_REMOVED),
  policy('areas[].apps[]'),
  policy('areas[].paths[]'),
  r('policy.areas[].ship[]', AREA_TEAMS),
  r('policy.areas[].build[]', AREA_TEAMS),
  policy('areas[].maxTier'),
  policy('mergeTiers.autoMerge.apps[]'),
  policy('mergeTiers.autoMerge.paths[]'),
  policy('mergeTiers.autoMerge.maxLines'),
  policy('mergeTiers.autoMerge.require[]'),
  policy('mergeTiers.autoMerge.mode'),
  policy('mergeTiers.approveMerge.maxLines'),
  policy('mergeTiers.approveMerge.require[]'),
  policy('ceilings.tools[]'),
  policy('ceilings.models[]'),
  policy('ceilings.egress'),
  policy('ceilings.allowHosts[]'),
  policy('ceilings.maxTurns'),
  policy('ceilings.maxBudgetUsd'),
  policy('ceilings.timeoutMinutes'),
  policy('ceilings.maxOpenPRs'),
  policy('ceilings.maxRaisedPerDay'),
  policy('ceilings.maxOpenRaised'),
  policy('ceilings.isolation'),
  policy('ceilings.alerts.perRuleHour', 'bounds every webhook x-asf.caps; min combine (§6.6, S5)'),
  policy('ceilings.alerts.perHour', 'bounds every webhook x-asf.caps; min combine (§6.6, S5)'),
  policy('ceilings.alerts.perDay', 'bounds every webhook x-asf.caps; min combine (§6.6, S5)'),
  policy('dataBoundaries.deny[]'),
  policy('dataBoundaries.history'),
  policy('onboarding.secretScan.*.fixtures[]'),
  i('policy.onboarding.secretScan.*.reason', 'shown in the onboarding report'),
  policy('ciRunners.*.labels[]'),
  i('policy.ciRunners.*.reason', 'shown by factory explain'),
  policy('autoAccept[].app'),
  policy('autoAccept[].routes[]'),
  policy('autoAccept[].requesters[]'),
  policy('autoAccept[].expires'),
  policy('autoAccept[].kinds[]'),
  policy('autoAccept[].maxRisk'),
  policy('acceptFromTracker'),
  policy('decisionDoors[]', 'verbatim (§5.2 every other spec field); includes cli'),
  policy('fixSteps'),
  policy('conflictSteps'),
  policy('followUpOnExhausted'),
  policy('reviewAgent.fixOn[]'),
  policy('packs.allow[]'),
  policy('learn'),
  policy('context.autoMerge'),
  policy('remoteMcp.text'),
  policy('remoteMcp.write'),
  policy(
    'access.fromGitHub',
    'the control repo only (packs cannot govern); true: GitHub repo roles decide, never with levels; absent or false: today (sign-in §5.5)',
  ),
  policy('access.remoteDecisions', 'the control repo only; absent or false: remote reads only (operate PRD §4.6)'),
  policy('autopilot'),
  policy('autoMergeMaxRisk'),
  e('deployment', 'unvalidated until the code-half schema (WP6a); its leaves: deployment.schema.json'),
  e('operations.paused', 'at apply (§7.4)'),
  i('operations.pauseReason', 'shown in status'),
  e('operations.pausedApps[]', 'existing apps; at apply (§7.4)'),
  e('operations.dailyRunCap', '0–1000; at apply'),
  e('operations.liveSteps', '1–4, above 1 in local mode only; at the next start'),
  e('operations.sessionPollSeconds', '30–3600; at the next start'),
];

const repositoryXAsfRows: ProfileRow[] = [
  e('apps.*.path', VERBATIM),
  e('apps.*.maxParallelRuns', VERBATIM),
  e('apps.*.skills[]', 'attachable skill refs (§6.7)'),
  e('apps.*.tracker', VERBATIM),
  i('apps.*.display.color', "the app's colour in the doors; text for people, it decides nothing"),
  i('apps.*.display.name', "the app's name in the doors, masked when served; text for people, it decides nothing"),
  e('apps.*.related[]', 'listed apps, never the app itself, each once; two-way in meaning'),
  e('apps.*.toolchains.node', VERBATIM),
  e('apps.*.toolchains.rust', VERBATIM),
  e('apps.*.toolchains.rustComponents[]', VERBATIM),
  e('apps.*.toolchains.packages[]', VERBATIM),
  e('apps.*.toolchains.postgres', VERBATIM),
  e('apps.*.triggers[]', 'the run-time gate (§6.6)'),
  e('apps.*.readers[]', VERBATIM),
  e('apps.*.credentials[]', 'run-credential names of x-asf.deployment.credentials'),
  e('apps.*.reviews', VERBATIM),
  e('apps.*.untested', 'onboarding level 1: no auto-accept, no auto-merge for the app'),
];

// ---- x-asf.deployment (leaves of @asf/api CodeDeploySchema; §7.1 says where each field lives) ----
const HOST = 'a binding or trust anchor: host.yaml (§7.1), never code';
const SECRET = 'a secret value: a host secret binding (§7.3), never code';
const deploymentRows: ProfileRow[] = [
  e('mode', 'matches the host capability (§7.1 row 10)', { ps: true }),
  e('clientWork', 'local mode needs false (§7.1 row 10)', { ps: true }),
  // WP2c: §7.1 rows 10 and 35 put these service.yaml top-level keys in code under x-asf.deployment.
  e('environment', 'the deployment environment (§7.1 row 10)', { ps: true }),
  e('spikeS3.settingsMayLoadMidRun', 'the .claude/** byte-compare defence switch (§7.1 row 35)', { ps: true }),
  rs('sandbox', 'runner x-asf.sandbox (settings), host.yaml e2bUrl and a use: sandbox binding (§7.1 row 11)'),
  e('proxy', 'only envoyDigest is code (§7.1 row 12)'),
  e('proxy.envoyDigest', 'a sha256 pin (§7.1 row 12)', { ps: true }),
  r('proxy.envoyBin', HOST),
  r('proxy.listenHost', HOST),
  r('proxy.seatPort', HOST),
  r('proxy.envoyUser.uid', HOST),
  r('proxy.envoyUser.gid', HOST),
  r('proxy.runRoot', HOST),
  rs('seatBox', HOST),
  e(
    'modelKey.secretRef',
    'the name the key route matches on, not a value; the key file is a use: model binding (§7.1 row 16)',
  ),
  e(
    'openrouterKey.secretRef',
    'the name route openrouter matches on, not a value; the key file is a use: model binding (§7.1 row 16)',
  ),
  e('modelAccount.spendLimitUsd', 'an attestation (§7.1 row 15)', { ps: true }),
  e('modelAccount.tierUsd', 'an attestation (§7.1 row 15)', { ps: true }),
  e('modelAccount.checkedOn', 'an attestation (§7.1 row 15)', { ps: true }),
  e('modelAccount.dedicated', 'an attestation (§7.1 row 15)', { ps: true }),
  rs('harness', 'workerDefaults.harness.x-asf.digests (§7.1 row 17)'),
  e('meter.usage.*', '§7.1 row 15', { ps: true }),
  e('openrouter', 'checked by route-key; upstream inside host trust.modelUpstreams (§7.1 row 15)', { ps: true }),
  r('organisation', 'a trust anchor: host.yaml organisation (§7.1 row 14)'),
  e('credentials[].name', 'run entries only, verbatim (§7.1 row 18)'),
  e('credentials[].kind', 'absent or run: service secrets are host bindings (§7.1 row 18)'),
  e('credentials[].host', 'in the binding hosts (§7.3)'),
  e('credentials[].methods[]', VERBATIM),
  e('credentials[].pathPrefixes[]', VERBATIM),
  e('credentials[].header', VERBATIM),
  e('credentials[].owner', VERBATIM),
  e('credentials[].rotatesOn', VERBATIM),
  e('credentials[].production', 'false'),
  e('credentials[].secret', 'a host binding with use: run whose hosts list the entry host (§7.1 row 18, §7.3)'),
  r('credentials[].file', 'replaced by secret: <NAME>, a host binding with use: run (§7.1 row 18)'),
  r('credentials[].clientId', 'service-secret entries are host bindings (§7.1 row 18)'),
  e('dump.adapter', '§7.1 row 19', { ps: true }),
  e('dump.bucket', 'inside host trust.dumpSinks', { ps: true }),
  e('dump.prefix', '§7.1 row 19', { ps: true }),
  e('dump.region', '§7.1 row 19', { ps: true }),
  e('dump.endpoint', 'inside host trust.dumpSinks', { ps: true }),
  e('dump.recipients[]', 'inside host trust.dumpSinks', { ps: true }),
  e('dump.at', '§7.1 row 19', { ps: true }),
  e('pages.ours.url', 'inside host trust.pageOrigins', { ps: true }),
  r('pages.ours.file', SECRET),
  e('pages.client.url', 'inside host trust.pageOrigins', { ps: true }),
  r('pages.client.file', SECRET),
  e('tracker.adapter', VERBATIM),
  e('tracker.repo.owner', VERBATIM),
  e('tracker.repo.name', VERBATIM),
  e('tracker.label', VERBATIM),
  e('tracker.keyPrefix', VERBATIM),
  e('tracker.updates', VERBATIM),
  rs('listen', HOST),
  e('channel', 'the release channel'),
  e('image.repository', 'inside host trust.imageRepositories', { ps: true }),
  e('image.digest', 'the promoted digest', { ps: true }),
  rs('hooks', 'webhooks/<name>.yaml, host bindings and host.yaml hooks.listen (§7.1 row 26)'),
  e('depWatch.hourUtc', VERBATIM),
  e('depWatch.osv', VERBATIM),
  e('depWatch.privatePrefixes[]', VERBATIM),
  e('depWatch.scannerDigest', 'a sha256 pin', { ps: true }),
  e('accept.url', 'served only if its binding exists (§6.6)'),
  e('accept.oauthClient', 'a registry name; served only if bound (§6.6)'),
  r('accept.listen.host', HOST),
  r('accept.listen.port', HOST),
  rs('schedules', 'schedule.cron of the scan automations (§7.1 row 29)'),
  rs('ask', 'automations/ask, enabled (§7.1 row 30)'),
  e('redactor.kind', '§7.1 row 31'),
  r('redactor.url', 'the Presidio URL is host redactor.url (§7.1 row 31)'),
  r('redactor.anonymizerUrl', 'a local service URL: host.yaml (§7.1 row 31)'),
  e('redactor.fields.*.entities[]', '§7.1 row 31'),
  e('redactor.fields.*.language', '§7.1 row 31'),
  e('redactor.fields.*.scoreThreshold', '§7.1 row 31'),
  e('redactor.maxChars', '§7.1 row 31'),
  e('redactor.timeoutMs', '§7.1 row 31'),
  rs('chat', 'integrations[type=slack].x-asf.door (§7.1 row 24)'),
];

export const PROFILE_TABLE: ProfileTable = {
  'factory.schema.json': {
    rows: factoryRows,
    attach: {
      'x-asf': 'factory.x-asf.schema.json',
      'repositories[].x-asf': 'repository.x-asf.schema.json',
      'networkPolicy.x-asf': 'network.x-asf.schema.json',
      'integrations[].x-asf': 'integration.x-asf.schema.json',
      'workerDefaults.x-asf': 'worker-defaults.x-asf.schema.json',
      'workerDefaults.harness.x-asf': 'harness.x-asf.schema.json',
      'blueprint.stages.*.x-asf': 'stage.x-asf.schema.json',
    },
    aliases: { 'blueprint.stages.*.stages': 'blueprint.stages' },
  },
  'worker.schema.json': { rows: workerRows, attach: { 'x-asf': 'worker.x-asf.schema.json' } },
  'automation.schema.json': { rows: automationRows, attach: { 'x-asf': 'automation.x-asf.schema.json' } },
  'runner.schema.json': { rows: runnerRows, attach: { 'x-asf': 'runner.x-asf.schema.json' } },
  'webhook.schema.json': { rows: webhookRows, attach: { 'x-asf': 'webhook.x-asf.schema.json' } },
  'scorer.schema.json': { rows: [rs('', UNSUPPORTED)] },
  'benchmark-suite.schema.json': { rows: [rs('', UNSUPPORTED)] },
  'benchmark-task.schema.json': { rows: [rs('', UNSUPPORTED)] },
  'factory.x-asf.schema.json': { rows: factoryXAsfRows, attach: { deployment: 'deployment.schema.json' } },
  'repository.x-asf.schema.json': { rows: repositoryXAsfRows },
  'harness.x-asf.schema.json': {
    rows: [e('version', 'an exact harness version', { ps: true }), e('digests.*', 'inv-66 start check', { ps: true })],
  },
  'worker-defaults.x-asf.schema.json': {
    rows: [
      e('limits.maxTurns', 'as legacy runner limits; ≤ ceilings'),
      e('limits.maxBudgetUsd', 'as legacy runner limits; ≤ ceilings'),
      e('limits.timeoutMinutes', 'as legacy runner limits; ≤ ceilings'),
    ],
  },
  'network.x-asf.schema.json': { rows: [e('packageMirrors', 'adds the bound mirrors to platform egress (§5.6)')] },
  'integration.x-asf.schema.json': {
    rows: [
      e('history', 'the chat history switch'),
      e('door.kind', 'slack'),
      e('door.workspace', 'verbatim from DeployConfig.chat'),
      e('door.install.oauthClient', 'a registry name; bound with use: slack-*'),
      e('door.install.botToken', 'a registry name; bound with use: slack-*'),
      e('door.install.appToken', 'a registry name; bound with use: slack-*'),
      e('door.channels[]', 'verbatim from DeployConfig.chat'),
    ],
  },
  'worker.x-asf.schema.json': {
    rows: [
      e('pack', 'vendored'),
      e('agentRef', 'present exactly for workers with an agent ref today'),
      e('tools[]', '⊆ ceilings.tools'),
    ],
  },
  'stage.x-asf.schema.json': { rows: [e('compose[]', 'equal to the vendored fragment (§6.5)')] },
  'automation.x-asf.schema.json': {
    rows: [e('lane', 'request, session, ask or scan (§6.6)'), e('maxOpenPRs', 'the review budget')],
  },
  'runner.x-asf.schema.json': {
    rows: [
      e('isolation', '≥ ceilings.isolation'),
      e('sandbox.adapter', 'the settings half of DeployConfig.sandbox', { ps: true }),
      e('sandbox.templateId', 'the settings half of DeployConfig.sandbox', { ps: true }),
      e('sandbox.templateDigest', 'the settings half of DeployConfig.sandbox', { ps: true }),
      e('sandbox.maxConcurrent', 'the settings half of DeployConfig.sandbox', { ps: true }),
      e('sandbox.mirrors[]', 'the settings half of DeployConfig.sandbox', { ps: true }),
    ],
  },
  'webhook.x-asf.schema.json': {
    rows: [
      e('kind', 'github or alert'),
      e('app', 'an existing app with alert in App.triggers'),
      e('lane', 'a scan automation'),
      e('caps.perRuleHour', 'bounded by HOOK_ALERT_CAPS'),
      e('caps.perHour', 'bounded by HOOK_ALERT_CAPS'),
      e('caps.perDay', 'bounded by HOOK_ALERT_CAPS'),
      e('fields.*.kind', 'bounded by ALERT_FIELDS_MAX'),
      e('fields.*.required', 'bounded by ALERT_FIELDS_MAX'),
      e('maxBodyBytes', '@asf/webhooks LIMITS'),
      e('perHour', '@asf/webhooks LIMITS'),
      e('windowSeconds', '@asf/webhooks LIMITS'),
      e('replayRetentionHours', '@asf/webhooks LIMITS'),
    ],
  },
  'deployment.schema.json': { rows: deploymentRows },
};

// ---- classification ----

function startsWith(path: SchemaPath, prefix: SchemaPath): boolean {
  return prefix.length <= path.length && prefix.every((s, k) => path[k] === s);
}

interface Indexed {
  readonly exact: Map<string, ProfileRow>;
  readonly subtrees: { path: SchemaPath; row: ProfileRow }[];
  /** Every row, attachment and alias path, parsed: what the document knows exists. */
  readonly known: SchemaPath[];
  readonly rows: { path: SchemaPath; row: ProfileRow }[];
}

const indexCache = new WeakMap<ProfileDoc, Indexed>();

function indexOf(doc: ProfileDoc): Indexed {
  const hit = indexCache.get(doc);
  if (hit) return hit;
  const exact = new Map<string, ProfileRow>();
  const subtrees: Indexed['subtrees'] = [];
  const rows: Indexed['rows'] = [];
  for (const row of doc.rows) {
    exact.set(row.path, row);
    rows.push({ path: parsePath(row.path), row });
    if (row.subtree) subtrees.push({ path: parsePath(row.path), row });
  }
  const known = [
    ...rows.map((x) => x.path),
    ...Object.keys(doc.attach ?? {}).map(parsePath),
    ...Object.keys(doc.aliases ?? {}).map(parsePath),
  ];
  const ix = { exact, subtrees, known, rows };
  indexCache.set(doc, ix);
  return ix;
}

export interface Classification {
  readonly class: ProfileClass;
  /** The row that decided it; absent when the leaf has no row (then it is refused). */
  readonly row?: ProfileRow;
  /** True when no row covers the leaf: refused by P3, never by a row. */
  readonly unclassified: boolean;
}

/** Classifies one schema leaf. A leaf with no row, and no refused subtree above it, is refused (P3). */
export function classify(docId: ProfileDocId, path: string, table: ProfileTable = PROFILE_TABLE): Classification {
  const ix = indexOf(table[docId]);
  const row = ix.exact.get(path);
  if (row) return { class: row.class, row, unclassified: false };
  const segs = parsePath(path);
  const sub = ix.subtrees.find((s) => startsWith(segs, s.path));
  if (sub) return { class: 'refused', row: sub.row, unclassified: false };
  return { class: 'refused', unclassified: true };
}

// ---- A2: checking a document against the table ----

const FOREIGN_FIX = 'remove it: profile 1 accepts no x- key but x-asf';
const REFUSED_FIX = 'remove it';

interface WalkState {
  readonly table: ProfileTable;
  readonly file: string;
  readonly out: FactoryDiagnostic[];
}

/** An own entry of a plain-object map: a document key such as `constructor` never reaches a built-in. */
function own<V>(map: Readonly<Record<string, V>> | undefined, key: string): V | undefined {
  return map !== undefined && Object.hasOwn(map, key) ? map[key] : undefined;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function display(prefix: string, path: SchemaPath): string {
  const p = formatPath(path);
  if (prefix === '') return p === '' ? '(root)' : p;
  return p === '' ? prefix : `${prefix}.${p}`;
}

function refuse(st: WalkState, prefix: string, path: SchemaPath, c: Classification): void {
  const where = display(prefix, path);
  const why = c.unclassified ? 'has no row in the profile table (unclassified leaves are refused)' : c.row?.rule;
  st.out.push(
    diag('unsupported-in-profile', st.file, `${where} is not supported in ASF profile 1: ${why}`, REFUSED_FIX, {
      path: where,
    }),
  );
}

/** A container with no members (`{}`, `[]`, or `null` where an object may be null). */
function checkContainer(st: WalkState, docId: ProfileDocId, prefix: string, path: SchemaPath): void {
  const ix = indexOf(st.table[docId]);
  const here = formatPath(path);
  const c = classify(docId, here, st.table);
  if (!c.unclassified) {
    if (c.class === 'refused') refuse(st, prefix, path, c);
    return;
  }
  const below = ix.rows.filter((x) => x.path.length > path.length && startsWith(x.path, path));
  if (below.length === 0) refuse(st, prefix, path, c);
  else if (below.every((x) => x.row.class === 'refused'))
    refuse(st, prefix, path, { class: 'refused', row: below[0]?.row, unclassified: false });
}

function visit(st: WalkState, docId: ProfileDocId, prefix: string, path: SchemaPath, value: unknown): void {
  const doc = st.table[docId];
  const ix = indexOf(doc);
  const here = formatPath(path);
  // A refused subtree is reported once, at its root.
  const sub = ix.subtrees.find((s) => formatPath(s.path) === here);
  if (sub) {
    refuse(st, prefix, path, { class: 'refused', row: sub.row, unclassified: false });
    return;
  }
  // An opaque leaf (`triggers[].filter`, `openrouter`): its row decides the whole value.
  const own = ix.exact.get(here);
  if (own && !ix.known.some((p) => p.length > path.length && startsWith(p, path))) {
    if (own.class === 'refused') refuse(st, prefix, path, { class: 'refused', row: own, unclassified: false });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) checkContainer(st, docId, prefix, path);
    for (const item of value) visit(st, docId, prefix, [...path, '[]'], item);
    return;
  }
  if (isObj(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) checkContainer(st, docId, prefix, path);
    for (const k of keys) visitKey(st, docId, prefix, path, k, value[k]);
    return;
  }
  // A scalar or null. An inner path holding null (`networkPolicy: null`) is a container with no members.
  const c = classify(docId, here, st.table);
  if (c.unclassified && ix.known.some((p) => p.length > path.length && startsWith(p, path))) {
    checkContainer(st, docId, prefix, path);
    return;
  }
  if (c.class === 'refused') refuse(st, prefix, path, c);
}

function visitKey(
  st: WalkState,
  docId: ProfileDocId,
  prefix: string,
  path: SchemaPath,
  key: string,
  value: unknown,
): void {
  const doc = st.table[docId];
  const ix = indexOf(doc);
  let next: SchemaPath = [...path, key];
  const attached = own(doc.attach, formatPath(next));
  if (attached) {
    visit(st, attached, display(prefix, next), [], value);
    return;
  }
  const isProperty = ix.known.some((p) => startsWith(p, next));
  if (!isProperty) {
    const asMap: SchemaPath = [...path, '*'];
    if (ix.known.some((p) => startsWith(p, asMap))) {
      next = asMap;
    } else if (key.startsWith('x-')) {
      const where = display(prefix, [...path, key]);
      st.out.push(
        diag(
          'foreign-extension',
          st.file,
          `${where}: the extension key ${key} is refused in ASF profile 1`,
          FOREIGN_FIX,
          {
            path: where,
          },
        ),
      );
      return;
    } else {
      refuse(st, prefix, [...path, key], { class: 'refused', unclassified: true });
      return;
    }
  }
  const alias = own(doc.aliases, formatPath(next));
  if (alias !== undefined) next = parsePath(alias);
  visit(st, docId, prefix, next, value);
}

/**
 * A2: classifies every leaf present in one parsed document (`factory.yaml`, a worker's frontmatter,
 * …) and reports each refused or unclassified leaf (`unsupported-in-profile`) and each `x-` key that
 * is not an `x-asf` attachment point (`foreign-extension`). Values are not checked here.
 */
export function checkProfile(
  docId: ProfileDocId,
  value: unknown,
  file: string,
  table: ProfileTable = PROFILE_TABLE,
): FactoryDiagnostic[] {
  const st: WalkState = { table, file, out: [] };
  visit(st, docId, '', [], value);
  return st.out;
}
