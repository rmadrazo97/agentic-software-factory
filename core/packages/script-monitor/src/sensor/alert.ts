// The alert the sensor posts to the factory's `alert` trigger: fixed fields only (TRG-1: ID, hex,
// number, yes or no), so the payload holds no prose, no URL and no script byte. Signed with the
// TRG scheme of `@asf/webhooks` (request ahead-v1x-webhooks §6), re-implemented here because the
// sensor is one dependency-free file in the client's CI; a test checks both agree byte for byte.
import { createHmac } from 'node:crypto';
import type { FetchLike } from './fetch.js';

/**
 * The alert's fields, in the order they are serialised. The factory's hook source for the sensor
 * declares exactly these (`SCRIPT_MONITOR_ALERT_FIELDS` in the ops half), all required.
 */
export interface ScriptAlert {
  /** The inventory ID. */
  readonly script: string;
  readonly old_hash: string;
  readonly new_hash: string;
  /** The CI run that saw the change (digits). */
  readonly sensor_run: string;
  /** The sensor's own pull request with the new copy. */
  readonly pr: number;
  readonly old_bytes: number;
  readonly new_bytes: number;
  /** The copy names a host the inventory does not. */
  readonly new_host: boolean;
  /** The inventory marks the script critical (payment, login, 3-D Secure). */
  readonly critical: boolean;
}

export const ALERT_FIELD_ORDER = [
  'script',
  'old_hash',
  'new_hash',
  'sensor_run',
  'pr',
  'old_bytes',
  'new_bytes',
  'new_host',
  'critical',
] as const satisfies readonly (keyof ScriptAlert)[];

/** TRG's alert header names and signed base (`asf-hook-v1\n<source>\n<unix s>\n<delivery>\n` + body). */
export const ALERT_HEADER_NAMES = {
  signature: 'x-asf-signature',
  delivery: 'x-asf-delivery',
  timestamp: 'x-asf-timestamp',
} as const;

export function alertBody(a: ScriptAlert): Uint8Array {
  const o: Record<string, unknown> = {};
  for (const k of ALERT_FIELD_ORDER) o[k] = a[k];
  return new TextEncoder().encode(JSON.stringify(o));
}

/**
 * The delivery ID: one per script and new hash, so a repeat of the same change is the same
 * delivery (the factory's ledger answers `duplicate`) and a new hash is a new one.
 */
export const alertDeliveryId = (a: Pick<ScriptAlert, 'script' | 'new_hash'>): string =>
  `sm.${a.script}.${a.new_hash.slice(0, 32)}`;

export function signAlertHeaders(
  secret: Uint8Array,
  i: { source: string; unixSeconds: number; deliveryId: string; body: Uint8Array },
): Record<string, string> {
  const ts = String(Math.floor(i.unixSeconds));
  const mac = createHmac('sha256', secret)
    .update(Buffer.from(`asf-hook-v1\n${i.source}\n${ts}\n${i.deliveryId}\n`, 'utf8'))
    .update(i.body)
    .digest('hex');
  return {
    [ALERT_HEADER_NAMES.signature]: `v1=${mac}`,
    [ALERT_HEADER_NAMES.timestamp]: ts,
    [ALERT_HEADER_NAMES.delivery]: i.deliveryId,
  };
}

export type AlertPostResult = 'accepted' | 'capped' | 'refused' | 'unreachable';

/**
 * Posts one alert. 2xx is accepted (TRG answers 200 for a repeated delivery, also fine); 429 is
 * the factory's own cap (counted there); anything else, or no answer, is `unreachable` or
 * `refused` and opens the "factory did not answer" issue. The answer's body is never read.
 */
export async function postAlert(
  fetch: FetchLike,
  target: { url: string; source: string },
  secret: Uint8Array,
  alert: ScriptAlert,
  now: Date,
  timeoutMs: number,
): Promise<AlertPostResult> {
  const body = alertBody(alert);
  const headers = signAlertHeaders(secret, {
    source: target.source,
    unixSeconds: now.getTime() / 1000,
    deliveryId: alertDeliveryId(alert),
    body,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target.url, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: { ...headers, 'content-type': 'application/json' },
      body,
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 200 && res.status < 300) return 'accepted';
    if (res.status === 429) return 'capped';
    return 'refused';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}
