// Contract suites (plan §4). Each takes a name and a `make` that builds the adapter under test;
// call it at the top level of a `*.test.ts` file. Suites import vitest (a peer dependency).

export {
  type AdvisorySourceContractEnv,
  advisorySourceContract,
  type DependencyScannerContractEnv,
  dependencyScannerContract,
} from './advisory.js';
export {
  ageFile,
  armoredAge,
  clearDump,
  clearSqlDump,
  failingStream,
  readAll,
  scryptAgeFile,
  sshAgeFile,
  streamOf,
} from './dump-fixtures.js';
export { type DumpStoreContractEnv, dumpStoreContract } from './dump-store.js';
export { type EgressBoundaryProbes, type EgressContractEnv, egressContract } from './egress.js';
export { type ForgeContractEnv, forgeContract } from './forge.js';
export {
  CLAUDE_FIXTURES_DIR,
  type ClaudeFixtureCase,
  type ClaudeFixtures,
  type HarnessContractEnv,
  harnessContract,
  harnessKeyRouteContract,
  harnessRaiseContract,
  harnessSeatContract,
  loadClaudeFixtures,
} from './harness.js';
export { type KeyRouteContractEnv, keyRouteContract } from './key-route.js';
export {
  type ContractUpstreams,
  exchange,
  type HostPort,
  hostPortOf,
  proxyConnect,
  type RawResponse,
  rawRequest,
  type SeenRequest,
  startUpstreams,
} from './net.js';
export type { ForwardedVantage, OutsideVantage, OutsideVantages, SandboxAddress } from './outside.js';
export { listLocalProcesses } from './processes.js';
export {
  contractPlan,
  PROXY_CONTRACT_CANARY,
  PROXY_CONTRACT_NAMES,
  type ProxyContractEnv,
  proxyContract,
} from './proxy.js';
export { type RecipeRunnerFixture, recipeRunnerContract } from './recipe-runner.js';
export { CONTRACT_SECRETS, type RedactorContractEnv, redactorContract } from './redactor.js';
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
export { type ContractAuthor, type TrackerContractEnv, trackerContract } from './tracker.js';
