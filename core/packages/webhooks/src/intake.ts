// The intake: one function from an inbound delivery to a fixed outcome. Order of checks (TRG-2):
// method, known source, capacity, content type, header formats, declared length, capped read,
// signature (constant time), timestamp window, fixed shape, replay ledger, rate cap, wake-up.
// Until the signature passes nothing is parsed; nothing of a body is ever stored; the only output
// is a `WakeUp` with fixed fields.
//
// v0.8 agentic defence (TRG-2 amended; security README "Ingress and auth"): a `token` alert source
// sends only `Authorization: Bearer <secret>` and `Content-Type: application/json`. The token is
// compared in constant time before a byte of body is read; the delivery is the body's `alert_id`,
// kept in the ledger 7 days. A log-watch source's `app` field must be the source's app. A bad
// secret (signature or token) gives at most one `tamper.signal` per source and hour (every one is
// still counted). `onWake` may answer a verdict (`WakeVerdict`): the service's caps and checks.
//
// Agentic defence fixes (core/.build/review/defence-security.md 3 and 8, defence-correctness.md 9):
// the in-memory rate cap runs before the ledger claim, and a claim whose delivery did not wake
// (capped, rejected, ignored or failed) is released again, so the ledger only ever holds deliveries
// that woke: a leaked token cannot fill it with capped alerts, and a transient failure's retry is
// not a duplicate. In-flight deliveries are capped per source too, and a token source's token is
// checked before it takes a slot.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Clock, Telemetry } from '@asf/seams';
import { noopTelemetry, systemClock } from '@asf/seams';
import { checkDeclaredLength, readCapped } from './body.js';
import { HooksConfigError, LIMITS, type ResolvedHooks, type ResolvedSource, resolveHooksConfig } from './config.js';
import {
  type CapNotice,
  type DeliveryLedger,
  GITHUB_WAKE_EVENTS,
  type GithubWakeEvent,
  type HookSecretResolver,
  type RejectReason,
  type WakeUp,
  WEBHOOK_TAMPER_SIGNAL,
} from './contract.js';
import { HOUR_MS, OncePerWindow, SlidingCap } from './rate.js';
import { alertFields, githubLookup, parseJsonObject } from './shape.js';
import {
  ALERT_DELIVERY_RE,
  ALERT_HEADERS,
  ALERT_TIMESTAMP_RE,
  GITHUB_HEADERS,
  verifyAlertSignature,
  verifyGithubSignature,
} from './verify.js';

/** Telemetry and digest label for a request naming no configured source: never the request's text. */
export const UNKNOWN_SOURCE_LABEL = '*';

const GITHUB_DELIVERY_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const GITHUB_EVENT_RE = /^[a-z_]{1,64}$/;
const JSON_TYPE_RE = /^application\/json[ \t]*(;[ -~]*)?$/i;
/** `Authorization: Bearer <token>`: printable ASCII without spaces, at most 512 characters. */
const BEARER_RE = /^Bearer ([!-~]{1,512})$/;

/**
 * What the service answers for a wake-up (`onWake`). Nothing (`undefined`): woken. `capped`: the
 * source's caps refused it (counted, one notice per hour, 429). `duplicate`: the alert is known
 * already (as a ledger replay). `ignored`: authentic but nothing to do now (200). `{reject}`: a
 * check only the service can make failed (the rule is not in `rules.yaml`, the app's log watch is
 * off): rejected with that reason, no run.
 */
export type WakeVerdict =
  | undefined
  | 'capped'
  | 'duplicate'
  | 'ignored'
  | { reject: Extract<RejectReason, 'bad_shape' | 'unknown_source'> };

/** Constant-time equality of two tokens of any length: both are hashed first, so no length leaks. */
export function tokensEqual(given: Uint8Array, secret: Uint8Array): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

export interface InboundDelivery {
  method: string;
  /** The path segment after `/v1/hooks/`: untrusted text, only ever compared with configured names. */
  source: string;
  /** Lower-case header names, as Node's `IncomingHttpHeaders`. */
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: AsyncIterable<Uint8Array>;
}

export type IntakeResult =
  | { outcome: 'woken'; status: 202 }
  | { outcome: 'ignored'; status: 200 }
  | { outcome: 'duplicate'; status: 200 }
  | { outcome: 'capped'; status: 429 }
  | { outcome: 'error'; status: 500 }
  | { outcome: 'rejected'; status: 400 | 401 | 404 | 405 | 408 | 413 | 415 | 503; reason: RejectReason };

export interface SourceCounts {
  woken: number;
  ignored: number;
  capped: number;
  error: number;
  /** `replay` here counts duplicates. */
  rejected: Partial<Record<RejectReason, number>>;
  /** Rejections not sent to telemetry because of the per-hour throttle (still counted above). */
  telemetrySuppressed: number;
}

