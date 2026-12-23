// @asf/sandbox-e2b: the `Sandbox` seam on E2B Embed microVMs (plan-v0.6 §3.2). Imports seams only.
export { E2B_ADAPTER, E2B_CREATE_RULES, E2B_DELIVERS, E2bSandbox, type E2bSandboxOptions } from './adapter.js';
export { buildCreateRequest, CREATE_REQUEST_KEYS, checkProxy, kvmUsable, unexpectedCreateKeys } from './checks.js';
export {
  E2bApiError,
  type E2bClient,
  type E2bCreated,
  type E2bCreateRequest,
  type E2bListed,
  type E2bMetadata,
  type E2bOwnerTag,
  type E2bTemplate,
  type EnvdConn,
  type ProcessEvent,
  type ProcessSpec,
  type VmUser,
} from './client.js';
export {
  checkE2bUrl,
  createE2bSandbox,
  E2bConfigError,
  type E2bDeployInput,
  e2bSandboxOptionsFromDeploy,
  readApiKey,
} from './deploy.js';
export { ENVD_PORT, HttpE2bClient, type HttpE2bClientOptions } from './http-client.js';
export { MicroVmWatch } from './microvm-watch.js';
export { DEFAULT_HOST_PROBE_PORTS, DEFAULT_PROBES, LOCKDOWN_BIN, RUN_USER, STEP_ROOT } from './vm.js';
