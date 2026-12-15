// plan-ofs WP2c (§5, §7.1, §11.1 steps 3–5): the pure legacy → OFS converter, host split included.
//
// Input: the parsed legacy `.factory/` documents (factory.yaml, policies/local.yaml, models.yaml),
// the other `.factory/` files as text, and the raw parsed host files (`service.yaml`, the Slack
// door's `slack.yaml`) plus setup's state answers. Output: the OFS tree as documents (no YAML text:
// `@asf/factory` uses no YAML library; the CLI writes the files), the `host.yaml` document, the
// secret moves the writer must do, and notes. It never reads a file and never sees a secret value:
// `slack.yaml`'s inline tokens are named by their key only (a `secretMove`), never copied.
//
// It works on the raw (unparsed) host file, so an absent key stays absent and no default is baked
// into code or host (the merge at start applies the same defaults as `loadServiceConfig`). Every
// legacy key has a row below; a key without one refuses the conversion, never a silent drop.
//
// What it does not write yet: workers, stage files, the blueprint and lock v2 (WP3–WP5 vendor
// them from the pinned packs). The scan-lane agent → entry-stage names come from §6.4's draft and
// are provisional until WP3 makes the blueprint true.
import {
  FIXED_SECRET_NAMES,
  hookSecretName,
  runCredentialSecretName,
  SERVICE_SECRET_USE,
  type SecretUse,
  serviceSecretName,
} from './secret-names.js';

type Obj = Record<string, unknown>;

/** The legacy control repo's `.factory/` documents, parsed (`@asf/spec` validated them). */
export interface LegacyTree {
  factory: unknown;
  policy: unknown;
  models: unknown;
  /** Every other file under `.factory/`, by path relative to `.factory/`, as text. */
  files?: Readonly<Record<string, string>>;
}

/** The legacy host files, raw (as YAML parsed them, before any schema default). */
export interface LegacyHost {
  /** `~/.config/asf/service.yaml` (or an instance's, or `/etc/asf/service.yaml`). */
  service: unknown;
  /** The Slack DM door's `slack.yaml`, when present. Its tokens are never copied. */
  slack?: unknown;
  /** Where `slack.yaml` is, for the secret moves (default `~/.config/asf/slack.yaml`). */
  slackPath?: string;
  /** Setup's state answers (`~/.config/asf/setup/<key>`): the key names only are used. */
  setupState?: Readonly<Record<string, string>>;
}

export interface ConvertOptions {
  /** The control repo (CLI `--control-repo`, else the git remote `origin`; §5.9). */
  controlRepo: { owner: string; name: string };
}

/** One OFS markdown resource: frontmatter and raw body. */
export interface OfsMarkdown {
  frontmatter: Obj;
  body: string;
}

/** The OFS tree as documents, paths relative to `.factory/`. */
export interface OfsTreeDocs {
  /** `factory.yaml`. */
  factory: Obj;
  /** `automations/<name>/automation.md`. */
  automations: Record<string, OfsMarkdown>;
  /** `runners/<name>.yaml`. */
  runners: Record<string, Obj>;
  /** `webhooks/<name>.yaml`. */
  webhooks: Record<string, Obj>;
  /** Other files moved verbatim (local skills, onboarding reports), text by path. */
  files: Record<string, string>;
}

/** A secret value the writer moves from a file that holds it inline into its binding's own file. */
export interface SecretMove {
  binding: string;
  from: { file: string; key: string };
  to: string;
}

/** What happens to one setup state key (§7.1 row 39). */
export interface SetupStateRow {
  key: string;
  /** `binding`: still a binding answer; `code`: setup writes it into the init PR (WP8b), WP9 deletes it. */
  becomes: 'binding' | 'code';
  destination: string;
}

export interface ConvertResult {
  tree: OfsTreeDocs;
  /** `host.yaml` (§7.2): bindings, trust anchors, `trust.*` and secret bindings. */
  host: Obj;
  secretMoves: SecretMove[];
  /** Legacy `.factory/` files the written tree replaces (deleted by `--write`). */
  removed: string[];
  setupState: SetupStateRow[];
  /** Plain-text facts for the migration report (no values of secret-bearing fields). */
  notes: string[];
}

export interface ConvertProblem {
  /** Where: `service.yaml:deploy.ask.model`, `factory.yaml:spec.lanes.x`, … */
  at: string;
  message: string;
}

/** The legacy input has something the OFS tree cannot carry without changing behaviour. */
export class ConvertError extends Error {
  override readonly name = 'ConvertError';
  constructor(readonly problems: readonly ConvertProblem[]) {
    super(`cannot convert: ${problems.map((p) => `${p.at}: ${p.message}`).join('; ')}`);
  }
}

// ---- fixed names ----

