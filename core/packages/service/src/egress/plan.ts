// `EgressModule.plan` (plan-v0.6 §3.3, §3.6; plan-v0.7 3.1, 3.5): pure. The `open` gate first
// (security 4, inv-52), then `buildEgressPlan` over the lane's sandbox block, the deployment's
// mirrors and, on the seat box, the route's pass-through hosts. Every refusal comes back at once.
//
// v0.7 (V7-6): a key route's `RoutePrep.model` becomes the plan's model rule: the model host is
// reached only through it (the key injected at the proxy, never a tunnel or a mirror), only with
// the harness inside the microVM and never beside a seat listener (inv-64). With the harness in the
// microVM the sandbox may also reach the MCP door: its port and `MCP_PATH`, nothing injected, every
// other service port and path refused (call 6, inv-69's egress side).
//
// Refusal codes: a gate refusal's `rule` is its start check (`egress-open-private`,
// `proxy-refused`) and its message starts with the gate rule (`repo-private: ...`); a refusal of
// `buildEgressPlan` keeps its `EGRESS_PLAN_RULES` code. `egressStartFailure` folds either kind
// into `{check, rules}` for `start.refused`.
import { EGRESS_ORDER, INJECTION_MODE, MAX_OPEN_CALLS, MCP_PATH, START_CHECKS, type StartCheck } from '@asf/api';
import { buildEgressPlan, credentialInjectRules, type EgressPlanInput, isEgressPlan } from '@asf/proxy/plan';
import { EGRESS_PLAN_RULES, type EgressPlan, type ModelRule, type Refusal } from '@asf/seams';
import type { EgressPlanRequest } from '../context.js';
import { appCredentials, modelCredentialProblem } from '../credentials/index.js';
import { type GateRefusal, laneSandbox, openEgressGate } from '../gates/sandbox.js';

/** Plan-level rules of the service (beyond the gates' and `EGRESS_PLAN_RULES`). */
export const EGRESS_SERVICE_RULES = {
  /** `deploy.proxy` is null: no run proxy, so no plan (runtime 1). */
  noProxyConfig: 'no-proxy-config',
  /** `deploy.sandbox` is null: no mirror list and no sandbox adapter. */
  noSandboxConfig: 'no-sandbox-config',
  /** The lane's egress is not one of `EGRESS_ORDER`. */
  badEgress: 'bad-egress',
  /** `route.harnessHost` is neither `seat-box` nor `sandbox`. */
  badHarnessHost: 'bad-harness-host',
  /** v0.7: the model rule's host is also a mirror or an `allowHosts` entry (reached around the rule). */
  modelHostInSandbox: 'model-host-in-sandbox',
  /** v0.8 (inv-79): the app lists a credential the deployment's registry does not hold. */
  credentialUnregistered: 'credential-unregistered',
  /** v0.8: the app's credential list is unknown (null): no plan (fail closed). */
  credentialsUnknown: 'credentials-unknown',
  /** v0.8 (3.1): the registry's `model` entry is not bound to the route's model host and `POST`. */
  modelCredentialBinding: 'credential-model-binding',
} as const;
const S = EGRESS_SERVICE_RULES;

/** v0.7 (3.5, inv-69): the MCP door as the sandbox may reach it: one port, `MCP_PATH`, `POST`. */
export interface McpDoorRule {
  port: number;
  path: string;
}

/** `EgressModule.plan`'s input (request V7-6 §1 landed: `EgressPlanRequest.mcp`); kept as a name. */
export type KeyEgressPlanRequest = EgressPlanRequest;

/** `buildEgressPlan`'s input (V7-4 gave `EgressPlanInput` both v0.7 fields); kept as a name. */
type PlanInputV07 = EgressPlanInput;

function asRefusal(g: GateRefusal): Refusal {
  return { rule: g.check, message: `${g.rule}: ${g.message}` };
}

function proxyRefused(rule: string, message: string): Refusal {
  return { rule: 'proxy-refused', message: `${rule}: ${message}` };
}

function lower(h: unknown): string {
  const s = typeof h === 'string' ? h.trim().toLowerCase() : '';
  return s.endsWith('.') ? s.slice(0, -1) : s;
}

/** A public DNS name of two or more labels: no port, path, user part, wildcard or IP literal. */
const DNS_NAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** An exact path: no query, no `*`, no dot segment, no empty segment. */
const EXACT_PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/;
const SECRET_REF = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HEADER = /^[a-z0-9][a-z0-9-]{0,63}\*?$/;

function exactPaths(paths: unknown): boolean {
  return (
    Array.isArray(paths) &&
    paths.every(
      (p) => typeof p === 'string' && EXACT_PATH.test(p) && !p.split('/').some((s) => s === '.' || s === '..'),
    )
  );
}

/**
 * The service's own check of a route's model rule (belt and braces over `buildEgressPlan`, which
 * V7-4 extends): one plain host, `POST` only, exact paths (at least one metered), a writable key
 * header with its prefix, an SDS name, at least one pinned model, `MAX_OPEN_CALLS`. Null when fine.
 */
