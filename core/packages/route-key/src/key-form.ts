// The key's form for both key routes (plan-v0.7 3.1; model access invariant 1; inv-63), and route
// `openrouter`'s slug form (inv-65). Only an API key of the route's own form is ever injected: a
// subscription or OAuth token, a refresh token, an admin key, a session cookie or any other bearer
// is refused at load as `key-form`. The check is on shape only: no message, error or log line
// holds the value or a fragment of it.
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

// ---- route `openrouter` (from the ahead package route-openrouter, V7-0) ----

/** OpenRouter API keys: `sk-or-v1-` and 64 lower-case hex digits. */
const OPENROUTER_KEY_RE = /^sk-or-v1-[0-9a-f]{64}$/;

function keyRefusal(message: string): Refusal {
  return { rule: 'key-form', message };
}

/**
 * Only an OpenRouter API key is accepted. Refused: a subscription or OAuth token (any
 * `sk-ant-o…` form), an Anthropic API key (with BYOK it is stored at OpenRouter, never here),
 * a JWT (federation is v0.8), anything with whitespace or of another shape.
 */
export function checkOpenRouterKey(value: string): Refusal | null {
  if (value.length === 0 || /\s/.test(value)) return keyRefusal('the key is empty or holds whitespace');
  if (value.startsWith('sk-ant-o')) return keyRefusal('a subscription or OAuth token is never a key');
  if (value.startsWith('sk-ant-')) {
    return keyRefusal('an Anthropic key belongs in OpenRouter as the BYOK key, not at the proxy');
  }
  if (/^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*$/.test(value)) {
    return keyRefusal('a federated token is not an API key (federation is a later rung)');
  }
  if (!OPENROUTER_KEY_RE.test(value)) return keyRefusal('not an OpenRouter API key');
  return null;
}

/** A concrete OpenRouter model slug: `author/model`, lower case, no variant suffix, no alias. */
const CONCRETE_SLUG_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/;

function slugRefusal(message: string): Refusal {
  return { rule: 'slug-forbidden', message };
}

/**
 * Refuses anything that lets OpenRouter pick the model or the host: `~` aliases (latest
 * resolution), `@preset/` (server-side model arrays and routing), `openrouter/*` (routers),
 * `:` variants (`:floor`, `:nitro` re-sort hosts; `:free`, `:online` change host or add a
 * plugin), Claude Code's `[1m]` suffix, lists, and any other non-concrete shape (S-487).
 */
export function checkSlug(slug: string): Refusal | null {
  if (slug.startsWith('~')) return slugRefusal('a ~ alias moves to a new model by itself');
  if (slug.includes('@preset')) return slugRefusal('a preset holds routing and fallbacks outside git');
  if (slug.startsWith('openrouter/')) return slugRefusal('an openrouter/* router picks the model');
  if (slug.includes(':')) return slugRefusal('a : variant changes the host or adds a plugin');
  if (!CONCRETE_SLUG_RE.test(slug)) return slugRefusal('not a concrete author/model slug');
  return null;
}
