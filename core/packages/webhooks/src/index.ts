// @asf/webhooks: signed inbound webhook intake for the v1.x TRG module. Off unless
// `DeployConfig.hooks` names a source; its only output is a fixed-field `WakeUp`.
export { checkDeclaredLength, readCapped } from './body.js';
export {
  DEFAULTS,
  HooksConfigError,
  LIMITS,
  type ResolvedHooks,
  type ResolvedSource,
  resolveHooksConfig,
} from './config.js';
export * from './contract.js';
export { HOOKS_PATH_PREFIX, type HooksServer, hooksRequestListener, listenHooks } from './http.js';
export {
  createHookIntake,
  type HookIntake,
  type HookIntakeOptions,
  type InboundDelivery,
  type IntakeResult,
  type SourceCounts,
  UNKNOWN_SOURCE_LABEL,
} from './intake.js';
export { MemoryDeliveryLedger } from './ledger.js';
export {
  ALERT_HEADERS,
  digestsEqual,
  GITHUB_HEADERS,
  signAlert,
  signGithub,
  verifyAlertSignature,
  verifyGithubSignature,
} from './verify.js';