export function modelRuleProblem(m: ModelRule): string | null {
  if (typeof m.host !== 'string' || m.host !== lower(m.host) || !DNS_NAME.test(m.host)) return 'host';
  if (!Array.isArray(m.methods) || m.methods.length !== 1 || m.methods[0] !== 'POST') return 'methods';
  if (!exactPaths(m.paths) || m.paths.length === 0) return 'paths';
  if (!exactPaths(m.unmeteredPaths)) return 'unmetered-paths';
  if (m.paths.some((p) => m.unmeteredPaths.includes(p))) return 'paths';
  const header = m.header === 'x-api-key' && m.valuePrefix === '';
  const bearer = m.header === 'authorization' && m.valuePrefix === 'Bearer ';
  if (!header && !bearer) return 'header';
  if (typeof m.secretRef !== 'string' || !SECRET_REF.test(m.secretRef)) return 'secret-ref';
  if (!Array.isArray(m.strip) || !m.strip.every((h) => typeof h === 'string' && HEADER.test(h))) return 'strip';
  if (!Array.isArray(m.models) || m.models.length === 0) return 'models';
  if (!m.models.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 200)) return 'models';
  if (m.mode !== 'count' && m.mode !== 'usage') return 'mode';
  if (m.maxOpenCalls !== MAX_OPEN_CALLS) return 'max-open-calls';
  return null;
}

/** The MCP door rule's problem (a TCP port and exactly `MCP_PATH`), or null. */
export function mcpRuleProblem(m: McpDoorRule): string | null {
  if (!Number.isSafeInteger(m.port) || m.port < 1 || m.port > 65_535) return 'port';
  if (m.path !== MCP_PATH) return 'path';
  return null;
}

/**
 * The run's egress plan, or every reason it cannot have one. The model and login hosts
 * (`route.passThroughHosts`) appear only under `seat`, and only when the harness runs in the seat
 * box; a sandbox list naming one is refused whatever the harness host (decision 47, inv-51).
 * `inject` holds the app's registered credentials only (v0.8, below), refused while `INJECTION_MODE` is off.
 *
 * v0.7: `route.model` (a key route) needs the harness in the microVM and no pass-through host
 * (`model-with-seat`, inv-64); its host must be in no sandbox list (`model-host-in-sandbox`): the
 * model host is reached only through the rule. `mcp` needs the harness in the microVM too (on the
 * seat box the door is the seat box's own, v0.6). Each is refused if malformed. The model rule is
 * not an inject rule: `INJECTION_MODE` does not gate it (plan 3.1; spike ID-1 only picks the filter).
 *
 * v0.8 (3.1, inv-79): the app's credentials (`appCredentials`, its `Policy.apps.<app>.credentials`)
 * become inject rules from the deployment's registry, each bound to its host, methods and path
 * prefixes; nothing else is ever injected. An unregistered or unknown name refuses the plan. The
 * builder then refuses every such rule while `INJECTION_MODE` is `off` (inv-54), so an app that
 * lists a credential other than `model` starts no step until ID-1. `model` is the route's key.
 */
