// The key's form, for `factory credential check` (plan-v0.7 3.1; model access invariant 1; inv-63).
// A local copy of `@asf/route-key`'s `checkAnthropicKey` and `checkOpenRouterKey`: the CLI may import
// `api`, `spec` and `launcher` only (depcruise `cli-imports-api-spec-launcher`), so request V7-8 asks
// for both checks in `@asf/api`, where this file is then replaced by an import. Until then the
// service's own `checkKey` at load stays the gate; this only tells the person early. The check is on
// shape only: no message holds the value or a fragment of it.
import type { KeyRouteName } from '@asf/api';

export interface KeyFormRefusal {
  rule: 'key-form';
  message: string;
}

const refusal = (message: string): KeyFormRefusal => ({ rule: 'key-form', message });

const ANTHROPIC_PREFIX = 'sk-ant-';
const API_KEY_RE = /^sk-ant-api\d{2}-[A-Za-z0-9_-]{40,400}$/;
const REFUSED_KINDS: ReadonlyArray<{ re: RegExp; message: string }> = [
  { re: /^oat\d{2}-/, message: 'A subscription OAuth token is not an API key (model access invariant 1).' },
  { re: /^ort\d{2}-/, message: 'An OAuth refresh token is not an API key (model access invariant 1).' },
  { re: /^admin\d{2}-/, message: 'An Admin API key is not a model key: it would give the proxy the organisation.' },
  { re: /^sid\d{2}-/, message: 'A console session credential is not an API key.' },
];

/** Route `anthropic-api`: null for an Anthropic API key, else one `key-form` refusal (fixed text). */
export function checkAnthropicKey(value: string): KeyFormRefusal | null {
  if (value.length === 0) return refusal('The key is empty.');
  if (/[\s\p{Cc}]/u.test(value)) return refusal('The key holds whitespace or a control character.');
  if (/^bearer\b/i.test(value)) return refusal('Give the key itself, without an Authorization scheme.');
  if (/^eyJ/.test(value)) return refusal('A JWT is a federated or OAuth token, not an API key.');
  if (!value.startsWith(ANTHROPIC_PREFIX)) return refusal('Not an Anthropic API key (expected the API-key form).');
  const kind = value.slice(ANTHROPIC_PREFIX.length);
  for (const k of REFUSED_KINDS) if (k.re.test(kind)) return refusal(k.message);
  if (!API_KEY_RE.test(value)) return refusal('Not an Anthropic API key (expected the API-key form).');
  return null;
}

const OPENROUTER_KEY_RE = /^sk-or-v1-[0-9a-f]{64}$/;

/** Route `openrouter`: null for an OpenRouter API key, else one `key-form` refusal (fixed text). */
export function checkOpenRouterKey(value: string): KeyFormRefusal | null {
  if (value.length === 0 || /\s/.test(value)) return refusal('the key is empty or holds whitespace');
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

export const KEY_CHECKS: Readonly<Record<KeyRouteName, (value: string) => KeyFormRefusal | null>> = {
  'anthropic-api': checkAnthropicKey,
  openrouter: checkOpenRouterKey,
};
