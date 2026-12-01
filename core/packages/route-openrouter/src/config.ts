// Route `openrouter` configuration (plan-v0.7 3.1, §11, §12 OR-1; model access "OpenRouter rules").
//
// Off unless configured: no config, `enabled` not true, or spike OR-1 or T-1 not passed, and the
// route does not exist. Every safety setting is explicit: no field has a default, every field
// is required, and an unknown field is refused. The BYOK switches and the account's training,
// logging and cache settings live in OpenRouter's console, not in git, so the config records
// what a person read there (like `DeployConfig.modelAccount`, plan 3.4) and the route refuses to
// exist unless each reads safe. The proxy also pins each request (see `openrouter.ts`).
import type { Refusal } from '@asf/seams';
import { checkOpenRouterKey, checkSlug } from './key-form.js';

export type SpikeResult = 'passed' | 'failed' | 'open';

export interface OpenRouterRouteConfig {
  /** Must be `true`: the route is off unless a person turned it on by pull request. */
  enabled: true;
  /** Spike S7 results (core/spikes/s7/RESULTS.md). Both must be `passed` (plan 3.1: body reading needs T-1; the drift check needs OR-1). */
  spikes: { or1: SpikeResult; t1: SpikeResult };
  /** The tier's concrete slug from the model map, e.g. `anthropic/claude-sonnet-5.5`. */
  model: string;
  /** Extra concrete slugs the harness may call (spike KR-2). May be empty; never defaulted. */
  helperModels: string[];
  /** The one upstream: `slug` goes in `provider.only`; `answersAs` is how an answer names it (OR-1). */
  upstream: { slug: string; answersAs: string };
  /** The SDS secret name the proxy injects. Never the key itself. */
  secretRef: string;
  /** The BYOK switches (S-488). All three must read true. */
  byok: {
    /** "Never use any other provider or key for this key's models" (`is_exclusive`). */
    exclusive: boolean;
    /** `include_byok_in_limit` on the OpenRouter key: off, the key limit counts nothing. */
    includeInKeyLimit: boolean;
    /** "Include BYOK spend" on the workspace budget. */
    includeInWorkspaceBudget: boolean;
  };
  /** Account and workspace settings, read in the console (model access: checklist lines). */
  account: {
    training: 'off' | 'on';
    promptLogging: 'off' | 'on';
    responseCache: 'off' | 'on';
    /** Zero-data-retention routing: either value, but stated. Sent as `provider.zdr`. */
    zdr: boolean;
    /** The day a person read these settings, `YYYY-MM-DD`. */
    checkedOn: string;
  };
}

/** A check older than this is a "Needs you" line (plan 3.4's 35 days, ours). */
export const ACCOUNT_CHECK_MAX_AGE_DAYS = 35;

export type LoadedConfig =
  | { on: true; config: OpenRouterRouteConfig; needsYou: Refusal[] }
  | { on: false; refusals: Refusal[] };

type Json = Record<string, unknown>;
function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const SHAPE: Record<string, readonly string[]> = {
  '': ['enabled', 'spikes', 'model', 'helperModels', 'upstream', 'secretRef', 'byok', 'account'],
  spikes: ['or1', 't1'],
  upstream: ['slug', 'answersAs'],
  byok: ['exclusive', 'includeInKeyLimit', 'includeInWorkspaceBudget'],
  account: ['training', 'promptLogging', 'responseCache', 'zdr', 'checkedOn'],
};