/**
 * The replay ledger, with `release`: forgets keys this intake claimed for a delivery that did not
 * wake. Without `release` (an older ledger) a claimed key stays until it expires, as before.
 */
export type ReleasableLedger = DeliveryLedger & {
  release?(source: string, keys: readonly string[]): Promise<void>;
};

export interface HookIntakeOptions {
  /** `DeployConfig.hooks` as loaded; validated here. Absent or no source: hooks are off. */
  config: unknown;
  secrets: HookSecretResolver;
  ledger: ReleasableLedger;
  /**
   * Receives each wake-up. Should only enqueue; a throw answers 500 and polling covers the miss. A
   * verdict (`WakeVerdict`) reports the service's own caps and checks.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: a plain `void` callback (v1.x's) stays valid.
  onWake: (w: WakeUp) => WakeVerdict | void | Promise<WakeVerdict | void>;
  onCapNotice?: (n: CapNotice) => void | Promise<void>;
  clock?: Clock;
  telemetry?: Telemetry;
  /** Deadline for reading one body. Default 10 s. */
  readTimeoutMs?: number;
  /**
   * Deliveries handled at once by the sources whose secret is checked only after the body is read
   * (GitHub, HMAC); more answer 503. Default 16. A token source's deliveries (token checked before a
   * slot is taken) use only their per-source slots. Bounds memory at
   * `(maxInFlight + token sources × maxInFlightPerSource) × maxBodyBytes`.
   */
  maxInFlight?: number;
  /** Deliveries of one source handled at once; more answer 503 (security review 8). Default 4. */
  maxInFlightPerSource?: number;
  /** `tamper.signal` spans per source label per hour; the rest are only counted. Default 30. */
  telemetryPerHour?: number;
}

export interface HookIntake {
  readonly listen: { host: string; port: number };
  readonly sourceNames: readonly string[];
  receive(d: InboundDelivery): Promise<IntakeResult>;
  /** Snapshot for the digest, per source name plus `UNKNOWN_SOURCE_LABEL`. */
  counts(): Record<string, SourceCounts>;
  resetCounts(): void;
}

const REJECT_STATUS: Record<Exclude<RejectReason, 'replay'>, 400 | 401 | 404 | 405 | 408 | 413 | 415 | 503> = {
  method: 405,
  unknown_source: 404,
  content_type: 415,
  too_large: 413,
  timeout: 408,
  aborted: 400,
  busy: 503,
  bad_headers: 400,
  bad_signature: 401,
  stale: 401,
  bad_shape: 400,
  ledger_full: 503,
};

function single(headers: InboundDelivery['headers'], name: string): string | undefined {
  const v = headers[name];
  return typeof v === 'string' ? v : undefined;
}

function toBytes(v: Uint8Array | string): Buffer {
  return typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v);
}

function emptyCounts(): SourceCounts {
  return { woken: 0, ignored: 0, capped: 0, error: 0, rejected: {}, telemetrySuppressed: 0 };
}

/**
 * Builds the intake, or returns `null` when hooks are off (no listener is to be bound). Resolves
 * every source's secret now and refuses to start if one is missing, short or shared.
 */
