// plan-ofs WP2b: the one seam between an OFS tree and the code copied from the legacy reader. It reads
// a tree `@asf/ofs` loaded (O1-O5 passed) and the x-asf blocks (A1 checked them) into the shapes the
// copied guardrails, combine and effective code read, so their rules stay as they were. Pure, and
// total on a schema-valid tree: what it cannot find is `null` or absent, never a throw; the layers
// that need a value report its absence (fromOfs builds only from a tree the guardrails accepted).
//
// The mapping is plan-ofs §5 (each rule names its row):
// - policy (§5.2): `x-asf.policy` verbatim, plus `apps.<app>` gates lifted from every
//   `repositories[].x-asf.apps.<app>.{triggers, readers, credentials, reviews}`;
// - default runner (§5.1): `workerDefaults.harness` (type, model, `x-asf.version`) and
//   `workerDefaults.x-asf.limits`; the next runner is `x-asf.nextRunner` verbatim;
// - sandbox (§5.6, inverted): `networkPolicy` → egress and allowHosts, runner `x-asf.isolation`;
// - model map (§5.5): `x-asf.models`, with `plan` derived from `workerDefaults.harness.auth.source`;
// - lanes (§5.1, §6.6): automations by `x-asf.lane` and trigger.
import type { EgressLevel, IsolationLevel, Prices, Repo } from '@asf/api';
import type { OfsDoc, OfsTree } from '@asf/ofs';
import type { AsfPolicySpec } from './combine/table.js';

type Rec = Readonly<Record<string, unknown>>;

function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function rec(v: unknown): Rec {
  return isRec(v) ? v : {};
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}
function strs(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...(v as string[])] : undefined;
}
function num(v: unknown): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

/** The legacy Runner sandbox block (`spec.runners.*.sandbox`), as the copied sandbox.ts reads it. */
export interface RunnerSandbox {
  isolation?: IsolationLevel;
  egress?: EgressLevel;
  allowHosts?: string[];
}

export interface RunnerLimits {
  maxTurns?: number;
  maxBudgetUsd?: number;
  timeoutMinutes?: number;
}

/** A runner as the legacy guardrails and effective code read it (the legacy `Runner` shape). */
export interface ViewRunner {
  harness: { type: string; version: string };
  model: string;
  sandbox?: RunnerSandbox;
  limits?: RunnerLimits;
}

/** `x-asf.models` (legacy `models.yaml` minus `plan`, plus the PS `seat` block). */
export interface XAsfModels {
  provider: string;
  tiers: Record<string, string>;
  prices?: Prices;
  monthlyBudgetUsd?: number;
  seat?: { extraUsageOffConfirmedAt?: string };
}

/** One app: `repositories[i].x-asf.apps.<name>`. */
export interface ViewApp {
  name: string;
  /** The repository entry holding it (`repositories[repoIndex]`). */
  repoIndex: number;
  repo: Repo;
  /** The App block verbatim (legacy factory app fields + legacy policy app gate fields). */
  fields: Rec;
}

/** The legacy lane kinds an automation stands for (§6.6). */
export type ViewLaneKind = 'request' | 'session' | 'ask' | 'schedule' | 'alert' | 'other';

export interface ViewAutomation {
  name: string;
  doc: OfsDoc;
  kind: ViewLaneKind;
  enabled: boolean;
  maxOpenPRs?: number;
  stage?: string;
  /** The one trigger (profile 1 allows exactly one). */
  trigger: { provider?: string; event?: string; filter?: Rec; schedule?: { name?: string; cron?: string } } | null;
}

export interface ViewWebhook {
  name: string;
  doc: OfsDoc;
  enabled: boolean;
  authMode?: string;
  signatureScheme?: string;
  secretName?: string;
  /** The x-asf block verbatim (§6.6): kind, app, lane, caps, fields, maxBodyBytes, perHour, … */
  xasf: Rec;
}

/** The loaded tree, read once. */
export interface AsfView {
  readonly tree: OfsTree;
  readonly factory: OfsDoc;
  readonly f: Rec;
  /** F `x-asf`. */
  readonly xa: Rec;
  readonly apps: readonly ViewApp[];
  readonly automations: readonly ViewAutomation[];
  readonly webhooks: readonly ViewWebhook[];
}

