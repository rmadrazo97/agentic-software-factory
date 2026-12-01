// Signature checks per source kind (TRG-2): an HMAC-SHA256 over the raw body bytes, compared in
// constant time. Header formats are parsed strictly; a malformed header never reaches the compare.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ALERT_HEADERS, alertSignedPrefix } from '@asf/api';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/** Constant-time equality of two SHA-256 digests. Lengths are public (always 32), so the early return leaks nothing. */
export function digestsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== 32 || b.length !== 32) return false;
  return timingSafeEqual(a, b);
}

function hmac(secret: Uint8Array, ...parts: Uint8Array[]): Buffer {
  const h = createHmac('sha256', secret);
  for (const p of parts) h.update(p);
  return h.digest();
}

/** Decodes `sha256=<64 lower-case hex>` (or the alert's `v1=<hex>`), else `null`. */
function parseTagged(header: string | undefined, tag: string): Buffer | null {
  if (header === undefined || !header.startsWith(`${tag}=`)) return null;
  const hex = header.slice(tag.length + 1);
  // Upper-case hex is refused rather than folded: GitHub sends lower case, our signer too.
  if (!SHA256_HEX_RE.test(hex)) return null;
  return Buffer.from(hex, 'hex');
}

// ---- GitHub ----
// Docs: "Validating webhook deliveries" (docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries):
// `X-Hub-Signature-256: sha256=` + hex HMAC-SHA256(secret, raw body); compare in constant time.
// The SHA-1 `X-Hub-Signature` is ignored. Neither `X-GitHub-Delivery` nor `X-GitHub-Event` is signed.

export const GITHUB_HEADERS = {
  signature: 'x-hub-signature-256',
  delivery: 'x-github-delivery',
  event: 'x-github-event',
} as const;

export function verifyGithubSignature(secret: Uint8Array, body: Uint8Array, header: string | undefined): boolean {
  const given = parseTagged(header, 'sha256');
  if (!given) return false;
  return digestsEqual(hmac(secret, body), given);
}

/** For tests and fakes: the header GitHub would send. */
export function signGithub(secret: Uint8Array | string, body: Uint8Array | string): string {
  const s = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : secret;
  const b = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  return `sha256=${hmac(s, b).toString('hex')}`;
}

// ---- alert (the factory's own scheme, for a client's sensor or CI step) ----
// Signed base: "asf-hook-v1\n<source>\n<timestamp>\n<delivery id>\n" followed by the raw body. The
// source, timestamp and delivery ID are all signed, so none can be swapped on a captured delivery,
// and one source's delivery cannot be replayed on another even if a secret were shared.

// The headers, the delivery ID pattern and the signed base live in `@asf/api` (`triggers.ts`) since
// the v1.x wave 1 contracts; re-exported here.
export { ALERT_DELIVERY_RE, ALERT_HEADERS } from '@asf/api';

export const ALERT_TIMESTAMP_RE = /^[1-9][0-9]{9}$/;

function alertBase(source: string, timestamp: string, deliveryId: string): Buffer {
  return Buffer.from(alertSignedPrefix(source, timestamp, deliveryId), 'utf8');
}

export function verifyAlertSignature(
  secret: Uint8Array,
  i: { source: string; timestamp: string; deliveryId: string; body: Uint8Array; header: string | undefined },
): boolean {
  const given = parseTagged(i.header, 'v1');
  if (!given) return false;
  return digestsEqual(hmac(secret, alertBase(i.source, i.timestamp, i.deliveryId), i.body), given);
}

/** The headers a sensor sends. Exported for client-side tooling and tests. */
export function signAlert(
  secret: Uint8Array | string,
  i: { source: string; timestamp: number; deliveryId: string; body: Uint8Array | string },
): Record<string, string> {
  const s = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : secret;
  const b = typeof i.body === 'string' ? Buffer.from(i.body, 'utf8') : i.body;
  const ts = String(Math.floor(i.timestamp));
  const sig = hmac(s, alertBase(i.source, ts, i.deliveryId), b).toString('hex');
  return {
    [ALERT_HEADERS.signature]: `v1=${sig}`,
    [ALERT_HEADERS.timestamp]: ts,
    [ALERT_HEADERS.delivery]: i.deliveryId,
  };
}
