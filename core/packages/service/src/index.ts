// @asf/service (C2): `startService` is the only entry (plan §4). Modules talk through `context.ts`.
export { buildConfigView, createAppliedConfig, type FactoryConfig } from './apply.js';
// plan-ofs WP6b: the format detection of an applied tree (the e2e suite applies OFS trees).
export { treeFormatOf } from './apply-ofs.js';
export {
  type AppliedSettings,
  checkPostgresUrl,
  defaultServiceConfigPath,
  HostMergeError,
  loadServiceConfig,
  loadStart,
  mergeHostConfig,
  parseServiceConfig,
  readApiToken,
  ServiceConfigError,
  type StartConfig,
} from './config.js';
export * from './context.js';
// Onboarding level 1 (`untested`): the e2e suite checks an OFS install refuses auto-merge and auto-accept.
export { reviewsOptional } from './gates/auto-merge.js';
// Decision 80: the sandbox start gate (the e2e suite checks local mode's branch is in it).
export { type SandboxGateResult, sandboxStartGate } from './gates/sandbox.js';
export { createHealth, type HealthDeps, type HealthProbe, type Healthz } from './health.js';
export { MAX_BODY_BYTES } from './http.js';
export { autoAcceptRuleFor } from './intake/auto-accept.js';
// Decision 80: `deploy.mode: local` (its start checks and its egress plan).
export {
  isLocalMode,
  LOCAL_MODE_RULES,
  type LocalModeProblem,
  localEgressPlan,
  localModeAppProblems,
  localModeStartProblems,
} from './local-mode.js';
export {
  BUDGET_SWEEP_EVERY_MS,
  type BudgetTimerOptions,
  createBudgetTimer,
  createReaperTimer,
  MODULE_ORDER,
  type ServiceParts,
  type ServicePartsFactory,
  SWEEP_EVERY_MS,
} from './loop.js';
export { jsonLogger, main, ServiceStartError, type StartOptions, startService } from './main.js';
// plan-ofs WP6b: the pack source an OFS apply verifies upstream through.
export { newProductSkillFiles } from './packs/new-product.js';
export { createPackSource, LockedPackSource } from './packs/source.js';
// plan-ofs WP7a: the run module (its control and the emergency stops), for e2e `ofs-pause`.
export { createRunModule, EmergencyStops, type RunModule } from './run/index.js';
// plan-ofs WP7b: the `operations` action's answer, for e2e `ofs-operations`.
export { operationsServed, operationsView } from './run/operations-view.js';
// v0.8 agentic defence (VS-6): the watch's run guard and reports, for the e2e suite and tools.
export { type DepWatchAppReport, maliciousRunGuard } from './watch/index.js';
// v0.4: the adapter choice by the `OTEL_*` variables (the e2e suite builds its exporter with it).
// v0.6: candidate A's parts over a microVM (the e2e suite wires the shipped seat box with it), and
// the reaper timer's period.
// v0.7 (request V7-10b §2): the key-route map and the budget (the e2e suite wires the shipped ones).
export {
  anthropicApiRoute,
  type BudgetWiring,
  budgetFor,
  DeployWiringError,
  // Decision 80: local mode's parts over a VM sandbox (the e2e suite wires the shipped ones).
  localModeParts,
  type ModelRouteWiring,
  modelRouteProblem,
  modelRoutesFor,
  seatBoxParts,
  startBudget,
  TelemetryConfigError,
  type TelemetryWiring,
  telemetryFromEnv,
} from './wiring.js';
