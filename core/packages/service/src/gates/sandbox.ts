// v0.6 gates (plan-v0.6 §3.6, inv-50, inv-52): what must hold before a run gets a sandbox. Pure,
// fail closed: a missing or unknown value refuses. Two parts:
//
// - `openEgressGate`: `egress: open` only when every mounted repo is known public and the app lists
//   no credential (security 4). `EgressModule.plan` (egress/) runs it before building the plan.
// - `sandboxStartGate`: the isolation floor (what the adapter delivers is at least the Runner's
//   `isolation`, which is at least the ceiling's; `poc-vm` ranks below every level), an adapter
//   whose network is closed, the lane within its egress ceilings, and a configured, wired proxy.
//   The run worker (V6-9) calls it with its start checks, before any proxy, sandbox or harness.
//
// Refusal codes are `START_CHECKS` (`isolation-floor`, `egress-open-private`, `limits-over-ceiling`,
// `proxy-refused`); each carries a rule (`[a-z0-9-]`) for `start.refused { rules }`.
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  deployModeOf,
  type EffectiveConfig,
  type EffectiveSandbox,
  EGRESS_ORDER,
  ISOLATION_ORDER,
  isolationSatisfies,
  LOCAL_OPEN_PROXY_ADAPTER,
  type StartCheck,
} from '@asf/api';
import type { RepoFacts } from '../context.js';

/** The start checks the sandbox gates refuse with. */
export type SandboxGateCheck = Extract<
  StartCheck,
  'isolation-floor' | 'egress-open-private' | 'limits-over-ceiling' | 'proxy-refused'
>;

/** One gate refusal: the start check, a rule code and fixed text (never a host, repo or value). */
export interface GateRefusal {
  check: SandboxGateCheck;
  rule: string;
  message: string;
}

/** The rule codes of the gates (each also names the case in the tests). */
export const SANDBOX_GATE_RULES = {
  // egress-open-private (inv-52)
  repoPrivate: 'repo-private',
  repoVisibilityUnknown: 'repo-visibility-unknown',
  noRepo: 'no-repo',
  appCredential: 'app-credential',
  appCredentialsUnknown: 'app-credentials-unknown',
  // isolation-floor (inv-50)
  noSandboxAdapter: 'no-sandbox-adapter',
  runnerBelowCeiling: 'runner-below-ceiling',
  deliveredBelowRunner: 'delivered-below-runner',
  deliveredBelowCeiling: 'delivered-below-ceiling',
  /** The adapter reports open egress: its network is not closed, so no proxy holds it (runtime 1, 2). */
  egressNotEnforced: 'egress-not-enforced',
  /** The adapter closes its network entirely: it cannot reach the run's proxy for a wider lane. */
  egressUnavailable: 'egress-unavailable',
  // limits-over-ceiling
  egressOverCeiling: 'egress-over-ceiling',
  allowHostsOverCeiling: 'allow-hosts-over-ceiling',
  badSandboxBlock: 'bad-sandbox-block',
  // proxy-refused
  noProxyConfig: 'no-proxy-config',
  proxyNotWired: 'proxy-not-wired',
  // Decision 80 (`deploy.mode: local`): the adapter is not exactly the Lima VM, or the proxy is not
  // the open-local one (isolation-floor, proxy-refused).
  localSandboxMismatch: 'local-sandbox-mismatch',
  localProxyMismatch: 'local-proxy-mismatch',
} as const;
const G = SANDBOX_GATE_RULES;

function refusal(check: SandboxGateCheck, rule: string, message: string): GateRefusal {
  return { check, rule, message };
}

function rankOf(order: readonly string[], value: unknown): number {
  const r = typeof value === 'string' ? order.indexOf(value) : -1;
  return r < 0 ? order.length : r;
}

/** The lane's effective sandbox block; absent reads as `{vm, none, []}` (fail closed). */
export function laneSandbox(lane: { sandbox?: EffectiveSandbox }): EffectiveSandbox {
  return lane.sandbox ?? DEFAULT_EFFECTIVE_SANDBOX;
}

/**
 * Security 4 (3.6, inv-52): may this run have `egress: open`? Refused when a mounted repo is
 * private or its visibility unknown, when no repo is named (nothing to check), and when the app
 * lists a credential or its list is unknown (`null`). Empty for any other egress level.
 */