/** Builds the view of a loaded tree; null when it has no `factory.yaml`. */
export function viewOf(tree: OfsTree): AsfView | null {
  const factory = tree.factory;
  if (!factory) return null;
  const f = factory.value;
  const apps: ViewApp[] = [];
  const repos = Array.isArray(f.repositories) ? f.repositories : [];
  repos.forEach((r, repoIndex) => {
    const owner = str(rec(r).owner) ?? '';
    const name = str(rec(r).name) ?? '';
    for (const [app, fields] of Object.entries(rec(rec(rec(r)['x-asf']).apps))) {
      apps.push({ name: app, repoIndex, repo: { owner, name }, fields: rec(fields) });
    }
  });
  const automations = [...tree.automations.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, doc]) => automationOf(name, doc));
  const webhooks = [...tree.webhooks.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, doc]): ViewWebhook => {
      const v = doc.value;
      return {
        name,
        doc,
        enabled: v.enabled !== false,
        ...(str(v.authMode) !== undefined ? { authMode: str(v.authMode) } : {}),
        ...(str(v.signatureScheme) !== undefined ? { signatureScheme: str(v.signatureScheme) } : {}),
        ...(str(v.secretName) !== undefined ? { secretName: str(v.secretName) } : {}),
        xasf: rec(v['x-asf']),
      };
    });
  return { tree, factory, f, xa: rec(f['x-asf']), apps, automations, webhooks };
}

function automationOf(name: string, doc: OfsDoc): ViewAutomation {
  const v = doc.value;
  const xa = rec(v['x-asf']);
  const t = Array.isArray(v.triggers) && v.triggers.length > 0 ? rec(v.triggers[0]) : null;
  const trigger = t
    ? {
        ...(str(t.provider) !== undefined ? { provider: str(t.provider) } : {}),
        ...(str(t.event) !== undefined ? { event: str(t.event) } : {}),
        ...(isRec(t.filter) ? { filter: t.filter } : {}),
        ...(isRec(t.schedule)
          ? {
              schedule: {
                ...(str(t.schedule.name) !== undefined ? { name: str(t.schedule.name) } : {}),
                ...(str(t.schedule.cron) !== undefined ? { cron: str(t.schedule.cron) } : {}),
              },
            }
          : {}),
      }
    : null;
  return {
    name,
    doc,
    kind: laneKindOf(str(xa.lane), trigger),
    enabled: v.enabled !== false,
    ...(num(xa.maxOpenPRs) !== undefined ? { maxOpenPRs: num(xa.maxOpenPRs) } : {}),
    ...(str(v.stage) !== undefined ? { stage: str(v.stage) } : {}),
    trigger,
  };
}

/** §6.6: the lane an automation stands for, from `x-asf.lane` and its trigger. */
export function laneKindOf(
  lane: string | undefined,
  trigger: { provider?: string; event?: string } | null,
): ViewLaneKind {
  const key = `${trigger?.provider ?? ''}/${trigger?.event ?? ''}`;
  if (lane === 'request' && key === 'asf/request_received') return 'request';
  if (lane === 'session' && key === 'asf/session_started') return 'session';
  if (lane === 'ask' && key === 'asf/question_asked') return 'ask';
  if (lane === 'scan' && key === 'schedule/cron_fired') return 'schedule';
  if (lane === 'scan' && key === 'webhook/received') return 'alert';
  return 'other';
}

// ---- the default runner (§5.1) ----

const WD = 'workerDefaults';

/** `workerDefaults.harness`, or an empty record. */
function harnessOf(v: AsfView): Rec {
  return rec(rec(v.f[WD]).harness);
}

/** The runner file `workerDefaults.runner` names (profile 1 has exactly one), or null. */
export function runnerDocOf(v: AsfView): { name: string; doc: OfsDoc } | null {
  const name = str(rec(v.f[WD]).runner);
  const doc = name === undefined ? undefined : v.tree.runners.get(name);
  return name !== undefined && doc ? { name, doc } : null;
}

/**
 * §5.6, inverted: the legacy sandbox block of the default runner. `networkPolicy: null` is `open`;
 * `x-asf.packageMirrors: true` is `package-mirrors`; otherwise `none`. `allowedHosts` is the
 * legacy `allowHosts` (an empty list and an unset one read the same: no host). Isolation is the
 * runner's `x-asf.isolation` (unset: the legacy default `vm`, applied by sandbox.ts).
 */
export function defaultSandboxOf(v: AsfView): RunnerSandbox {
  const out: RunnerSandbox = {};
  const isolation = str(rec(rec(runnerDocOf(v)?.doc.value)['x-asf']).isolation);
  if (isolation !== undefined) out.isolation = isolation as IsolationLevel;
  const np = v.f.networkPolicy;
  if (np === null) {
    out.egress = 'open';
    return out;
  }
  const policy = rec(np);
  out.egress = rec(policy['x-asf']).packageMirrors === true ? 'package-mirrors' : 'none';
  const hosts = strs(policy.allowedHosts);
  if (hosts !== undefined && hosts.length > 0) out.allowHosts = hosts;
  return out;
}

/** True when `factory.yaml` has the key `networkPolicy` (it may be `null`): §5.6, S6. */
export function hasNetworkPolicy(v: AsfView): boolean {
  return Object.hasOwn(v.f, 'networkPolicy');
}

