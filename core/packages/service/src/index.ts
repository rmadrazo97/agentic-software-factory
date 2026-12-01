// @asf/service (C2): `startService` is the only entry (plan §4). Modules talk through `context.ts`.
export { buildConfigView, createAppliedConfig, type FactoryConfig } from './apply.js';
export {
  checkPostgresUrl,
  defaultServiceConfigPath,
  loadServiceConfig,
  parseServiceConfig,
  readApiToken,
  ServiceConfigError,
} from './config.js';
export * from './context.js';
export { createHealth, type HealthDeps, type HealthProbe } from './health.js';
export { MAX_BODY_BYTES } from './http.js';
export {
  createReaperTimer,
  MODULE_ORDER,
  type ServiceParts,
  type ServicePartsFactory,
  SWEEP_EVERY_MS,
} from './loop.js';
export { jsonLogger, main, ServiceStartError, type StartOptions, startService } from './main.js';
// v0.4: the adapter choice by the `OTEL_*` variables (the e2e suite builds its exporter with it).
// v0.6: candidate A's parts over a microVM (the e2e suite wires the shipped seat box with it), and
// the reaper timer's period.
export {
  DeployWiringError,
  seatBoxParts,
  TelemetryConfigError,
  type TelemetryWiring,
  telemetryFromEnv,
} from './wiring.js';
