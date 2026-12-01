// The TRG contract names this package implements. They live in `@asf/api` (`triggers.ts`) since the
// v1.x wave 1 contracts (V1x contracts design D4) and are re-exported here for this package's
// callers. The one local type is the intake's secret resolver: the service passes api's
// `SecretResolver` (D2), which fits it.
export {
  ALERT_FIELD_KINDS,
  type AlertFieldKind,
  type AlertFieldSpec,
  type AlertFieldValue,
  type AlertWakeUp,
  type CapNotice,
  type DeliveryLedger,
  type ForgeWakeUp,
  GITHUB_WAKE_EVENTS,
  type GithubWakeEvent,
  HOOK_SOURCE_KINDS,
  type HookSourceConfig,
  type HookSourceKind,
  type HooksConfig,
  REJECT_REASONS,
  type RejectReason,
  type WakeUp,
  WEBHOOK_TAMPER_SIGNAL,
} from '@asf/api';

/**
 * Resolves a hook source's `secret` (a credential-registry name of kind `hook-secret`, D2) to its
 * value. `undefined` = not registered, which fails `createHookIntake` (fail closed at start, not
 * per request). api's `SecretResolver` is assignable to it.
 */
export type HookSecretResolver = (
  registryName: string,
  kind: 'hook-secret',
) => Promise<Uint8Array | string | undefined>;
