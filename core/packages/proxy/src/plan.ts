// buildEgressPlan (plan-v0.6 §3.3): pure. It decides which host belongs to which class; the
// renderer and the reference proxy only read the result. Every host it emits passed `hostProblem`.
import {
  type Egress,
  type EgressPlan,
  INJECTION_MODE,
  type InjectRule,
  type ModelRule,
  EGRESS_PLAN_RULES as R,
  type Refusal,
} from '@asf/seams';
import { hostProblem, normaliseHost } from './hosts.js';
import { mcpRuleProblems, modelRuleProblems, SECRET_REF } from './model-rule.js';

export { SECRET_REF };

/**
 * Input to `buildEgressPlan`: the lane's effective sandbox block, the deployment's mirror list and
 * the route's pass-through hosts (plan-v0.6 §3.3). The service's `EgressModule.plan` (context.ts)
 * maps its own input to this (V6-8).
 */
export interface EgressPlanInput {
  runId: string;
  egress: Egress;
  allowHosts: string[];
  /** `DeployConfig.sandbox.mirrors`. */
  mirrors: string[];
  /** `RoutePrep.passThroughHosts` when `harnessHost` is `seat-box`; null when there is no seat box. */
  seat: { passThroughHosts: string[] } | null;
  /** Always `[]` in v0.6 (inv-54). */
  inject: InjectRule[];
  /**
   * v0.7 (plan-v0.7 3.1, 3.2): `KeyRoutePrep.model`, the key route's rule; never with `seat`
   * (inv-64). Not gated by `INJECTION_MODE`: the model key is the plan's own exception (see
   * `model-rule.ts`). Absent or null: no model rule.
   */
  model?: ModelRule | null;
  /** v0.7 (3.5, inv-69): the MCP door, a port and one path. Absent or null: none. */
  mcp?: { port: number; path: string } | null;
}

/** Run IDs become Envoy names and file names: the runner's ID rule. */
export const RUN_ID = /^[A-Za-z0-9-]{1,64}$/;
export const INJECT_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
/** A path prefix the proxy can compare literally after normalisation: no dot segment, escape or `//`. */
export const PATH_PREFIX = /^\/(?:[A-Za-z0-9._~-]+\/?)*$/;
const HEADER = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Headers a rule may not write: framing, routing and hop-by-hop ones. */
const RESERVED_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'keep-alive',
  'proxy-connection',
  'expect',
  'cookie',
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-envoy-original-path',
]);

function hostList(field: string, raw: readonly string[], refusals: Refusal[]): string[] {
  const out = new Set<string>();
  raw.forEach((h, i) => {
    const host = normaliseHost(h);
    const problem = hostProblem(host);
    if (problem) refusals.push({ rule: R.badHost, message: `${field}[${i}] is ${problem}` });
    else out.add(host);
  });
  return [...out].sort();
}

/** Problems of one inject rule's own fields (not its host's class). */
export function injectRuleProblems(rule: InjectRule, index: number): Refusal[] {
  const out: Refusal[] = [];
  const at = `inject[${index}]`;
  const bad = (what: string) => out.push({ rule: R.badInjectRule, message: `${at}: ${what}` });
  const hp = hostProblem(normaliseHost(rule.host));
  if (hp) out.push({ rule: R.badHost, message: `${at}.host is ${hp}` });
  if (!Array.isArray(rule.methods) || rule.methods.length === 0) bad('no method');
  else if (!rule.methods.every((m) => (INJECT_METHODS as readonly string[]).includes(m))) bad('an unknown method');
  if (
    typeof rule.pathPrefix !== 'string' ||
    !PATH_PREFIX.test(rule.pathPrefix) ||
    rule.pathPrefix.split('/').some((s) => s === '.' || s === '..')
  )
    bad('pathPrefix is not a plain path');
  if (typeof rule.header !== 'string' || !HEADER.test(rule.header) || RESERVED_HEADERS.has(rule.header))
    bad('header is not a writable lowercase header name');
  if (typeof rule.secretRef !== 'string' || !SECRET_REF.test(rule.secretRef)) bad('secretRef is not a plain name');
  return out;
}

