// C4: the `poc-vm` sandbox adapter over `ssh` to the root-owned `vm/asf-runner` (plan §3, §4).
// Decision 80: also local mode's open-local proxy and its in-VM `sandbox` harness host (draft decision 85) (`local.ts`).
export { type CallInput, type CallResult, callRunner, utf8Capped } from './call.js';
export { directChannel, type RunnerChannel, type SshChannelOptions, sshChannel } from './channel.js';
export {
  isOpenEgress,
  OPEN_EGRESS,
  OPEN_LOCAL_PROXY,
  OPEN_LOCAL_RULES,
  OpenLocalProxy,
  vmSandboxHost,
} from './local.js';
export { type PocVmOptions, PocVmSandbox } from './poc-vm.js';
export {
  EXEC_MAGIC,
  encodeExecHeader,
  execSeconds,
  handleOf,
  isRunnerId,
  isRunnerRelPath,
  parseList,
  parseRefusals,
  parseStats,
  parseStatus,
  RUNNER_EXIT,
  type RunnerStatus,
  STATUS_TAG,
  seamExitCode,
  type VmStats,
} from './protocol.js';
// Decision 93: one Lima VM per slot.
export { SLOT_BUSY, SlotSandbox } from './slots.js';
export { cleanName, guardTar, refuseEntry } from './tar-guard.js';