/** The one runner file (§6.2: exactly one, the one `workerDefaults.runner` names). */
export const RUNNER_NAME = 'sandbox';
/** The runner's identity string in local mode (§6.2, §6.9: never pulled). */
export const LOCAL_VM_IMAGE = 'asf-local-vm';
/** The request automation's name (§6.6: exactly one, named `development`). */
export const REQUEST_AUTOMATION = 'development';
/** The Ask module's automation (§7.1 row 30). */
export const ASK_AUTOMATION = 'ask';
/** A disabled schedule automation's cron: never fires (§5.1). */
export const NEVER_CRON = '0 0 1 1 *';

/**
 * §6.4 (draft, provisional until WP3): the entry stage a scan lane's agent runs as. An agent
 * without a row refuses the conversion.
 */
export const SCAN_AGENT_STAGES: Readonly<Record<string, string>> = {
  'security:scanner': 'scan-scanner',
  'security:log-triage': 'scan-log-triage',
  'security:script-triage': 'scan-script-triage',
  'core:curator': 'context-review',
};

/** §5.4: built-in pack aliases a local skill name may not start with (`<alias>-`). */
const BUILT_IN_PACKS = ['core', 'security', 'new-product', 'visual'];

/** §6.6: `signatureScheme` per legacy hook source kind (with `auth: hmac`). */
const SIGNATURE_SCHEMES: Readonly<Record<string, string>> = {
  alert: 'asf-alert-hmac-sha256',
  github: 'github-hmac-sha256',
};

// ---- small helpers ----

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o: Obj, k: string): boolean => Object.hasOwn(o, k);
const objOf = (v: unknown): Obj => (isObj(v) ? v : {});
const clone = <T>(v: T): T => structuredClone(v);

/** `o` with the listed keys removed (undefined-valued keys too). */
function without(o: Obj, keys: readonly string[]): Obj {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => !keys.includes(k) && v !== undefined));
}

/** Sets `o[k] = v` unless `v` is undefined. */
function put(o: Obj, k: string, v: unknown): void {
  if (v !== undefined) o[k] = v;
}

const GITHUB_REPO =
  /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

function repoOfUrl(url: string): { owner: string; name: string } | null {
  const m = GITHUB_REPO.exec(url);
  return m ? { owner: m[1] as string, name: m[2] as string } : null;
}

/** The origin of an https URL (`trust.pageOrigins`). */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

class Problems {
  readonly list: ConvertProblem[] = [];
  add(at: string, message: string): void {
    this.list.push({ at, message });
  }
}

// ---- the host split table (§7.1): every top-level service.yaml key and every deploy key ----

/** Where each top-level `service.yaml` key goes. `special` keys are handled by name below. */
const SERVICE_KEYS: Readonly<Record<string, string>> = {
  controlRepo: 'host controlRepo (T, row 32)',
  owner: 'host owner (T, row 32)',
  githubApp: 'host githubApp (B, row 33); privateKeyPath → binding GITHUB_APP_PRIVATE_KEY',
  identityApp: 'host identityApp (B, row 33)',
  workerId: 'host workerId (B, row 33)',
  postgres: 'host postgres (B, row 36)',
  ports: 'host ports (B, row 36)',
  harnessBinaryPath: 'host harnessBinaryPath (B, row 36)',
  mirrorRoot: 'host mirrorRoot (B, row 36)',
  packCacheDir: 'host packCacheDir (B, row 36)',
  vm: 'host vm (B, rows 7–8)',
  oauth: 'host oauth (T, row 34)',
  apiTokenPath: 'binding ASF_DOOR_CLI_TOKEN (row 36)',
  slackApiTokenPath: 'binding ASF_DOOR_SLACK_TOKEN (row 36)',
  slackTeamApiTokenPath: 'binding ASF_DOOR_SLACK_TEAM_TOKEN (row 36)',
  consoleApiTokenPath: 'binding ASF_DOOR_CONSOLE_TOKEN (row 36, asked)',
  dailyRunCap: 'x-asf.operations.dailyRunCap (row 3)',
  run: 'x-asf.operations.liveSteps (row 6)',
  sessionPollSeconds: 'x-asf.operations.sessionPollSeconds (row 9)',
  environment: 'x-asf.deployment.environment (row 10)',
  extraUsageOffConfirmedAt: 'x-asf.models.seat.extraUsageOffConfirmedAt (row 37)',
  spikeS3: 'settingsMayLoadMidRun → x-asf.deployment.spikeS3 (row 35); mcpAuthMode → host oauth.mode (row 34)',
  deploy: 'split per key (rows 10–31)',
};

