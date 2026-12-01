// Contract suites (plan §4). Each takes a name and a `make` that builds the adapter under test;
// call it at the top level of a `*.test.ts` file. Suites import vitest (a peer dependency).
export { type ForgeContractEnv, forgeContract } from './forge.js';
export {
  CLAUDE_FIXTURES_DIR,
  type ClaudeFixtureCase,
  type ClaudeFixtures,
  type HarnessContractEnv,
  harnessContract,
  harnessRaiseContract,
  loadClaudeFixtures,
} from './harness.js';
export { listLocalProcesses } from './processes.js';
export { type SandboxContractEnv, sandboxContract } from './sandbox.js';
export { ROOT_TESTS_ENABLED, type SandboxVmContractEnv, sandboxVmContract } from './sandbox-vm.js';
export {
  CONTRACT_RUN,
  clockContract,
  emitOneRun,
  modelRouteContract,
  type TelemetryExportContractEnv,
  telemetryContract,
  telemetryExportContract,
} from './small.js';
