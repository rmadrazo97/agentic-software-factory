// @asf/webhooks: signed inbound webhook intake for TRG (v0.8 agentic defence: the alert half and
// token auth). Off unless `DeployConfig.hooks` names a source; its only output is a fixed-field
// `WakeUp`.
export { checkDeclaredLength, readCapped } from './body.js';
export {
  DEFAULTS,
  HooksConfigError,
  isLogWatchFields,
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
  tokensEqual,
  UNKNOWN_SOURCE_LABEL,
  type WakeVerdict,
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