const DEPLOY_KEYS: Readonly<Record<string, string>> = {
  mode: 'x-asf.deployment.mode (row 10)',
  clientWork: 'x-asf.deployment.clientWork (row 10)',
  sandbox: 'runner x-asf.sandbox + host sandbox.e2bUrl + binding E2B_API_KEY (row 11)',
  proxy: 'host proxy + x-asf.deployment.proxy.envoyDigest (row 12)',
  seatBox: 'host seatBox (row 13)',
  organisation: 'host organisation (T, row 14)',
  modelAccount: 'x-asf.deployment.modelAccount (row 15)',
  meter: 'x-asf.deployment.meter (row 15)',
  openrouter: 'x-asf.deployment.openrouter (row 15)',
  modelKey: 'binding ANTHROPIC_API_KEY (row 16)',
  openrouterKey: 'binding OPENROUTER_API_KEY (row 16)',
  harness: 'workerDefaults.harness.x-asf.digests (row 17)',
  credentials: 'run entries → x-asf.deployment.credentials; service secrets → host bindings (row 18)',
  dump: 'x-asf.deployment.dump + host trust.dumpSinks (row 19)',
  pages: 'x-asf.deployment.pages + host trust.pageOrigins (row 20)',
  tracker: 'x-asf.deployment.tracker (row 21)',
  listen: 'host listen (row 22)',
  channel: 'x-asf.deployment.channel (row 23)',
  chat: 'integrations[type=slack].x-asf.door (row 24)',
  image: 'x-asf.deployment.image + host trust.imageRepositories (row 25)',
  hooks: 'webhooks/<name>.yaml + bindings + host hooks.listen (row 26)',
  depWatch: 'x-asf.deployment.depWatch (row 27)',
  accept: 'x-asf.deployment.accept + host accept.listen (row 28)',
  schedules: 'the scan automations’ schedule.cron (row 29)',
  ask: 'automations/ask (row 30)',
  redactor: 'x-asf.deployment.redactor + host redactor.{url,anonymizerUrl} (row 31)',
};

/** §7.1 row 39: setup's state keys that become code (setup writes them into the init PR). */
const SETUP_KEYS_TO_CODE: Readonly<Record<string, string>> = {
  'daily-run-cap': 'x-asf.operations.dailyRunCap',
  'vm-slots': 'x-asf.operations.liveSteps (the slot VMs stay host vm.slots)',
  'pack-url': 'x-asf.packs.core.git',
  'pack-ref': 'x-asf.packs.core.ref',
  'pack-path': 'x-asf.packs.core.path',
  'model-id': 'x-asf.models.tiers',
  'claude-version': 'workerDefaults.harness.x-asf.version',
  'mcp-auth-mode': 'host oauth.mode',
  'extra-usage-off': 'x-asf.models.seat.extraUsageOffConfirmedAt',
};

// ---- the converter ----

interface Lane {
  triggers?: string[];
  agent?: string;
  intake?: string;
  maxOpenPRs?: number;
}

type LaneKind = 'request' | 'session' | 'schedule' | 'alert' | 'other';

function laneKind(l: Lane): LaneKind {
  const t = l.triggers ?? [];
  if (t.length !== 1) return 'other';
  const k = t[0];
  return k === 'request' || k === 'session' || k === 'schedule' || k === 'alert' ? k : 'other';
}

interface Binding {
  file?: string;
  use: SecretUse;
  hosts?: string[];
  secretRef?: string;
  registry?: Obj;
}