export function openEgressGate(i: {
  egress: string;
  repos: readonly RepoFacts[] | null | undefined;
  appCredentials: readonly string[] | null | undefined;
}): GateRefusal[] {
  if (i.egress !== 'open') return [];
  const out: GateRefusal[] = [];
  const check = 'egress-open-private';
  const repos = Array.isArray(i.repos) ? i.repos : null;
  if (!repos || repos.length === 0) out.push(refusal(check, G.noRepo, 'egress open needs every mounted repo known'));
  else {
    if (repos.some((r) => r?.private === true))
      out.push(refusal(check, G.repoPrivate, 'egress open is refused while a mounted repo is private'));
    if (repos.some((r) => r?.private !== true && r?.private !== false))
      out.push(refusal(check, G.repoVisibilityUnknown, 'egress open is refused while a repo visibility is unknown'));
  }
  const creds = i.appCredentials;
  if (!Array.isArray(creds))
    out.push(refusal(check, G.appCredentialsUnknown, 'egress open is refused while the app credentials are unknown'));
  else if (creds.length > 0)
    out.push(refusal(check, G.appCredential, 'egress open is refused while the app lists a credential'));
  return out;
}

export interface SandboxStartGateInput {
  /** The applied config: `lane.sandbox` (the Runner's block) and `policy.ceilings`. */
  config: Pick<EffectiveConfig, 'lane' | 'policy'>;
  /** What the sandbox adapter delivers (`ctx.sandbox.delivers()`; `poc-vm` ranks below every level). */
  delivered: { isolation: string; egress: string };
  /** `ServiceConfig.deploy`; absent: no sandbox and no proxy are configured. */
  deploy: DeployConfig | null | undefined;
  /** The run proxy (`ctx.proxy`): `not-wired` is the placeholder of `notWiredSandboxParts`. */
  proxy: { adapter: string };
}

export type SandboxGateResult =
  | { ok: true; sandbox: EffectiveSandbox }
  | {
      ok: false;
      check: SandboxGateCheck;
      rules: string[];
      /**
       * True when what this deployment's adapter delivers is below what the run needs, or its
       * network is not closed: that does not change while the run waits, so the run fails now
       * (decision 18). False for a configuration problem alone (a Runner over its ceiling, no
       * adapter or proxy configured), which a commit or a restart fixes: the run stays queued.
       */
      fatal: boolean;
      refusals: GateRefusal[];
    };

/** Every refusal of `sandboxStartGate`, in check order. */
export function sandboxGateRefusals(i: SandboxStartGateInput): GateRefusal[] {
  if (deployModeOf(i.deploy) === 'local') return localGateRefusals(i);
  const out: GateRefusal[] = [];
  const sb = laneSandbox(i.config.lane);
  const ceilings = i.config.policy.ceilings;
  const ceiling = ceilings.isolation ?? 'vm';

  // ---- isolation-floor (inv-50; runtime 4; decision 18) ----
  const floor = 'isolation-floor';
  if (!i.deploy?.sandbox) out.push(refusal(floor, G.noSandboxAdapter, 'no sandbox adapter is configured'));
  // A Runner may not be weaker than its ceiling (spec checks it too; an unknown value fails).
  if (!(ISOLATION_ORDER as readonly string[]).includes(sb.isolation) || !isolationSatisfies(sb.isolation, ceiling))
    out.push(refusal(floor, G.runnerBelowCeiling, 'the Runner isolation is weaker than the isolation ceiling'));
  if (!isolationSatisfies(i.delivered.isolation, sb.isolation))
    out.push(refusal(floor, G.deliveredBelowRunner, 'the sandbox adapter delivers less than the Runner isolation'));
  if (!isolationSatisfies(i.delivered.isolation, ceiling))
    out.push(refusal(floor, G.deliveredBelowCeiling, 'the sandbox adapter delivers less than the isolation ceiling'));
  const deliveredEgress = rankOf(EGRESS_ORDER, i.delivered.egress);
  if (deliveredEgress >= EGRESS_ORDER.indexOf('open'))
    out.push(refusal(floor, G.egressNotEnforced, 'the sandbox adapter does not close its network'));
  else if (deliveredEgress === EGRESS_ORDER.indexOf('none') && sb.egress !== 'none')
    out.push(refusal(floor, G.egressUnavailable, 'the sandbox adapter cannot reach the run proxy'));

  out.push(...limitsOverCeiling(sb, ceilings));

  // ---- proxy-refused (runtime 1: no sandbox without its run's proxy) ----
  const px = 'proxy-refused';
  if (!i.deploy?.proxy) out.push(refusal(px, G.noProxyConfig, 'no run proxy is configured'));
  if (!i.proxy || i.proxy.adapter === 'not-wired') out.push(refusal(px, G.proxyNotWired, 'no run proxy is wired'));
  return out;
}

