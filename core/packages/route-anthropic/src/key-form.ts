// The key's form (plan 3.1; model access invariant 1; inv-63). Only an Anthropic API key is ever
// injected. A subscription or OAuth token, a refresh token, an admin key, a session cookie or any
// other bearer is refused at load as `key-form`. The check is on shape only: no message, error or
// log line holds the value or a fragment of it.
import type { Refusal } from '@asf/seams';

/** Prefix of every Anthropic credential; the next segment names its kind. */
const ANTHROPIC_PREFIX = 'sk-ant-';

/**
 * An API key: `sk-ant-api<2 digits>-` and a body of base64url characters. The body length is not
 * pinned (the provider may change it), only a floor that no placeholder reaches.
 */
const API_KEY_RE = /^sk-ant-api\d{2}-[A-Za-z0-9_-]{40,400}$/;

/** Kinds that are never a model key, by the segment after `sk-ant-`. Fixed text, never the value. */
const REFUSED_KINDS: ReadonlyArray<{ re: RegExp; message: string }> = [
  { re: /^oat\d{2}-/, message: 'A subscription OAuth token is not an API key (model access invariant 1).' },
  { re: /^ort\d{2}-/, message: 'An OAuth refresh token is not an API key (model access invariant 1).' },
  { re: /^admin\d{2}-/, message: 'An Admin API key is not a model key: it would give the proxy the organisation.' },
  { re: /^sid\d{2}-/, message: 'A console session credential is not an API key.' },
];

const refusal = (message: string): Refusal => ({ rule: 'key-form', message });

/** Returns null for an Anthropic API key, else one `key-form` refusal with fixed text. */
export function checkAnthropicKey(value: string): Refusal | null {
  if (typeof value !== 'string' || value.length === 0) return refusal('The key is empty.');
  // Whitespace or a control character would let a value smuggle a second header line.
  if (/[\s\p{Cc}]/u.test(value)) return refusal('The key holds whitespace or a control character.');
  if (/^bearer\b/i.test(value)) return refusal('Give the key itself, without an Authorization scheme.');
  if (/^eyJ/.test(value)) return refusal('A JWT is a federated or OAuth token, not an API key.');
  if (!value.startsWith(ANTHROPIC_PREFIX)) return refusal('Not an Anthropic API key (expected the API-key form).');
  const kind = value.slice(ANTHROPIC_PREFIX.length);
  for (const k of REFUSED_KINDS) if (k.re.test(kind)) return refusal(k.message);
  if (!API_KEY_RE.test(value)) return refusal('Not an Anthropic API key (expected the API-key form).');
  return null;
}

/**
 * The value the harness holds instead of a key (plan 3.1, spike KR-2): fixed, public, and refused by
 * `checkAnthropicKey`, so it can never be mistaken for, or loaded as, a key.
 */
export const KEY_PLACEHOLDER = 'asf-placeholder-the-key-is-held-at-the-proxy';
