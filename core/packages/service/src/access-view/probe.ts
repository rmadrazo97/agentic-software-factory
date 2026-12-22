// The Security & access screen's device-flow check (spec SA/RV §5.1 `accessChecks`): whether a
// GitHub App lets anyone start a device-code sign-in with its public client ID. The sign-in App may
// have it on; the review App must have it off (threat 14: device-code phishing of a review token).
//
// - The same request `factory setup signin` and `factory doctor` make (`probeDeviceFlow`, CLI
//   `signin-app.ts`): `POST https://github.com/login/device/code` with the public client ID only, no
//   secret, no user. Reimplemented here because the service does not import the CLI.
// - At most once per 15 minutes per client, single-flight, 5 s limit. A failed probe is cached too
//   (`not-known`), so a GitHub outage is not probed on every screen read.
// - Nothing from GitHub's answer is kept but the state; the log gets a code, never the client ID.
import type { DeviceFlowState } from '@asf/api';

/** How long one probe's answer is reused (spec §5.1: at most once per 15 minutes per client). */
export const PROBE_CACHE_MS = 15 * 60_000;
/** How long one probe may take (spec §5.1). */
export const PROBE_TIMEOUT_MS = 5_000;

export const DEVICE_CODE_URL = 'https://github.com/login/device/code';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface DeviceFlowProbeDeps {
  fetch: FetchLike;
  /** Milliseconds since the epoch. */
  now: () => number;
  timeoutMs?: number;
  cacheMs?: number;
}

export interface DeviceFlowReading {
  state: DeviceFlowState;
  /** When the probe that gave `state` started. */
  at: number;
}

/** One device-code request: `on`, `off`, or `not-known` (unreachable, unknown client, any other answer). */
export async function probeDeviceFlowOnce(
  f: FetchLike,
  clientId: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<DeviceFlowState> {
  let res: Response;
  try {
    res = await f(DEVICE_CODE_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
  } catch {
    return 'not-known';
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const b = (typeof body === 'object' && body !== null ? body : {}) as { device_code?: unknown; error?: unknown };
  if (res.ok && typeof b.device_code === 'string') return 'on';
  if (b.error === 'device_flow_disabled') return 'off';
  return 'not-known';
}

/** A probe per client ID, cached `PROBE_CACHE_MS` (failures included), single-flight. */
export function createDeviceFlowProbe(deps: DeviceFlowProbeDeps): (clientId: string) => Promise<DeviceFlowReading> {
  const cacheMs = deps.cacheMs ?? PROBE_CACHE_MS;
  const done = new Map<string, DeviceFlowReading>();
  const pending = new Map<string, Promise<DeviceFlowReading>>();
  return async (clientId) => {
    const hit = done.get(clientId);
    const now = deps.now();
    if (hit && now - hit.at >= 0 && now - hit.at < cacheMs) return hit;
    const inFlight = pending.get(clientId);
    if (inFlight) return inFlight;
    const p = (async () => {
      const at = deps.now();
      const state = await probeDeviceFlowOnce(deps.fetch, clientId, deps.timeoutMs);
      const reading = { state, at };
      done.set(clientId, reading);
      return reading;
    })().finally(() => pending.delete(clientId));
    pending.set(clientId, p);
    return p;
  };
}
