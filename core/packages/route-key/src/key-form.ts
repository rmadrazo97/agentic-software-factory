// The key's form for both key routes (plan-v0.7 3.1; model access invariant 1; inv-63), and route
// `openrouter`'s slug form (inv-65). Only an API key of the route's own form is ever injected: a
// subscription or OAuth token, a refresh token, an admin key, a session cookie or any other bearer
// is refused at load as `key-form`. The check is on shape only: no message, error or log line
// holds the value or a fragment of it.
import type { Refusal } from '@asf/seams';

// One key-form check for the route and the CLI (request V7-8 §1): the checks live in `@asf/api`.
export { checkAnthropicKey, checkOpenRouterKey } from '@asf/seams';

/**
 * The value the harness holds instead of a key (plan 3.1, spike KR-2): fixed, public, and refused by
 * `checkAnthropicKey`, so it can never be mistaken for, or loaded as, a key.
 */
export const KEY_PLACEHOLDER = 'asf-placeholder-the-key-is-held-at-the-proxy';

// ---- route `openrouter`'s slug form ----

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
