// @asf/proxy: the per-run egress plan, the Envoy config generator and its structural checks
// (plan-v0.6 §3.3, V6-4); the Envoy runner, the per-sandbox CA, the denial reader and the host
// firewall for the Envoy user (V6-5). The reference proxy is test-only: `@asf/proxy/testing`.
// v0.7 (V7-4): the model rule's checks and decision, the guarded meter client, the usage records.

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
  BOOT_UNIT,
  bootFiles,
  bootProblems,
  installBoot,
  liveRestoreProblems,
  NFT,
  removeBoot,
} from './firewall-boot.js';
export {
  checkHostFirewallTable,
  checkSandboxFirewallTable,
  checkSandboxGuardTable,
  E2B_HOST_PORTS,
  type GuardResult,
  HOST_FIREWALL_TABLE,
  type HostFirewall,
  type HostFirewallInput,
  HostFirewallRefused,
  type HostFirewallRule,
  hostFirewall,
  NON_PUBLIC_V4,
  nftTableProblems,
  parsePortRange,
  probeHostFirewall,
  renderNft,
  renderSandboxGuardNft,
  renderSandboxNft,
  resolversFromResolvConf,
  SANDBOX_FIREWALL_TABLE,
  SANDBOX_GUARD_TABLE,
  type SandboxFirewall,
  type SandboxFirewallInput,
  type SandboxGuard,
  type SandboxGuardInput,
  sandboxFirewall,
  sandboxGuard,
  sandboxGuardTableProblems,
  sandboxTableProblems,
} from './host-firewall.js';
export { hostProblem, isPublicIPv4, normaliseHost, splitAuthority } from './hosts.js';
export { ADMIT_TIMEOUT_MS, type Admission, type MeterClient, meterClient, RECORD_TIMEOUT_MS } from './meter-client.js';
export {
  decideModel,
  keptValues,
  MODEL_CREDENTIAL_HEADERS,
  MODEL_PATH,
  type ModelDecision,
  type ModelRequest,
  mcpRuleProblems,
  modelRuleProblems,
  pathOf,
  STRIP_ENTRY,
  stripped,
} from './model-rule.js';
export {
  buildEgressPlan,
  type CredentialBinding,
  credentialInjectRules,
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
  modelStrippedHeaders,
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
  INTERNAL_LISTENERS,
  LISTENERS,
  type ListenerName,
} from './schema.js';
export {
  guardedReader,
  NAME_MAX,
  NO_READING,
  parseUsageLine,
  type RecordIds,
  USAGE_LINE_MAX,
  usageRecordOf,
} from './usage.js';
export { checkEnvoyConfig, envoyValidate, findEnvoyBinary } from './validate.js';