/** Converts a validated legacy tree and its host files into an OFS tree and `host.yaml`. Pure. */
export function convertLegacy(tree: LegacyTree, host: LegacyHost, opts: ConvertOptions): ConvertResult {
  const problems = new Problems();
  const notes: string[] = [];
  const secrets: Record<string, Binding> = {};
  const secretMoves: SecretMove[] = [];
  const bind = (name: string, b: Binding): void => {
    if (Object.hasOwn(secrets, name)) {
      problems.add(`host.yaml:secrets.${name}`, 'two legacy secrets derive the same binding name; rename one');
      return;
    }
    secrets[name] = Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) as unknown as Binding;
  };

  const factoryDoc = objOf(tree.factory);
  const spec = objOf(factoryDoc.spec);
  const policySpec = objOf(objOf(tree.policy).spec);
  const models = objOf(tree.models);
  const service = objOf(host.service);
  const deploy = objOf(service.deploy);
  const files = tree.files ?? {};

  for (const k of Object.keys(service)) {
    if (!has(SERVICE_KEYS, k)) problems.add(`service.yaml:${k}`, 'no §7.1 row for this key');
  }
  if (has(service, 'telemetry')) {
    problems.add('service.yaml:telemetry', 'refused in the file today (env only, row 38)');
  }
  for (const k of Object.keys(deploy)) {
    if (!has(DEPLOY_KEYS, k)) problems.add(`service.yaml:deploy.${k}`, 'no §7.1 row for this key');
  }

  const mode = deploy.mode;
  const local = mode === 'local';

  // ---- the credential registry (row 18) ----
  const registry = Array.isArray(deploy.credentials) ? (deploy.credentials as Obj[]) : [];
  const byName = new Map(registry.map((c) => [String(c.name), c]));
  const runCredentials: Obj[] = [];
  const hookSources = Array.isArray(objOf(deploy.hooks).sources) ? (objOf(deploy.hooks).sources as Obj[]) : [];
  const hookSecretNames = new Set(hookSources.map((s) => String(s.secret)));
  for (const c of registry) {
    const name = String(c.name);
    const kind = c.kind;
    if (kind === undefined || kind === 'run') {
      const secret = runCredentialSecretName(name);
      // Verbatim, with `file` replaced by `secret` in the same place.
      const entry: Obj = {};
      for (const [k, v] of Object.entries(c)) {
        if (k === 'file') entry.secret = secret;
        else entry[k] = clone(v);
      }
      runCredentials.push(entry);
      bind(secret, { file: c.file as string, use: 'run', hosts: [String(c.host)] });
      continue;
    }
    const use = SERVICE_SECRET_USE[String(kind)];
    if (use === undefined) {
      problems.add(`service.yaml:deploy.credentials.${name}`, `unknown registry kind ${String(kind)}`);
      continue;
    }
    // A hook secret named by a source is bound under the source's name (below).
    if (kind === 'hook-secret' && hookSecretNames.has(name)) continue;
    bind(serviceSecretName(name), { file: c.file as string, use, registry: without(c, ['file']) });
  }

  // ---- packs, policies, runners ----
  const packAliases = Object.keys(objOf(spec.packs));
  const policies = Array.isArray(spec.policies) ? (spec.policies as string[]) : [];
  for (const ref of policies) {
    if (ref.includes(':')) {
      problems.add(`factory.yaml:spec.policies`, `pack policy ${ref}: pack policies are abolished (§8.5)`);
    }
  }
  const runners = objOf(spec.runners);
  const runner = objOf(runners.default);
  for (const r of Object.keys(runners)) {
    if (r !== 'default' && r !== 'next') problems.add(`factory.yaml:spec.runners.${r}`, 'only default and next');
  }
  const sandbox = objOf(runner.sandbox);

  // ---- models (§5.5) ----
  const plan = models.plan;
  const provider = models.provider;
  let auth: Obj;
  if (plan === 'seat') {
    auth = { source: 'environment' };
  } else if (plan === 'api') {
    const fixed = provider === 'openrouter' ? FIXED_SECRET_NAMES.openrouterKey : FIXED_SECRET_NAMES.modelKey;
    auth = { source: 'secret', secretName: fixed.name };
  } else {
    problems.add('models.yaml:plan', `plan ${String(plan)}: only seat and api derive a harness auth (§5.5)`);
    auth = { source: 'environment' };
  }
  for (const [key, fixed] of [
    ['modelKey', FIXED_SECRET_NAMES.modelKey],
    ['openrouterKey', FIXED_SECRET_NAMES.openrouterKey],
  ] as const) {
    const k = deploy[key];
    if (isObj(k)) bind(fixed.name, { file: k.file as string, use: 'model', secretRef: k.secretRef as string });
  }

  // ---- apps → repositories (§5.1, §5.2) ----
  const apps = objOf(spec.apps);
  const policyApps = objOf(policySpec.apps);
  const repositories: Obj[] = [];
  const repoIndex = new Map<string, Obj>();
  const control = opts.controlRepo;
  const appCredentialSecrets = new Set<string>();
  for (const [app, raw] of Object.entries(apps)) {
    const a = objOf(raw);
    const repoValue = String(a.repo);
    const repo = repoValue === '.' ? control : repoOfUrl(repoValue);
    if (!repo) {
      problems.add(`factory.yaml:spec.apps.${app}.repo`, 'not a GitHub repo');
      continue;
    }
    if (has(a, 'environment')) problems.add(`factory.yaml:spec.apps.${app}.environment`, 'refused (as today)');
    const key = `${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}`;
    let entry = repoIndex.get(key);
    if (!entry) {
      entry = { owner: repo.owner, name: repo.name, 'x-asf': { apps: {} } };
      repoIndex.set(key, entry);
      repositories.push(entry);
    }
    const out: Obj = {};
    for (const f of ['path', 'maxParallelRuns', 'skills', 'tracker', 'toolchains']) put(out, f, clone(a[f]));
    const gate = objOf(policyApps[app]);
    for (const f of ['triggers', 'readers', 'credentials', 'reviews']) put(out, f, clone(gate[f]));
    for (const c of Array.isArray(gate.credentials) ? (gate.credentials as string[]) : []) {
      const reg = byName.get(c);
      if (reg && (reg.kind === undefined || reg.kind === 'run')) appCredentialSecrets.add(runCredentialSecretName(c));
    }
    (objOf(entry['x-asf']).apps as Obj)[app] = out;
  }
  for (const app of Object.keys(policyApps)) {
    if (!has(apps, app)) problems.add(`policies/local.yaml:spec.apps.${app}`, 'an app factory.yaml does not declare');
  }

  // ---- networkPolicy (§5.6) ----
  const egress = (sandbox.egress as string | undefined) ?? 'package-mirrors';
  const allowHosts = Array.isArray(sandbox.allowHosts) ? clone(sandbox.allowHosts as string[]) : undefined;
  let networkPolicy: Obj | null;
  if (egress === 'open') networkPolicy = null;
  else if (egress === 'none') networkPolicy = allowHosts ? { allowedHosts: allowHosts } : {};
  else networkPolicy = { allowedHosts: allowHosts ?? [], 'x-asf': { packageMirrors: true } };
  if (egress === 'open' && allowHosts) notes.push('egress open: allowHosts dropped (open allows every host, §5.6)');

  // ---- automations (§5.1, §6.6) ----
  const automations: Record<string, OfsMarkdown> = {};
  const schedules = objOf(deploy.schedules);
  const usedSchedules = new Set<string>();
  const lanes = objOf(spec.lanes);
  for (const [name, raw] of Object.entries(lanes)) {
    const lane = raw as Lane;
    const kind = laneKind(lane);
    const xasf = (laneKey: string): Obj => {
      const x: Obj = { lane: laneKey };
      put(x, 'maxOpenPRs', lane.maxOpenPRs);
      return x;
    };
    if (kind === 'request') {
      if (name !== REQUEST_AUTOMATION)
        problems.add(`factory.yaml:spec.lanes.${name}`, 'the request lane is development');
      automations[REQUEST_AUTOMATION] = {
        frontmatter: {
          triggers: [{ provider: 'asf', event: 'request_received' }],
          stage: 'triage',
          'x-asf': xasf('request'),
        },
        body: '',
      };
    } else if (kind === 'session') {
      automations[name] = {
        frontmatter: {
          triggers: [{ provider: 'asf', event: 'session_started' }],
          stage: 'session',
          'x-asf': xasf('session'),
        },
        body: '',
      };
    } else if (kind === 'schedule' || kind === 'alert') {
      const stage = SCAN_AGENT_STAGES[String(lane.agent)];
      if (!stage) {
        problems.add(`factory.yaml:spec.lanes.${name}.agent`, `no entry stage for agent ${String(lane.agent)}`);
        continue;
      }
      const fm: Obj = {};
      if (kind === 'schedule') {
        const cron = schedules[name];
        if (typeof cron === 'string') usedSchedules.add(name);
        else fm.enabled = false;
        fm.triggers = [
          {
            provider: 'schedule',
            event: 'cron_fired',
            schedule: { name, cron: typeof cron === 'string' ? cron : NEVER_CRON },
          },
        ];
      } else {
        const sources = hookSources.filter((s) => s.lane === name).map((s) => String(s.name));
        if (sources.length === 0) fm.enabled = false;
        fm.triggers = [{ provider: 'webhook', event: 'received', filter: { webhooks: sources } }];
      }
      fm.stage = stage;
      fm['x-asf'] = xasf('scan');
      automations[name] = { frontmatter: fm, body: '' };
    } else {
      problems.add(`factory.yaml:spec.lanes.${name}`, 'a lane of no known kind');
    }
  }
  for (const s of Object.keys(schedules)) {
    if (!usedSchedules.has(s)) {
      problems.add(`service.yaml:deploy.schedules.${s}`, 'names no schedule lane: the OFS tree cannot keep it');
    }
  }
  if (has(deploy, 'ask')) {
    const ask = deploy.ask;
    if (has(automations, ASK_AUTOMATION)) {
      problems.add('factory.yaml:spec.lanes.ask', `a lane named ${ASK_AUTOMATION} collides with the Ask automation`);
    } else if (ask === false || (isObj(ask) && Object.keys(ask).length === 0)) {
      const fm: Obj = {};
      if (ask === false) fm.enabled = false;
      fm.triggers = [{ provider: 'asf', event: 'question_asked' }];
      fm.stage = 'ask';
      fm['x-asf'] = { lane: 'ask' };
      automations[ASK_AUTOMATION] = { frontmatter: fm, body: '' };
    } else {
      problems.add('service.yaml:deploy.ask.model', 'not read since v1.x; remove it before migrating');
    }
  }

  // ---- webhooks (§6.6, row 26) ----
  const webhooks: Record<string, Obj> = {};
  for (const s of hookSources) {
    const name = String(s.name);
    const auth = (s.auth as string | undefined) ?? 'hmac';
    const w: Obj = {};
    if (auth === 'token') w.authMode = 'token';
    else {
      w.authMode = 'signature';
      w.signatureScheme = SIGNATURE_SCHEMES[String(s.kind)];
    }
    const secret = hookSecretName(name);
    w.secretName = secret;
    if (s.auth === 'hmac') notes.push(`hook source ${name}: explicit auth: hmac is the default (authMode: signature)`);
    w['x-asf'] = without(clone(s), ['name', 'secret', 'auth']);
    webhooks[name] = w;
    const reg = byName.get(String(s.secret));
    if (!reg) problems.add(`service.yaml:deploy.hooks.sources.${name}.secret`, 'names no registry entry');
    else bind(secret, { file: reg.file as string, use: 'hook', registry: without(reg, ['file']) });
  }

  // ---- the runner (rows 10, 11) ----
  const sb = deploy.sandbox;
  const runnerDoc: Obj = {
    platform: {
      os: 'linux',
      linux: {
        dockerImage: !local && isObj(sb) ? `${String(sb.templateId)}@${String(sb.templateDigest)}` : LOCAL_VM_IMAGE,
      },
    },
  };
  const runnerXAsf: Obj = {};
  put(runnerXAsf, 'isolation', sandbox.isolation);
  if (isObj(sb)) {
    runnerXAsf.sandbox = without(clone(sb), ['e2bUrl', 'apiKeyPath']);
    if (typeof sb.apiKeyPath === 'string') {
      bind(FIXED_SECRET_NAMES.e2bApiKey.name, { file: sb.apiKeyPath, use: 'sandbox' });
    }
  } else if (!local && has(deploy, 'sandbox')) {
    notes.push('deploy.sandbox is null in a cloud install: the runner names the local VM until a sandbox is set');
  }
  if (Object.keys(runnerXAsf).length > 0) runnerDoc['x-asf'] = runnerXAsf;

  // ---- workerDefaults ----
  const harness = objOf(runner.harness);
  const harnessXAsf: Obj = { version: harness.version };
  const digests = objOf(deploy.harness).digests;
  if (digests !== undefined) harnessXAsf.digests = clone(digests);
  const workerDefaults: Obj = {
    harness: { type: harness.type, model: runner.model, auth, 'x-asf': harnessXAsf },
    runner: RUNNER_NAME,
  };
  if (appCredentialSecrets.size > 0) workerDefaults.secrets = [...appCredentialSecrets].sort();
  if (runner.limits !== undefined) workerDefaults['x-asf'] = { limits: clone(runner.limits) };

  // ---- integrations (rows 24, 40; §5.1 spec.chat) ----
  const slackX: Obj = {};
  if (isObj(spec.chat)) slackX.history = spec.chat.history ?? false;
  if (isObj(deploy.chat)) slackX.door = clone(deploy.chat);
  const integrations = Object.keys(slackX).length > 0 ? [{ type: 'slack', 'x-asf': slackX }] : undefined;

  // ---- x-asf.deployment (rows 10–31) ----
  const deployment: Obj = {};
  put(deployment, 'mode', deploy.mode);
  put(deployment, 'clientWork', deploy.clientWork);
  put(deployment, 'environment', service.environment);
  if (isObj(deploy.proxy)) deployment.proxy = { envoyDigest: deploy.proxy.envoyDigest };
  for (const k of ['modelAccount', 'meter', 'openrouter']) put(deployment, k, clone(deploy[k]));
  if (has(deploy, 'credentials')) deployment.credentials = runCredentials;
  put(deployment, 'dump', clone(deploy.dump));
  if (isObj(deploy.pages)) {
    const pages: Obj = {};
    for (const side of ['ours', 'client'] as const) {
      const p = objOf(deploy.pages[side]);
      const out: Obj = { url: p.url };
      if (typeof p.file === 'string') {
        const fixed = side === 'ours' ? FIXED_SECRET_NAMES.pagesOurs : FIXED_SECRET_NAMES.pagesClient;
        out.secret = fixed.name;
        bind(fixed.name, { file: p.file, use: fixed.use });
      }
      pages[side] = out;
    }
    deployment.pages = pages;
  }
  for (const k of ['tracker', 'channel', 'image', 'depWatch']) put(deployment, k, clone(deploy[k]));
  if (isObj(deploy.accept)) deployment.accept = without(clone(deploy.accept), ['listen']);
  if (isObj(deploy.redactor)) deployment.redactor = without(clone(deploy.redactor), ['url', 'anonymizerUrl']);
  const spike = objOf(service.spikeS3);
  if (has(spike, 'settingsMayLoadMidRun')) deployment.spikeS3 = { settingsMayLoadMidRun: spike.settingsMayLoadMidRun };

  // ---- x-asf.operations (rows 3, 6, 9) ----
  const operations: Obj = {};
  put(operations, 'dailyRunCap', service.dailyRunCap);
  const run = objOf(service.run);
  if (has(service, 'run')) {
    for (const k of Object.keys(run)) {
      if (k !== 'maxLiveSteps') problems.add(`service.yaml:run.${k}`, 'no §7.1 row for this key');
    }
    put(operations, 'liveSteps', run.maxLiveSteps);
    if (!has(run, 'maxLiveSteps')) notes.push('run: {} is the default (one live step); nothing to move');
  }
  put(operations, 'sessionPollSeconds', service.sessionPollSeconds);

  // ---- x-asf.models (§5.5, row 37) ----
  const xModels: Obj = { provider: models.provider, tiers: clone(models.tiers) };
  put(xModels, 'prices', clone(models.prices));
  put(xModels, 'monthlyBudgetUsd', models.monthlyBudgetUsd);
  if (has(service, 'extraUsageOffConfirmedAt')) {
    xModels.seat = { extraUsageOffConfirmedAt: service.extraUsageOffConfirmedAt };
  }
  for (const k of Object.keys(models)) {
    if (!['provider', 'plan', 'tiers', 'prices', 'monthlyBudgetUsd'].includes(k)) {
      problems.add(`models.yaml:${k}`, 'no home in x-asf.models');
    }
  }

  // ---- factory.yaml ----
  const xAsf: Obj = { profile: 1 };
  put(xAsf, 'packs', clone(spec.packs));
  put(xAsf, 'skills', clone(spec.skills));
  xAsf.models = xModels;
  put(xAsf, 'nextRunner', clone(runners.next));
  const policyOut = without(clone(policySpec), ['apps']);
  if (Object.keys(policyOut).length > 0) xAsf.policy = policyOut;
  if (Object.keys(deployment).length > 0) xAsf.deployment = deployment;
  if (Object.keys(operations).length > 0) xAsf.operations = operations;

  // The secret catalogue: every name the tree references (§6.2 `secrets`).
  const catalogue = new Set<string>(appCredentialSecrets);
  if (auth.source === 'secret') catalogue.add(String(auth.secretName));
  for (const w of Object.values(webhooks)) catalogue.add(String(w.secretName));
  for (const c of runCredentials) catalogue.add(String(c.secret));
  const pagesOut = objOf(deployment.pages);
  for (const side of ['ours', 'client']) {
    const s = objOf(pagesOut[side]).secret;
    if (typeof s === 'string') catalogue.add(s);
  }

  const factory: Obj = {
    schemaVersion: '0.1',
    name: objOf(factoryDoc.metadata).name,
    codeForges: ['github'],
  };
  if (repositories.length > 0) factory.repositories = repositories;
  if (catalogue.size > 0) factory.secrets = [...catalogue].sort();
  factory.networkPolicy = networkPolicy;
  if (integrations) factory.integrations = integrations;
  factory.workerDefaults = workerDefaults;
  factory['x-asf'] = xAsf;

  // ---- other .factory files ----
  const outFiles: Record<string, string> = {};
  const removed = ['factory.yaml', 'policies/local.yaml', 'models.yaml'];
  for (const [path, text] of Object.entries(files)) {
    const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(path);
    const report = /^onboarding\/([^/]+)\/onboarding-report\.md$/.exec(path);
    if (skill) {
      const name = skill[1] as string;
      const reserved = [...new Set([...packAliases, ...BUILT_IN_PACKS])].find((a) => name.startsWith(`${a}-`));
      if (reserved)
        problems.add(`.factory/${path}`, `reserved-skill-prefix: a local skill may not start with ${reserved}-`);
      outFiles[path] = text;
    } else if (report) {
      outFiles[`x-asf/onboarding/${report[1] as string}/report.md`] = text;
      removed.push(path);
    } else if (path === 'factory.lock') {
      removed.push(path);
      notes.push('factory.lock (v1) is replaced by lock v2, written when the packs are vendored (WP5)');
    } else if (path === 'README.md') {
      outFiles[path] = text;
    } else {
      problems.add(`.factory/${path}`, 'a file the OFS tree has no place for');
    }
  }

  // ---- host.yaml (§7.2) ----
  const hostDoc: Obj = {};
  for (const k of ['controlRepo', 'owner']) put(hostDoc, k, clone(service[k]));
  put(hostDoc, 'organisation', deploy.organisation);
  if (isObj(service.oauth)) {
    const oauth = clone(service.oauth);
    if (!has(oauth, 'mode') && has(spike, 'mcpAuthMode')) oauth.mode = spike.mcpAuthMode;
    hostDoc.oauth = oauth;
  } else if (has(spike, 'mcpAuthMode')) {
    notes.push('spikeS3.mcpAuthMode without oauth: the MCP door is off, so the mode is not kept');
  }
  if (isObj(service.githubApp)) {
    hostDoc.githubApp = without(clone(service.githubApp), ['privateKeyPath']);
    const p = service.githubApp.privateKeyPath;
    if (typeof p === 'string') bind(FIXED_SECRET_NAMES.githubAppPrivateKey.name, { file: p, use: 'github-app' });
  }
  for (const k of [
    'identityApp',
    'workerId',
    'postgres',
    'ports',
    'harnessBinaryPath',
    'mirrorRoot',
    'packCacheDir',
    'vm',
  ]) {
    put(hostDoc, k, clone(service[k]));
  }
  put(hostDoc, 'seatBox', clone(deploy.seatBox));
  if (isObj(deploy.proxy)) hostDoc.proxy = without(clone(deploy.proxy), ['envoyDigest']);
  else if (has(deploy, 'proxy')) hostDoc.proxy = deploy.proxy;
  if (isObj(sb) && has(sb, 'e2bUrl')) hostDoc.sandbox = { e2bUrl: sb.e2bUrl };
  else if (has(deploy, 'sandbox') && sb === null && !local) hostDoc.sandbox = null;
  put(hostDoc, 'listen', clone(deploy.listen));
  if (isObj(deploy.hooks)) hostDoc.hooks = { listen: clone(deploy.hooks.listen) };
  if (isObj(deploy.accept) && has(deploy.accept, 'listen')) hostDoc.accept = { listen: clone(deploy.accept.listen) };
  if (isObj(deploy.redactor)) {
    const r: Obj = {};
    put(r, 'url', deploy.redactor.url);
    put(r, 'anonymizerUrl', deploy.redactor.anonymizerUrl);
    hostDoc.redactor = r;
  }
  for (const [key, fixed] of [
    ['apiTokenPath', FIXED_SECRET_NAMES.apiTokenPath],
    ['slackApiTokenPath', FIXED_SECRET_NAMES.slackApiTokenPath],
    ['slackTeamApiTokenPath', FIXED_SECRET_NAMES.slackTeamApiTokenPath],
    ['consoleApiTokenPath', FIXED_SECRET_NAMES.consoleApiTokenPath],
  ] as const) {
    const p = service[key];
    if (typeof p === 'string') bind(fixed.name, { file: p, use: fixed.use });
  }

  // slack.yaml (row 40): workspace and user → host; the inline tokens → their own files.
  if (isObj(host.slack)) {
    const slackPath = host.slackPath ?? '~/.config/asf/slack.yaml';
    // The token files go beside slack.yaml (an instance's own folder for a named instance).
    const keysDir = `${slackPath.slice(0, Math.max(slackPath.lastIndexOf('/'), 0)) || '.'}/keys`;
    const s = host.slack;
    const slack: Obj = {};
    for (const k of ['workspaceId', 'userId', 'acceptUrl']) put(slack, k, s[k]);
    hostDoc.slack = slack;
    for (const [key, fixed, to] of [
      ['botToken', FIXED_SECRET_NAMES.slackDoorBot, `${keysDir}/slack-door-bot`],
      ['appToken', FIXED_SECRET_NAMES.slackDoorApp, `${keysDir}/slack-door-app`],
    ] as const) {
      if (!has(s, key)) continue;
      bind(fixed.name, { file: to, use: fixed.use });
      secretMoves.push({ binding: fixed.name, from: { file: slackPath, key }, to });
    }
    for (const k of Object.keys(s)) {
      if (!['workspaceId', 'userId', 'acceptUrl', 'botToken', 'appToken'].includes(k)) {
        problems.add(`slack.yaml:${k}`, 'no §7.1 row for this key');
      }
    }
  }

  // trust.* (§7.2), seeded from the values the host has now (§11.1 step 4).
  const trust: Obj = {};
  if (isObj(deploy.dump)) {
    const d = deploy.dump;
    const sink: Obj = { bucket: d.bucket, region: d.region };
    put(sink, 'endpoint', d.endpoint);
    sink.recipients = clone(d.recipients);
    trust.dumpSinks = [sink];
  }
  if (isObj(deploy.pages)) {
    const origins = (['ours', 'client'] as const).map((side) => originOf(String(objOf(objOf(deploy.pages)[side]).url)));
    trust.pageOrigins = [...new Set(origins)];
  }
  if (isObj(deploy.image)) trust.imageRepositories = [deploy.image.repository];
  if (isObj(deploy.openrouter) && isObj(deploy.openrouter.upstream)) {
    trust.modelUpstreams = [deploy.openrouter.upstream.slug];
  }
  if (Object.keys(trust).length > 0) hostDoc.trust = trust;
  if (Object.keys(secrets).length > 0) {
    hostDoc.secrets = Object.fromEntries(Object.entries(secrets).sort(([a], [b]) => a.localeCompare(b)));
  }

  // ---- setup state (row 39) ----
  const setupState: SetupStateRow[] = Object.keys(host.setupState ?? {})
    .sort()
    .map((key) =>
      has(SETUP_KEYS_TO_CODE, key)
        ? { key, becomes: 'code' as const, destination: SETUP_KEYS_TO_CODE[key] as string }
        : { key, becomes: 'binding' as const, destination: 'kept: a binding answer' },
    );

  if (problems.list.length > 0) throw new ConvertError(problems.list);
  return {
    tree: { factory, automations, runners: { [RUNNER_NAME]: runnerDoc }, webhooks, files: outFiles },
    host: hostDoc,
    secretMoves,
    removed: removed.sort(),
    setupState,
    notes,
  };
}
