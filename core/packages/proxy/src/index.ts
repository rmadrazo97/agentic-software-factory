// @asf/proxy: the per-run egress plan, the Envoy config generator and its structural checks
// (plan-v0.6 §3.3, V6-4); the Envoy runner, the per-sandbox CA, the denial reader and the host
// firewall for the Envoy user (V6-5). The reference proxy is test-only: `@asf/proxy/testing`.

// The contract names this package used before V6-0 (requests ahead-v06-egress 1 to 3), now in seams.
export {
  EGRESS_PLAN_RULES,
  type EgressPlan,
  type EgressPlanRule,
  INJECTION_MODE,
  type InjectionMode,
  type InjectRule,
  type Proxy,
  type ProxyHandle,
  ProxyRefused,
} from '@asf/seams';
export { CA_MAX_HOSTS, CA_VALID_MS, type CaFiles, CaRefused, makeSandboxCa } from './ca.js';
export {
  ACCESS_LOG_LINE_MAX,
  type AccessLogEntry,
  DenialReader,
  type DenialReaderOptions,
  parseAccessLogLine,
} from './denials.js';
export {
  EnvoyRunner,
  EnvoyRunnerError,
  type EnvoyRunnerErrorCode,
  type EnvoyRunnerOptions,
  genericSecretSds,
  leafSds,
} from './envoy-runner.js';
export {
  checkHostFirewallTable,
  type GuardResult,
  HOST_FIREWALL_TABLE,
  type HostFirewall,
  type HostFirewallInput,
  HostFirewallRefused,
  type HostFirewallRule,
  hostFirewall,
  NON_PUBLIC_V4,
  nftTableProblems,
  probeHostFirewall,
  renderNft,
  resolversFromResolvConf,
} from './host-firewall.js';
export { hostProblem, isPublicIPv4, normaliseHost, splitAuthority } from './hosts.js';
export {
  buildEgressPlan,
  type EgressPlanInput,
  INJECT_METHODS,
  injectRuleProblems,
  isEgressPlan,
  PATH_PREFIX,
  planProblems,
  RUN_ID,
  SECRET_REF,
} from './plan.js';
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