/**
 * The run's egress plan, or every reason it cannot have one.
 *
 * - `none`: the sandbox reaches nothing; `allowHosts` and the mirrors are dropped (narrowing).
 * - `package-mirrors`: the deployment's mirrors (read-only, TLS ended) and `allowHosts` (tunnels).
 * - `open`: the same, plus any public host on 443 (the gate of security 4 runs before this).
 * - A host that is both a mirror and in `allowHosts` is a mirror: the narrower class wins.
 * - A seat pass-through host (model, login) in the sandbox's lists is refused (decision 47, inv-51).
 * - Inject rules are refused while `INJECTION_MODE` is `'off'` (inv-54); their host must be in
 *   `allowHosts` and not a mirror (identity 5), and such a host leaves `tunnels`.
 * - v0.7: a model rule is refused beside a seat block (inv-64) and when its host is also an
 *   `allowHosts`, mirror or seat host (an unread tunnel to the model host would bypass the meter).
 *   It stays under `egress: none`: egress is the lane's hosts, the model host is the route's. It is
 *   not gated by `INJECTION_MODE` (the plan's exception for the model key).
 */
export function buildEgressPlan(input: EgressPlanInput): EgressPlan | Refusal[] {
  const refusals: Refusal[] = [];
  if (typeof input.runId !== 'string' || !RUN_ID.test(input.runId))
    refusals.push({ rule: R.badRunId, message: 'runId is not [A-Za-z0-9-]{1,64}' });

  const allow = hostList('allowHosts', input.allowHosts, refusals);
  const mirrorsIn = hostList('mirrors', input.mirrors, refusals);
  const seatHosts = input.seat ? hostList('seat.passThroughHosts', input.seat.passThroughHosts, refusals) : null;

  const reachable = input.egress === 'none' ? [] : [...new Set([...allow, ...mirrorsIn])];
  for (const h of seatHosts ?? []) {
    if (reachable.includes(h))
      refusals.push({ rule: R.seatHostInSandbox, message: 'a seat pass-through host is also listed for the sandbox' });
  }

  const inject: InjectRule[] = [];
  input.inject.forEach((rule, i) => {
    const own = injectRuleProblems(rule, i);
    refusals.push(...own);
    if (own.length > 0) return;
    const host = normaliseHost(rule.host);
    if (input.egress === 'none' || !allow.includes(host) || mirrorsIn.includes(host) || seatHosts?.includes(host)) {
      refusals.push({ rule: R.injectHostNotAllowed, message: `inject[${i}].host is not an allowHosts entry` });
      return;
    }
    inject.push({ ...rule, host, methods: [...new Set(rule.methods)].sort() });
  });
  if (INJECTION_MODE === 'off' && input.inject.length > 0)
    refusals.push({ rule: R.injectionOff, message: 'credential injection is off until spike ID-1 passes' });

  let model: ModelRule | null = null;
  if (input.model) {
    if (input.seat)
      refusals.push({ rule: R.modelWithSeat, message: 'a model rule and a seat listener never share a run' });
    const own = modelRuleProblems(input.model);
    refusals.push(...own);
    if (own.length === 0) {
      const host = input.model.host;
      if (allow.includes(host) || mirrorsIn.includes(host) || seatHosts?.includes(host))
        refusals.push({ rule: R.badModelRule, message: 'model.host is also an allowHosts, mirror or seat host' });
      model = copyModelRule(input.model);
    }
  }
  const mcp = input.mcp ? { port: input.mcp.port, path: input.mcp.path } : null;
  if (input.mcp) refusals.push(...mcpRuleProblems(input.mcp));

  if (refusals.length > 0) return refusals;

  const mirrors = input.egress === 'none' ? [] : mirrorsIn;
  const injectHosts = new Set(inject.map((r) => r.host));
  const tunnels = input.egress === 'none' ? [] : allow.filter((h) => !mirrors.includes(h) && !injectHosts.has(h));
  return {
    runId: input.runId,
    sandbox: { mirrors, tunnels, open: input.egress === 'open', inject },
    seat: seatHosts ? { passThrough: seatHosts } : null,
    ...(model ? { model } : {}),
    ...(mcp ? { mcp } : {}),
  };
}

