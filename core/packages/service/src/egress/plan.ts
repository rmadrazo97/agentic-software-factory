// `EgressModule.plan` (plan-v0.6 §3.3, §3.6): pure. The `open` gate first (security 4, inv-52),
// then `buildEgressPlan` over the lane's sandbox block, the deployment's mirrors and, on the seat
// box, the route's pass-through hosts. Every refusal comes back at once.
//
// Refusal codes: a gate refusal's `rule` is its start check (`egress-open-private`,
// `proxy-refused`) and its message starts with the gate rule (`repo-private: ...`); a refusal of
// `buildEgressPlan` keeps its `EGRESS_PLAN_RULES` code. `egressStartFailure` folds either kind
// into `{check, rules}` for `start.refused`.
import { EGRESS_ORDER, INJECTION_MODE, START_CHECKS, type StartCheck } from '@asf/api';
import { buildEgressPlan, isEgressPlan } from '@asf/proxy/plan';
import { EGRESS_PLAN_RULES, type EgressPlan, type Refusal } from '@asf/seams';
import type { EgressPlanRequest } from '../context.js';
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
} as const;
const S = EGRESS_SERVICE_RULES;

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

/**
 * The run's egress plan, or every reason it cannot have one. The model and login hosts
 * (`route.passThroughHosts`) appear only under `seat`, and only when the harness runs in the seat
 * box; a sandbox list naming one is refused whatever the harness host (decision 47, inv-51).
 * `inject` is always `[]` (`INJECTION_MODE`, inv-54).
 */
export function planEgress(i: EgressPlanRequest): EgressPlan | Refusal[] {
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
  if (host !== 'seat-box') {
    const seatHosts = new Set(passThrough.map(lower));
    const sandboxHosts = egress === 'none' ? [] : [...allowHosts, ...mirrors];
    if (sandboxHosts.some((h) => seatHosts.has(lower(h))))
      refusals.push({
        rule: EGRESS_PLAN_RULES.seatHostInSandbox,
        message: 'a seat pass-through host is also listed for the sandbox',
      });
  }

  const built = buildEgressPlan({
    runId: i.runId,
    egress: egress ?? 'none',
    allowHosts,
    mirrors,
    seat: host === 'seat-box' ? { passThroughHosts: passThrough } : null,
    // inv-54: the service never asks for an injected credential while injection is off.
    inject: [],
  });
  if (!isEgressPlan(built)) refusals.push(...built);
  if (refusals.length > 0 || !isEgressPlan(built)) return refusals;
  // Belt and braces over the builder (inv-54): no inject rule leaves this module in v0.6.
  if (INJECTION_MODE === 'off' && built.sandbox.inject.length > 0)
    return [{ rule: EGRESS_PLAN_RULES.injectionOff, message: 'credential injection is off' }];
  return built;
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
