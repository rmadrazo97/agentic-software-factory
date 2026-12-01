// Key form and slug form for route `openrouter` (plan-v0.7 3.1; model access invariant 1; inv-63, inv-65).
// Every refusal's text is fixed: it never holds, quotes or hints at the value it refused.
import type { Refusal } from '@asf/seams';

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