/** limits-over-ceiling (the spec narrows; this re-checks what was applied). In both modes. */
function limitsOverCeiling(
  sb: EffectiveSandbox,
  ceilings: SandboxStartGateInput['config']['policy']['ceilings'],
): GateRefusal[] {
  const out: GateRefusal[] = [];
  const over = 'limits-over-ceiling';
  const laneEgress = rankOf(EGRESS_ORDER, sb.egress);
  if (laneEgress >= EGRESS_ORDER.length || !Array.isArray(sb.allowHosts))
    out.push(refusal(over, G.badSandboxBlock, 'the lane sandbox block is not readable'));
  else {
    // An unknown ceiling reads as `none` (the narrowest), so a typo never widens it.
    const ceilingEgress = (EGRESS_ORDER as readonly string[]).indexOf(ceilings.egress ?? 'none');
    if (laneEgress > Math.max(ceilingEgress, 0))
      out.push(refusal(over, G.egressOverCeiling, 'the lane egress is wider than the egress ceiling'));
    const allowed = new Set((Array.isArray(ceilings.allowHosts) ? ceilings.allowHosts : []).map(hostKey));
    if (sb.allowHosts.some((h) => !allowed.has(hostKey(h))))
      out.push(refusal(over, G.allowHostsOverCeiling, 'a lane allowHosts entry is outside the ceiling'));
  }
  return out;
}

/**
 * Decision 80 (`deploy.mode: local`; decisions 66, 69): the owner's Mac, inside decision 47's scope
 * (start-up refuses client work, an organisation, a key route and a repo outside the owner's account:
 * `service/src/local-mode.ts`). The owner set aside the isolation floor and the run proxy there
 * (decision 66), so neither `deploy.sandbox` nor `deploy.proxy` is read. What still holds: the adapter
 * delivers exactly the Lima VM's `poc-vm` and `open` (recorded on the run row; anything else is fatal),
 * the proxy is the open-local one, the Runner is within its isolation ceiling, and the lane within its
 * egress ceilings. Cloud mode never reaches this branch.
 */
function localGateRefusals(i: SandboxStartGateInput): GateRefusal[] {
  const out: GateRefusal[] = [];
  const sb = laneSandbox(i.config.lane);
  const ceilings = i.config.policy.ceilings;
  const ceiling = ceilings.isolation ?? 'vm';
  const floor = 'isolation-floor';
  if (i.delivered.isolation !== 'poc-vm' || i.delivered.egress !== 'open')
    out.push(refusal(floor, G.localSandboxMismatch, 'local mode runs on the Lima VM sandbox only'));
  if (!(ISOLATION_ORDER as readonly string[]).includes(sb.isolation) || !isolationSatisfies(sb.isolation, ceiling))
    out.push(refusal(floor, G.runnerBelowCeiling, 'the Runner isolation is weaker than the isolation ceiling'));
  out.push(...limitsOverCeiling(sb, ceilings));
  if (i.proxy?.adapter !== LOCAL_OPEN_PROXY_ADAPTER)
    out.push(refusal('proxy-refused', G.localProxyMismatch, 'local mode runs behind the open-local proxy only'));
  return out;
}

const CHECK_ORDER: readonly SandboxGateCheck[] = [
  'isolation-floor',
  'egress-open-private',
  'limits-over-ceiling',
  'proxy-refused',
];
/** Rules about what the running adapter delivers (see `fatal`). */
const FATAL_RULES: ReadonlySet<string> = new Set([
  G.localSandboxMismatch,
  G.deliveredBelowRunner,
  G.deliveredBelowCeiling,
  G.egressNotEnforced,
  G.egressUnavailable,
]);

/** Folds refusals into one start-check failure: the first check in order, with that check's rules. */
export function gateFailure(refusals: readonly GateRefusal[]): Extract<SandboxGateResult, { ok: false }> | null {
  const check = CHECK_ORDER.find((c) => refusals.some((r) => r.check === c));
  if (!check) return null;
  const mine = refusals.filter((r) => r.check === check);
  return {
    ok: false,
    check,
    rules: [...new Set(mine.map((r) => r.rule))],
    // A delivery the adapter cannot change fails the run, whatever else is also refused.
    fatal: refusals.some((r) => FATAL_RULES.has(r.rule)),
    refusals: [...refusals],
  };
}

/**
 * The sandbox start gate (3.6, inv-50): a run below its isolation floor, on an adapter that does
 * not close its network, over its egress ceilings, or without a configured and wired proxy never
 * starts. Run before the proxy, the sandbox and the harness.
 */
export function sandboxStartGate(i: SandboxStartGateInput): SandboxGateResult {
  const failed = gateFailure(sandboxGateRefusals(i));
  return failed ?? { ok: true, sandbox: laneSandbox(i.config.lane) };
}

function hostKey(h: unknown): string {
  const s = typeof h === 'string' ? h.trim().toLowerCase() : '';
  return s.endsWith('.') ? s.slice(0, -1) : s;
}
