// Random secrets, their digests and constant-time comparison. Every secret this package hands
// out (an OAuth state, a browser cookie, a confirm nonce, a link code) is kept only as its
// SHA-256, so a memory dump or a log line holds nothing usable.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function digest(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isSecretShape(s: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(s);
}

/** Crockford base32 without I, L, O, U: easy to read from a DM and type. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A link code: 10 symbols (50 bits) shown as `XXXXX-XXXXX`. */
export function newLinkCode(): string {
  let s = '';
  for (let i = 0; i < 10; i += 1) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Normalises what a person typed (case, spaces, dashes, look-alikes) to the code's canonical form; null if it cannot be one. */
export function normaliseLinkCode(typed: string): string | null {
  const s = typed.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]{10}$/.test(s)) return null;
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