export function planEgress(i: KeyEgressPlanRequest): EgressPlan | Refusal[] {
  const refusals: Refusal[] = [];
  const sb = laneSandbox(i.lane);
  const egress = (EGRESS_ORDER as readonly string[]).includes(sb.egress) ? sb.egress : null;
  if (!egress) refusals.push(proxyRefused(S.badEgress, 'the lane egress is not a known level'));

  refusals.push(
    ...openEgressGate({ egress: sb.egress, repos: i.repos, appCredentials: i.appCredentials }).map(asRefusal),
  );

  const deploy = i.deploy;
  if (!deploy?.proxy) refusals.push(proxyRefused(S.noProxyConfig, 'no run proxy is configured'));
  if (!deploy?.sandbox) refusals.push(proxyRefused(S.noSandboxConfig, 'no sandbox adapter is configured'));

  const host = i.route?.harnessHost;
  const passThrough = Array.isArray(i.route?.passThroughHosts) ? i.route.passThroughHosts : [];
  if (host !== 'seat-box' && host !== 'sandbox')
    refusals.push(proxyRefused(S.badHarnessHost, 'the route names no known harness host'));
  // On the seat box `buildEgressPlan` refuses an overlap itself; without a seat plan, check here.
  const allowHosts = Array.isArray(sb.allowHosts) ? sb.allowHosts : [];
  const mirrors = deploy?.sandbox?.mirrors ?? [];
  const sandboxHosts = egress === 'none' ? [] : [...allowHosts, ...mirrors];
  if (host !== 'seat-box') {
    const seatHosts = new Set(passThrough.map(lower));
    if (sandboxHosts.some((h) => seatHosts.has(lower(h))))
      refusals.push({
        rule: EGRESS_PLAN_RULES.seatHostInSandbox,
        message: 'a seat pass-through host is also listed for the sandbox',
      });
  }

  // v0.7: the key route's rule (3.1) and the MCP door (3.5).
  const model = i.route?.model ?? null;
  if (model) {
    if (host !== 'sandbox' || passThrough.length > 0)
      refusals.push({
        rule: EGRESS_PLAN_RULES.modelWithSeat,
        message: 'a model rule needs the harness in the microVM',
      });
    const problem = modelRuleProblem(model);
    if (problem) refusals.push({ rule: EGRESS_PLAN_RULES.badModelRule, message: `model rule: ${problem}` });
    else if ([...allowHosts, ...mirrors].some((h) => lower(h) === model.host))
      refusals.push({ rule: S.modelHostInSandbox, message: 'the model host is also listed for the sandbox' });
  }
  // v0.8 (inv-79): the registry's `model` entry is bound like the route's rule; the app's other
  // credentials, and only those, become inject rules. `open` with any credential is the gate's.
  const modelBinding = model ? modelCredentialProblem(deploy, model) : null;
  if (modelBinding)
    refusals.push(proxyRefused(S.modelCredentialBinding, 'the registry model entry is not bound to the model host'));
  let inject: ReturnType<typeof credentialInjectRules> = [];
  if (sb.egress !== 'open') {
    const creds = appCredentials(i.appCredentials, deploy);
    if (creds.ok) inject = credentialInjectRules(creds.entries);
    else if (i.appCredentials === null)
      refusals.push(proxyRefused(S.credentialsUnknown, 'the app credential list is unknown'));
    else refusals.push(proxyRefused(S.credentialUnregistered, 'the app lists a credential the registry does not hold'));
  }
  const mcp = i.mcp ?? null;
  if (mcp) {
    const problem = mcpRuleProblem(mcp);
    if (problem) refusals.push({ rule: EGRESS_PLAN_RULES.badMcpRule, message: `mcp rule: ${problem}` });
    else if (host !== 'sandbox')
      refusals.push({ rule: EGRESS_PLAN_RULES.badMcpRule, message: 'the MCP door rule is for the microVM harness' });
  }

  const input: PlanInputV07 = {
    runId: i.runId,
    egress: egress ?? 'none',
    allowHosts,
    mirrors,
    seat: host === 'seat-box' ? { passThroughHosts: passThrough } : null,
    // inv-79: the app's registered credentials only; refused by the builder while injection is off (inv-54).
    inject,
    ...(model ? { model } : {}),
    ...(mcp ? { mcp } : {}),
  };
  const built = buildEgressPlan(input);
  if (!isEgressPlan(built)) refusals.push(...built);
  if (refusals.length > 0 || !isEgressPlan(built)) return refusals;
  // Belt and braces over the builder (inv-54): no inject rule leaves this module.
  if (INJECTION_MODE === 'off' && built.sandbox.inject.length > 0)
    return [{ rule: EGRESS_PLAN_RULES.injectionOff, message: 'credential injection is off' }];
  return withModelAndMcp(built, model, mcp);
}

/**
 * The plan with exactly the asked model rule and MCP door: the builder's own copy when it set one
 * (V7-4), else the checked request's. A builder that dropped or added either is refused.
 */
function withModelAndMcp(built: EgressPlan, model: ModelRule | null, mcp: McpDoorRule | null): EgressPlan | Refusal[] {
  const gotModel = built.model ?? null;
  const gotMcp = built.mcp ?? null;
  if (gotModel !== null && (model === null || gotModel.host !== model.host || gotModel.secretRef !== model.secretRef))
    return [{ rule: EGRESS_PLAN_RULES.badModelRule, message: 'the builder returned another model rule' }];
  if (gotMcp !== null && (mcp === null || gotMcp.port !== mcp.port || gotMcp.path !== mcp.path))
    return [{ rule: EGRESS_PLAN_RULES.badMcpRule, message: 'the builder returned another MCP rule' }];
  const out: EgressPlan = { ...built };
  if (model) out.model = gotModel ?? { ...model, methods: ['POST'], paths: [...model.paths] };
  else delete out.model;
  if (mcp) out.mcp = gotMcp ?? { port: mcp.port, path: mcp.path };
  else delete out.mcp;
  return out;
}

const RULE_RE = /^[a-z0-9-]{1,64}$/;

/**
 * Folds the refusals of `planEgress` (or of `Proxy.start`, `ProxyRefused.refusals`) into one start
 * check: `egress-open-private` when the `open` gate refused, else `proxy-refused`. `rules` are the
 * gate rules and `EGRESS_PLAN_RULES` codes (never a host). Null for an empty list.
 */
export function egressStartFailure(refusals: readonly Refusal[]): { check: StartCheck; rules: string[] } | null {
  if (refusals.length === 0) return null;
  const check: StartCheck = refusals.some((r) => r.rule === 'egress-open-private')
    ? 'egress-open-private'
    : 'proxy-refused';
  const rules: string[] = [];
  for (const r of refusals) {
    let rule: string;
    if ((START_CHECKS as readonly string[]).includes(r.rule)) {
      if (r.rule !== check) continue;
      rule = /^([a-z0-9-]{1,64}):/.exec(r.message)?.[1] ?? r.rule;
    } else {
      if (check !== 'proxy-refused') continue;
      rule = r.rule;
    }
    rules.push(RULE_RE.test(rule) ? rule : 'unknown-rule');
  }
  return { check, rules: rules.length > 0 ? [...new Set(rules)] : [check] };
}