export async function createHookIntake(opts: HookIntakeOptions): Promise<HookIntake | null> {
  const cfg: ResolvedHooks | null = resolveHooksConfig(opts.config);
  if (!cfg) return null;
  const clock = opts.clock ?? systemClock;
  const telemetry = opts.telemetry ?? noopTelemetry;
  const readTimeoutMs = opts.readTimeoutMs ?? 10_000;
  const maxInFlight = opts.maxInFlight ?? 16;
  const maxInFlightPerSource = opts.maxInFlightPerSource ?? 4;
  const telemetryPerHour = opts.telemetryPerHour ?? 30;

  const secrets = new Map<string, Buffer>();
  const problems: string[] = [];
  const seenValues: Buffer[] = [];
  for (const src of cfg.sources.values()) {
    const raw = await opts.secrets(src.secretName, 'hook-secret');
    if (raw === undefined) {
      problems.push(`source "${src.name}": secret "${src.secretName}" is not in the credential registry`);
      continue;
    }
    const value = toBytes(raw);
    if (value.length < LIMITS.minSecretBytes) {
      problems.push(`source "${src.name}": secret "${src.secretName}" is shorter than ${LIMITS.minSecretBytes} bytes`);
      continue;
    }
    if (seenValues.some((v) => v.equals(value))) {
      problems.push(`source "${src.name}": secret "${src.secretName}" has the same value as another source's`);
      continue;
    }
    seenValues.push(value);
    secrets.set(src.name, value);
  }
  if (problems.length) throw new HooksConfigError(problems);

  const counts = new Map<string, SourceCounts>();
  const countsFor = (label: string): SourceCounts => {
    let c = counts.get(label);
    if (!c) {
      c = emptyCounts();
      counts.set(label, c);
    }
    return c;
  };
  const rateCap = new SlidingCap(HOUR_MS);
  const notices = new OncePerWindow(HOUR_MS);
  const telemetryCap = new SlidingCap(HOUR_MS);
  // A bad secret gives one `tamper.signal` per source and hour (security README); the rest are counted.
  const badSecretSignal = new OncePerWindow(HOUR_MS);
  let inFlight = 0;
  const inFlightOf = new Map<string, number>();

  const reject = (label: string, reason: RejectReason): IntakeResult => {
    const c = countsFor(label);
    c.rejected[reason] = (c.rejected[reason] ?? 0) + 1;
    const at = clock.now().getTime();
    const signal =
      reason === 'bad_signature' ? badSecretSignal.take(label, at) : telemetryCap.admit(label, telemetryPerHour, at);
    if (signal) {
      telemetry.event({
        event: 'tamper.signal',
        decision: reason === 'replay' ? 'duplicate' : 'rejected',
        reason,
        extras: { signal: WEBHOOK_TAMPER_SIGNAL, hook_source: label, hook_reason: reason },
      });
    } else c.telemetrySuppressed += 1;
    if (reason === 'replay') return { outcome: 'duplicate', status: 200 };
    return { outcome: 'rejected', status: REJECT_STATUS[reason], reason };
  };

  /** A token source's check: the secret before anything else of the request is used (`receive`). */
  const tokenOk = (d: InboundDelivery, secret: Buffer): boolean => {
    const m = BEARER_RE.exec(single(d.headers, 'authorization') ?? '');
    return m !== null && tokensEqual(Buffer.from(m[1] as string, 'utf8'), secret);
  };

  /** `handle` runs only after `receive` checked a token source's token. */
  async function handle(d: InboundDelivery, src: ResolvedSource, secret: Buffer): Promise<IntakeResult> {
    const label = src.name;
    const h = d.headers;
    const token = src.auth === 'token';
    if (!JSON_TYPE_RE.test(single(h, 'content-type') ?? '')) return reject(label, 'content_type');

    // Header formats, before a byte of body is read.
    let deliveryId = '';
    let event: string | undefined;
    let timestamp: string | undefined;
    // A token source sends nothing else: its delivery is the body's `alert_id`, read after the cap.
    if (!token && src.kind === 'github') {
      const id = single(h, GITHUB_HEADERS.delivery);
      event = single(h, GITHUB_HEADERS.event);
      if (!id || !GITHUB_DELIVERY_RE.test(id) || !event || !GITHUB_EVENT_RE.test(event)) {
        return reject(label, 'bad_headers');
      }
      if (single(h, GITHUB_HEADERS.signature) === undefined) return reject(label, 'bad_signature');
      deliveryId = id.toLowerCase();
    } else if (!token) {
      const id = single(h, ALERT_HEADERS.delivery);
      timestamp = single(h, ALERT_HEADERS.timestamp);
      if (!id || !ALERT_DELIVERY_RE.test(id) || !timestamp || !ALERT_TIMESTAMP_RE.test(timestamp)) {
        return reject(label, 'bad_headers');
      }
      if (single(h, ALERT_HEADERS.signature) === undefined) return reject(label, 'bad_signature');
      deliveryId = id;
    }

    // Size cap before parsing: the declared length first, then while streaming.
    const declared = checkDeclaredLength(single(h, 'content-length'), src.maxBodyBytes);
    if (declared && !declared.ok) return reject(label, declared.reason);
    const read = await readCapped(d.body, src.maxBodyBytes, readTimeoutMs);
    if (!read.ok) return reject(label, read.reason);
    const body = read.body;

    // Signature over the raw bytes, constant-time compare (a token source passed its check above).
    const signed =
      token ||
      (src.kind === 'github'
        ? verifyGithubSignature(secret, body, single(h, GITHUB_HEADERS.signature))
        : verifyAlertSignature(secret, {
            source: src.name,
            timestamp: timestamp as string,
            deliveryId,
            body,
            header: single(h, ALERT_HEADERS.signature),
          }));
    if (!signed) return reject(label, 'bad_signature');

    const now = clock.now();
    if (src.kind === 'alert' && !token) {
      const skewMs = Math.abs(now.getTime() - Number(timestamp) * 1000);
      if (skewMs > src.windowSeconds * 1000) return reject(label, 'stale');
    }

    // Fixed shape. The parsed object never leaves this function.
    const parsed = parseJsonObject(body);
    if (!parsed) return reject(label, 'bad_shape');
    let wake: WakeUp;
    const ledgerKeys: string[] = token ? [] : [`id:${deliveryId}`];
    if (src.kind === 'github') {
      if (!(GITHUB_WAKE_EVENTS as readonly string[]).includes(event as string)) {
        countsFor(label).ignored += 1;
        return { outcome: 'ignored', status: 200 };
      }
      const ev = event as GithubWakeEvent;
      const lookup = githubLookup(ev, parsed);
      if (!lookup) return reject(label, 'bad_shape');
      // GitHub does not sign the delivery ID: a captured body under a fresh ID is the same delivery.
      ledgerKeys.push(`body:${createHash('sha256').update(body).digest('hex')}`);
      wake = { kind: 'forge', forge: 'github', source: label, event: ev, deliveryId, receivedAt: now, lookup };
    } else {
      const fields = alertFields(src, parsed);
      if (!fields) return reject(label, 'bad_shape');
      // A log-watch alert names its own app: any other is rejected, not redirected (TRG-1, inv-90).
      if (src.logWatch && fields.app !== src.app) return reject(label, 'bad_shape');
      if (token) {
        // The tool's `alert_id` (unique per firing, spike LW-1) is the delivery and the ledger key.
        deliveryId = fields.alert_id as string;
        ledgerKeys.push(`alert:${deliveryId}`);
      }
      wake = { kind: 'alert', source: label, deliveryId, receivedAt: now, fields };
    }

    const capped = async (perHour: number): Promise<IntakeResult> => {
      countsFor(label).capped += 1;
      if (notices.take(label, now.getTime()) && opts.onCapNotice) {
        try {
          await opts.onCapNotice({ source: label, perHour, at: now });
        } catch {
          // A failed notice changes nothing about the delivery; the digest still counts it.
        }
      }
      return { outcome: 'capped', status: 429 };
    };
    // The rate cap before the ledger: a capped delivery claims nothing (security review 3).
    if (!rateCap.admit(label, src.perHour, now.getTime())) return capped(src.perHour);

    const claim = await opts.ledger.claim(label, ledgerKeys, new Date(now.getTime() + src.retentionMs));
    if (claim === 'seen') return reject(label, 'replay');
    if (claim === 'full') return reject(label, 'ledger_full');
    // A delivery that does not wake gives its keys back: the ledger holds woken deliveries only, and
    // the sender's retry after a failure is handled again, never answered as a duplicate.
    const unclaim = async (): Promise<void> => {
      if (!opts.ledger.release) return;
      try {
        await opts.ledger.release(label, ledgerKeys);
      } catch {
        // The key stays until it expires (as without `release`): a retry then reads as a duplicate.
      }
    };

    let verdict: WakeVerdict | undefined;
    try {
      verdict = (await opts.onWake(wake)) ?? undefined;
    } catch {
      await unclaim();
      countsFor(label).error += 1;
      return { outcome: 'error', status: 500 };
    }
    // The store knows it already: keep the key, so the next copy stops at the ledger.
    if (verdict === 'duplicate') return reject(label, 'replay');
    if (verdict !== undefined) await unclaim();
    if (verdict === 'capped') return capped(src.caps?.perHour ?? src.perHour);
    if (verdict === 'ignored') {
      countsFor(label).ignored += 1;
      return { outcome: 'ignored', status: 200 };
    }
    if (typeof verdict === 'object' && verdict !== null) return reject(label, verdict.reject);
    countsFor(label).woken += 1;
    return { outcome: 'woken', status: 202 };
  }

  return {
    listen: cfg.listen,
    sourceNames: [...cfg.sources.keys()],
    async receive(d: InboundDelivery): Promise<IntakeResult> {
      const src = cfg.sources.get(d.source);
      const secret = src ? secrets.get(src.name) : undefined;
      if (!src || !secret) return reject(UNKNOWN_SOURCE_LABEL, 'unknown_source');
      if (d.method !== 'POST') return reject(src.name, 'method');
      // A token source's token before a slot is taken: no body is read on a bad token, and
      // unauthenticated senders cannot hold its slots (security review 8).
      const token = src.auth === 'token';
      if (token && !tokenOk(d, secret)) return reject(src.name, 'bad_signature');
      const mine = inFlightOf.get(src.name) ?? 0;
      if (mine >= maxInFlightPerSource || (!token && inFlight >= maxInFlight)) return reject(src.name, 'busy');
      inFlightOf.set(src.name, mine + 1);
      if (!token) inFlight += 1;
      try {
        return await handle(d, src, secret);
      } finally {
        inFlightOf.set(src.name, (inFlightOf.get(src.name) ?? 1) - 1);
        if (!token) inFlight -= 1;
      }
    },
    counts(): Record<string, SourceCounts> {
      const out: Record<string, SourceCounts> = {};
      for (const [k, v] of counts) out[k] = { ...v, rejected: { ...v.rejected } };
      return out;
    },
    resetCounts(): void {
      counts.clear();
    },
  };
}
