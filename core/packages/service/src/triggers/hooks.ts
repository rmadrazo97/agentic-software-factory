// v0.8 agentic defence (plan-v0.8-security §5 VS-1; TRG, security README "Ingress and auth"): the
// service's side of `POST /v1/hooks/<source>`. `@asf/webhooks` owns the listener and every check
// before a wake-up (POST only, 8 KiB for alerts, the token or signature before parsing, the fixed
// fields, the replay ledger, one `tamper.signal` per source and hour for a bad secret); this module
// gives it the store's durable ledger (`hook_deliveries`, 7 days for `alert_id`), the registry's
// secrets, and the wake-up handler (alert.ts). VS-6 binds it: `createHookIntake(hooksIntakeOptions(…))`
// then `listenHooks`, only when this returns options (off otherwise: no listener, inv-X-1).
import type { CapNotice, DeliveryLedger, HooksConfig, SecretResolver, TriggerStore, WakeUp } from '@asf/api';
import type { Clock, Telemetry } from '@asf/seams';
import { type AlertCtx, type AlertVerdict, handleAlert } from './alert.js';

/** The ledger with `release` (`@asf/webhooks`' `ReleasableLedger`, the same shape). */
export type ReleasableLedger = DeliveryLedger & {
  release?(source: string, keys: readonly string[]): Promise<void>;
};

/**
 * The replay ledger over `TriggerStore.claimHookDelivery` (durable across restarts), with the
 * store's `releaseHookDelivery` when it has it (`@asf/store`; security review 3, correctness review
 * 9): a delivery that did not wake gives its keys back, so the ledger holds woken deliveries only.
 */
export function hookLedger(
  triggers: Pick<TriggerStore, 'claimHookDelivery'> & {
    releaseHookDelivery?(i: { source: string; keys: readonly string[] }): Promise<void>;
  },
): ReleasableLedger {
  const release = triggers.releaseHookDelivery;
  return {
    claim: (source, keys, expiresAt) => triggers.claimHookDelivery({ source, keys, expiresAt }),
    ...(release
      ? { release: (source: string, keys: readonly string[]) => release.call(triggers, { source, keys }) }
      : {}),
  };
}

/** Deletes expired ledger rows (the loop's timer, VS-6); returns how many. */
export function purgeHookLedger(triggers: Pick<TriggerStore, 'purgeHookDeliveries'>, now: Date): Promise<number> {
  return triggers.purgeHookDeliveries(now);
}

/** True when `DeployConfig.hooks` names at least one source (else nothing is bound, nothing read). */
export function hooksOn(hooks: HooksConfig | undefined | null): hooks is HooksConfig {
  return hooks !== undefined && hooks !== null && Array.isArray(hooks.sources) && hooks.sources.length > 0;
}

/** The options `@asf/webhooks`' `createHookIntake` takes, as the service fills them. */
export interface HooksIntakeOptions {
  config: HooksConfig;
  secrets: (name: string, kind: 'hook-secret') => Promise<Uint8Array | undefined>;
  ledger: ReleasableLedger;
  onWake: (w: WakeUp) => Promise<AlertVerdict>;
  onCapNotice?: (n: CapNotice) => void | Promise<void>;
  clock: Clock;
  telemetry: Telemetry;
}

export interface HooksDeps {
  /** `DeployConfig.hooks`; absent or no source: off. */
  hooks: HooksConfig | undefined;
  /** `ServiceContext.defence.triggers`; absent: off (no durable ledger, no alert run). */
  triggers: TriggerStore | undefined;
  /** The credential registry's resolver for `hook-secret` entries (never logged). */
  secrets: SecretResolver;
  /** TRG-6's one notice per source and hour (VS-6: the existing `tamper.signal` page). */
  onCapNotice?: (n: CapNotice) => void | Promise<void>;
  /** A forge wake-up (TRG-5): a hint to poll now. Absent: acknowledged and ignored (polling covers it). */
  onForgeWake?: (w: Extract<WakeUp, { kind: 'forge' }>) => void | Promise<void>;
}

/**
 * The intake's options, or null when hooks are off (no source, or no trigger store): the caller
 * then binds no listener. The intake itself refuses a bad config or a missing, short or shared
 * secret at start (fail closed).
 */
export function hooksIntakeOptions(
  ctx: Omit<AlertCtx, 'triggers' | 'hooks'> & { clock: Clock; telemetry: Telemetry },
  deps: HooksDeps,
): HooksIntakeOptions | null {
  const { hooks, triggers } = deps;
  if (!hooksOn(hooks) || !triggers) return null;
  const alertCtx: AlertCtx = { ...ctx, triggers, hooks };
  return {
    config: hooks,
    secrets: (name, kind) => deps.secrets(name, kind),
    ledger: hookLedger(triggers),
    onWake: async (w) => {
      if (w.kind === 'alert') {
        try {
          return await handleAlert(alertCtx, w);
        } catch (e) {
          // The intake answers 500 and gives the keys back; the operator log names the error only.
          ctx.log.error('alert.failed', { source: w.source, error: e instanceof Error ? e.name : 'unknown' });
          throw e;
        }
      }
      if (!deps.onForgeWake) return 'ignored';
      await deps.onForgeWake(w);
      return undefined;
    },
    ...(deps.onCapNotice ? { onCapNotice: deps.onCapNotice } : {}),
    clock: ctx.clock,
    telemetry: ctx.telemetry,
  };
}