/** A deep copy, so a caller's later change to its rule cannot reach a built plan. */
function copyModelRule(r: ModelRule): ModelRule {
  return {
    ...r,
    methods: ['POST'],
    paths: [...r.paths],
    unmeteredPaths: [...r.unmeteredPaths],
    strip: [...r.strip],
    stripValues: r.stripValues.map((s) => ({ header: s.header, prefixes: [...s.prefixes] })),
    keepValues: r.keepValues.map((s) => ({ header: s.header, prefixes: [...s.prefixes] })),
    models: [...r.models],
  };
}

/**
 * v0.8 (plan-v0.8 3.1, inv-79; identity 3, 5): one registered credential as the proxy binds it. The
 * fields of `DeployConfig.credentials[]` the proxy reads (seams-only, so no api type here); the
 * value stays in its file and reaches only `Proxy.start`'s secret map, under `name`.
 */
export interface CredentialBinding {
  name: string;
  host: string;
  methods: readonly string[];
  pathPrefixes: readonly string[];
  header: string;
}

/**
 * The inject rules of a run's credentials (v0.8, inv-79): one rule per path prefix, each bound to
 * the credential's host and methods, its secret named by the credential's `name`. Pure: the
 * caller passes only the credentials the run's app lists, so a run never holds another app's
 * rule. The rules still go through `buildEgressPlan` (host in `allowHosts`, `INJECTION_MODE`).
 */
export function credentialInjectRules(credentials: readonly CredentialBinding[]): InjectRule[] {
  const out: InjectRule[] = [];
  for (const c of credentials) {
    for (const pathPrefix of c.pathPrefixes) {
      out.push({
        host: normaliseHost(c.host),
        methods: [...new Set(c.methods)].sort(),
        pathPrefix,
        header: c.header,
        secretRef: c.name,
      });
    }
  }
  return out;
}

/** Narrowing helper for callers: a plan or refusals. */
export function isEgressPlan(x: EgressPlan | Refusal[]): x is EgressPlan {
  return !Array.isArray(x);
}

/**
 * Problems of a plan that did not come from `buildEgressPlan` (the renderer and the reference proxy
 * check what they are given). Unlike `buildEgressPlan` it accepts inject rules: they are built and
 * tested even though no wiring path can produce them in v0.6.
 */
export function planProblems(plan: EgressPlan): string[] {
  const out: string[] = [];
  if (!RUN_ID.test(plan.runId)) out.push('runId');
  const lists: [string, string[]][] = [
    ['sandbox.mirrors', plan.sandbox.mirrors],
    ['sandbox.tunnels', plan.sandbox.tunnels],
    ['seat.passThrough', plan.seat?.passThrough ?? []],
  ];
  for (const [name, list] of lists) {
    list.forEach((h, i) => {
      if (h !== normaliseHost(h) || hostProblem(h)) out.push(`${name}[${i}]`);
    });
    if (new Set(list).size !== list.length) out.push(`${name} has duplicates`);
  }
  plan.sandbox.inject.forEach((r, i) => {
    if (injectRuleProblems(r, i).length > 0 || r.host !== normaliseHost(r.host)) out.push(`sandbox.inject[${i}]`);
  });
  const injectHosts = new Set(plan.sandbox.inject.map((r) => r.host));
  const sandboxHosts = [...plan.sandbox.mirrors, ...plan.sandbox.tunnels, ...injectHosts];
  if (new Set(sandboxHosts).size !== plan.sandbox.mirrors.length + plan.sandbox.tunnels.length + injectHosts.size)
    out.push('a sandbox host is in two classes');
  for (const h of plan.seat?.passThrough ?? []) if (sandboxHosts.includes(h)) out.push('a seat host is in the sandbox');
  if (plan.model) {
    if (modelRuleProblems(plan.model).length > 0) out.push('model');
    if (plan.seat) out.push('a model rule with a seat listener');
    const h = plan.model.host;
    if (sandboxHosts.includes(h) || plan.seat?.passThrough.includes(h)) out.push('the model host is in another class');
  }
  if (plan.mcp && mcpRuleProblems(plan.mcp).length > 0) out.push('mcp');
  return out;
}
