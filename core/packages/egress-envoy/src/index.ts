// @asf/egress-envoy: the per-run egress plan, the Envoy config generator and its structural checks
// (plan-v0.6 §3.3, V6-4). The reference proxy is test-only: `@asf/egress-envoy/testing`.
export { hostProblem, isPublicIPv4, normaliseHost, splitAuthority } from './hosts.js';
export {
  buildEgressPlan,
  INJECT_METHODS,
  injectRuleProblems,
  isEgressPlan,
  PATH_PREFIX,
  planProblems,
  RUN_ID,
  SECRET_REF,
} from './plan.js';
export {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type EgressPlanInput,
  type EgressPlanRule,
  INJECTION_MODE,
  type InjectionMode,
  type InjectRule,
  type Proxy,
  type ProxyHandle,
  ProxyRefused,
} from './proposed-contract.js';
export {
  envoyRunFiles,
  injectorName,
  type ListenAddress,
  MIRROR_METHODS,
  OPEN_DENY_AUTHORITY,
  type RenderOptions,
  RenderRefused,
  renderEnvoy,
  renderEnvoyJson,
  SANDBOX_CREDENTIAL_HEADERS,
} from './render.js';
export {
  ACCESS_LOG_FIELDS,
  DENY_BODY,
  DENY_STATUS,
  type EnvoyBootstrap,
  envoyBootstrapSchema,
  HOST_CLASSES,
  type HostClass,
  LISTENERS,
  type ListenerName,
} from './schema.js';
export { checkEnvoyConfig, envoyValidate, findEnvoyBinary } from './validate.js';