/** The default runner in the legacy `Runner` shape (§5.1). */
export function defaultRunnerOf(v: AsfView): ViewRunner {
  const h = harnessOf(v);
  const limits = rec(rec(rec(v.f[WD])['x-asf']).limits);
  return {
    harness: { type: str(h.type) ?? '', version: str(rec(h['x-asf']).version) ?? '' },
    model: str(h.model) ?? '',
    sandbox: defaultSandboxOf(v),
    ...(Object.keys(limits).length > 0 ? { limits: limits as RunnerLimits } : {}),
  };
}

/** `x-asf.nextRunner` verbatim (the legacy `runners.next`, replay only), or null. */
export function nextRunnerOf(v: AsfView): ViewRunner | null {
  const n = v.xa.nextRunner;
  return isRec(n) ? (n as unknown as ViewRunner) : null;
}

/** The runners the guardrails hold to the ceilings, with the place each is written. */
export function runnersOf(v: AsfView): { name: string; runner: ViewRunner }[] {
  const next = nextRunnerOf(v);
  return [{ name: 'default', runner: defaultRunnerOf(v) }, ...(next ? [{ name: 'next', runner: next }] : [])];
}

// ---- the model map (§5.5) ----

/** `x-asf.models`, or null when the tree has none. */
export function modelsOf(v: AsfView): XAsfModels | null {
  const m = v.xa.models;
  return isRec(m) ? (m as unknown as XAsfModels) : null;
}

/**
 * §5.5: the legacy `plan`, derived from `workerDefaults.harness.auth.source`: `environment` (the
 * seat proxy supplies credentials) is `seat`, `secret` is `api`. Null when no auth is written: no
 * plan is guessed (§5.9), and the guardrails refuse it.
 */
export function modelPlanOf(v: AsfView): 'seat' | 'api' | null {
  const source = str(rec(harnessOf(v).auth).source);
  if (source === 'environment') return 'seat';
  if (source === 'secret') return 'api';
  return null;
}

// ---- governance (§5.2) ----

/** The App gate fields that move into the policy's `apps.<app>` (§5.2). */
const GATE_KEYS = ['triggers', 'readers', 'credentials', 'reviews', 'untested'] as const;

/**
 * §5.2: the one governance block as a legacy `PolicySpec`: `x-asf.policy` verbatim, with
 * `apps.<app>` holding each App's gate fields (an app with none still has an entry: it is gated,
 * and reads `DEFAULT_APP_TRIGGERS`).
 */
export function policySpecOf(v: AsfView): AsfPolicySpec {
  const policy = structuredClone(rec(v.xa.policy)) as AsfPolicySpec;
  if (v.apps.length === 0) return policy;
  const gates: NonNullable<AsfPolicySpec['apps']> = {};
  for (const app of v.apps) {
    const gate: Record<string, unknown> = {};
    for (const k of GATE_KEYS) if (app.fields[k] !== undefined) gate[k] = structuredClone(app.fields[k]);
    gates[app.name] = gate;
  }
  return { ...policy, apps: gates };
}

// ---- lanes and stages (§6.4, §6.6) ----

/** The blueprint stage `name` anywhere in the graph (nested scopes included), or null. */
export function stageOf(v: AsfView, name: string): Rec | null {
  const find = (stages: unknown): Rec | null => {
    for (const [n, s] of Object.entries(rec(stages))) {
      if (n === name) return rec(s);
      const inner = find(rec(s).stages);
      if (inner) return inner;
    }
    return null;
  };
  return find(rec(v.f.blueprint).stages);
}

/** §5.9 `scanLanes.agent`: the `x-asf.agentRef` of the worker staffing `stage`, or null. */
export function stageAgentRef(v: AsfView, stage: string | undefined): string | null {
  if (stage === undefined) return null;
  const worker = str(stageOf(v, stage)?.worker);
  const doc = worker === undefined ? undefined : v.tree.workers.get(worker);
  return str(rec(doc?.value['x-asf']).agentRef) ?? null;
}

/** The integration of `type: slack` (profile 1 allows at most one), or null. */
export function slackOf(v: AsfView): { index: number; xasf: Rec | null } | null {
  const list = Array.isArray(v.f.integrations) ? v.f.integrations : [];
  const index = list.findIndex((i) => rec(i).type === 'slack');
  if (index < 0) return null;
  const xa = rec(list[index])['x-asf'];
  return { index, xasf: isRec(xa) ? xa : null };
}

/** True when `r` is the control repo (GitHub names compare case-insensitively). */
export function isControlRepo(r: Repo, control: Repo): boolean {
  return r.owner.toLowerCase() === control.owner.toLowerCase() && r.name.toLowerCase() === control.name.toLowerCase();
}

/** The `https://github.com/<owner>/<name>` URL of a repository entry (§5.9 `apps.<app>.repo`). */
export function repoUrl(r: Repo): string {
  return `https://github.com/${r.owner}/${r.name}`;
}