function shapeRefusals(raw: Json): Refusal[] {
  const out: Refusal[] = [];
  for (const [where, keys] of Object.entries(SHAPE)) {
    const obj = where === '' ? raw : raw[where];
    const at = where === '' ? 'openrouter' : `openrouter.${where}`;
    if (!isObject(obj)) {
      if (where !== '') out.push({ rule: 'config-missing', message: `${at} is required` });
      continue;
    }
    for (const k of Object.keys(obj)) {
      if (!keys.includes(k)) out.push({ rule: 'config-unknown-key', message: `${at}: no field "${k}"` });
    }
    for (const k of keys) {
      if (!(k in obj)) out.push({ rule: 'config-missing', message: `${at}.${k} is required (no defaults)` });
    }
  }
  return out;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SECRET_REF_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UPSTREAM_SLUG_RE = /^[a-z0-9][a-z0-9._/-]*$/;

/**
 * Reads the route's config. `on: false` with the reasons when absent, off, or unsafe; `needsYou`
 * holds lines a person should act on that do not turn the route off (a stale console check).
 */
export function loadOpenRouterConfig(raw: unknown, now: Date): LoadedConfig {
  if (raw === undefined || raw === null) {
    return { on: false, refusals: [{ rule: 'route-off', message: 'route openrouter is not configured' }] };
  }
  if (!isObject(raw))
    return { on: false, refusals: [{ rule: 'config-shape', message: 'openrouter must be an object' }] };
  const out = shapeRefusals(raw);
  if (out.length > 0) return { on: false, refusals: out };
  const c = raw as unknown as OpenRouterRouteConfig;

  if (c.enabled !== true) out.push({ rule: 'route-off', message: 'openrouter.enabled is not true' });
  if (c.spikes.or1 !== 'passed') {
    out.push({ rule: 'spike-or1', message: 'spike OR-1 has not passed: the drift check is unproven' });
  }
  if (c.spikes.t1 !== 'passed') {
    out.push({ rule: 'spike-t1', message: 'spike T-1 has not passed: the proxy cannot read usage' });
  }

  if (typeof c.model !== 'string') out.push({ rule: 'slug-forbidden', message: 'openrouter.model must be a slug' });
  else {
    const r = checkSlug(c.model);
    if (r) out.push(r);
  }
  if (!Array.isArray(c.helperModels)) {
    out.push({ rule: 'config-shape', message: 'openrouter.helperModels must be a list' });
  } else {
    const seen = new Set<string>([c.model]);
    for (const h of c.helperModels as unknown[]) {
      if (typeof h !== 'string') {
        out.push({ rule: 'slug-forbidden', message: 'a helper model must be a slug' });
        continue;
      }
      const r = checkSlug(h);
      if (r) out.push(r);
      if (seen.has(h)) out.push({ rule: 'config-shape', message: 'helper models repeat a model' });
      seen.add(h);
    }
  }

  if (typeof c.upstream.slug !== 'string' || !UPSTREAM_SLUG_RE.test(c.upstream.slug)) {
    out.push({ rule: 'upstream', message: 'openrouter.upstream.slug must be one provider slug' });
  }
  if (typeof c.upstream.answersAs !== 'string' || c.upstream.answersAs.trim().length === 0) {
    out.push({ rule: 'upstream', message: 'openrouter.upstream.answersAs must name the provider' });
  }

  if (typeof c.secretRef !== 'string' || !SECRET_REF_RE.test(c.secretRef)) {
    out.push({ rule: 'secret-ref', message: 'openrouter.secretRef must be a secret name' });
  } else if (checkOpenRouterKey(c.secretRef) === null || c.secretRef.startsWith('sk-')) {
    out.push({ rule: 'secret-ref', message: 'openrouter.secretRef holds a key; it must name one' });
  }

  if (c.byok.exclusive !== true) {
    out.push({ rule: 'byok-not-exclusive', message: 'BYOK must be set to never use any other provider or key' });
  }
  if (c.byok.includeInKeyLimit !== true) {
    out.push({ rule: 'byok-key-limit', message: 'include_byok_in_limit must be on, or the key limit counts nothing' });
  }
  if (c.byok.includeInWorkspaceBudget !== true) {
    out.push({ rule: 'byok-budget', message: '"Include BYOK spend" must be on for the workspace budget' });
  }

  if (c.account.training !== 'off') out.push({ rule: 'training', message: 'training on prompts must be off' });
  if (c.account.promptLogging !== 'off') out.push({ rule: 'logging', message: 'prompt logging must be off' });
  if (c.account.responseCache !== 'off') out.push({ rule: 'response-cache', message: 'response caching must be off' });
  if (typeof c.account.zdr !== 'boolean')
    out.push({ rule: 'config-shape', message: 'openrouter.account.zdr: true or false' });

  const needsYou: Refusal[] = [];
  const day = typeof c.account.checkedOn === 'string' && DATE_RE.test(c.account.checkedOn) ? c.account.checkedOn : null;
  const at = day === null ? Number.NaN : Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) {
    out.push({ rule: 'checked-on', message: 'openrouter.account.checkedOn must be a date YYYY-MM-DD' });
  } else if (at > now.getTime()) {
    out.push({ rule: 'checked-on', message: 'openrouter.account.checkedOn is in the future' });
  } else if (now.getTime() - at > ACCOUNT_CHECK_MAX_AGE_DAYS * 86_400_000) {
    needsYou.push({ rule: 'account-check-stale', message: 'the OpenRouter console check is older than 35 days' });
  }

  if (out.length > 0) return { on: false, refusals: out };
  return { on: true, config: c, needsYou };
}
