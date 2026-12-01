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
export { MODULE_ORDER, type ServiceParts, type ServicePartsFactory, SWEEP_EVERY_MS } from './loop.js';
export { jsonLogger, main, ServiceStartError, type StartOptions, startService } from './main.js';
// v0.4: the adapter choice by the `OTEL_*` variables (the e2e suite builds its exporter with it).
export { TelemetryConfigError, type TelemetryWiring, telemetryFromEnv } from './wiring.js';
