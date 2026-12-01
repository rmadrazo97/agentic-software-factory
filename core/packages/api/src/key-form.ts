// The key's form for both key routes (plan-v0.7 3.1; model access invariant 1; inv-63), in one
// place for the route (`route-key`'s `checkKey`) and for `factory credential check` (request V7-8
// §1: the CLI may import only `api`, `spec` and `launcher`). Only an API key of the route's own form
// is ever injected: a subscription or OAuth token, a refresh token, an admin key, a session
// credential or any other bearer is refused as `key-form`. Shape only: no message holds the value or
// a fragment of it. Also the variable names each key route hands the harness (request V7-7 §1), so
// the route's contract and the harness's launch check agree on one list.
import type { KeyRouteName } from './states.js';

/** A refusal of the key's form: fixed text, never the value. */
export interface KeyFormRefusal {
  rule: 'key-form';
  message: string;
}

const refusal = (message: string): KeyFormRefusal => ({ rule: 'key-form', message });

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

/** Route `anthropic-api`: null for an Anthropic API key, else one `key-form` refusal (fixed text). */
export function checkAnthropicKey(value: string): KeyFormRefusal | null {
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

/** OpenRouter API keys: `sk-or-v1-` and 64 lower-case hex digits. */
const OPENROUTER_KEY_RE = /^sk-or-v1-[0-9a-f]{64}$/;

/**
 * Route `openrouter`: only an OpenRouter API key. Refused: a subscription or OAuth token (any
 * `sk-ant-o…` form), an Anthropic API key (with BYOK it is stored at OpenRouter, never here), a JWT
 * (federation is v0.8), anything with whitespace or of another shape.
 */
export function checkOpenRouterKey(value: string): KeyFormRefusal | null {
  if (typeof value !== 'string' || value.length === 0 || /[\s\p{Cc}]/u.test(value)) {
    return refusal('the key is empty or holds whitespace');
  }
  if (value.startsWith('sk-ant-o')) return refusal('a subscription or OAuth token is never a key');
  if (value.startsWith('sk-ant-')) {
    return refusal('an Anthropic key belongs in OpenRouter as the BYOK key, not at the proxy');
  }
  if (/^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*$/.test(value)) {
    return refusal('a federated token is not an API key (federation is a later rung)');
  }
  if (!OPENROUTER_KEY_RE.test(value)) return refusal('not an OpenRouter API key');
  return null;
}

/** The key-form check of each key route. */
export const KEY_FORM_CHECKS: Readonly<Record<KeyRouteName, (value: string) => KeyFormRefusal | null>> = {
  'anthropic-api': checkAnthropicKey,
  openrouter: checkOpenRouterKey,
};

/**
 * What each key route's `prepare` hands the harness (request ahead-v07-openrouter §7): exactly these
 * variables, every one of them. Spike KR-2 confirms the names on the pinned CLI.
 */
export const KEY_ROUTE_ENV_KEYS: Readonly<Record<KeyRouteName, readonly string[]>> = {
  'anthropic-api': ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'],
  openrouter: [
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_MODEL',
    'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL',
    'ANTHROPIC_DEFAULT_HAIKU_MODEL',
    'CLAUDE_CODE_SUBAGENT_MODEL',
    'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  ],
};

/** The one credential variable of each route. Its value is a placeholder, never a key (inv-62). */
export const KEY_ROUTE_CREDENTIAL_ENV: Readonly<Record<KeyRouteName, string>> = {
  'anthropic-api': 'ANTHROPIC_API_KEY',
  openrouter: 'ANTHROPIC_AUTH_TOKEN',
};

/**
 * The form of every route's placeholder (`route-key`'s `KEY_PLACEHOLDER`, `PLACEHOLDER_CREDENTIAL`).
 * A value of any other form in a route's credential variable could be a real key that leaked into
 * the route's output: a harness refuses it, so no key reaches the microVM through its environment.
 */
export const KEY_PLACEHOLDER_RE = /^asf-placeholder-[a-z0-9-]{1,80}$/;
