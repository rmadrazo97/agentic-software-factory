// @asf/sandbox-e2b: the `Sandbox` seam on E2B Embed microVMs (plan-v0.6 §3.2). Imports seams only.
export { E2B_ADAPTER, E2bSandbox, type E2bSandboxOptions } from './adapter.js';
export { buildCreateRequest, CREATE_REQUEST_KEYS, checkProxy, kvmUsable, unexpectedCreateKeys } from './checks.js';
export {
  E2bApiError,
  type E2bClient,
  type E2bCreated,
  type E2bCreateRequest,
  type E2bListed,
  type E2bMetadata,
  type E2bTemplate,
  type EnvdConn,
  type ProcessEvent,
  type ProcessSpec,
  type VmUser,
} from './client.js';
export { ENVD_PORT, HttpE2bClient, type HttpE2bClientOptions } from './http-client.js';
export { type ContractCreateOpts, E2B_CREATE_RULES, E2B_DELIVERS } from './proposed-contract.js';
export { DEFAULT_HOST_PROBE_PORTS, DEFAULT_PROBES, LOCKDOWN_BIN, RUN_USER, STEP_ROOT } from './vm.js';
