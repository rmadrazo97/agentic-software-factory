// The key route's deployment config schemas (plan-v0.7 §5), moved verbatim from `config.ts` by
// plan-ofs WP2a so that `deploy.ts` (its copy of the service's `DeploySchema`) can use them without an
// import cycle; `config.ts` re-exports every name, so `from './config.js'` imports are unchanged.
import { z } from 'zod';

/**
 * The key's file (3.1): one file on the KVM host, mode 0600, read by the lease writer into the
 * proxy's SDS file at step start. `secretRef` is the SDS resource name the route's `ModelRule`
 * names (lower case; never the value). `factory credential check` prints only a pass or a refusal.
 */
export interface DeployModelKey {
  file: string;
  secretRef: string;
}

export const SecretRefSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

export const DeployModelKeySchema = z
  .object({ file: z.string().min(1).max(4096).startsWith('/'), secretRef: SecretRefSchema })
  .strict();

/**
 * What a person read in the provider console (3.4), recorded in deployment config. `checkedOn`
 * `YYYY-MM-DD`; older than `PROVIDER_CHECK_MAX_DAYS` is a "Needs you" line. `dedicated`: nothing
 * else spends on the key and its workspace (false refuses every start).
 */
export interface ModelAccount {
  spendLimitUsd: number;
  tierUsd: number;
  checkedOn: string;
  dedicated: boolean;
}

export const ModelAccountSchema = z
  .object({
    spendLimitUsd: z.number().finite().positive().max(10_000_000),
    tierUsd: z.number().finite().positive().max(10_000_000),
    checkedOn: z.iso.date(),
    dedicated: z.boolean(),
  })
  .strict();

/** A spike's recorded result (`core/spikes/s7/RESULTS.md`). Only `passed` turns a gated feature on. */
export type SpikeResult = 'passed' | 'failed' | 'open';

/**
 * Route `openrouter`'s deployment config (request ahead-v07-openrouter §4). Every field required,
 * no defaults; unknown fields are refused by the route's loader, which reports each problem. The
 * BYOK switches and account settings live in OpenRouter's console, not in git, so this records
 * what a person read there, and the route is off unless each reads safe and spikes OR-1 and T-1
 * passed (plan 3.1: body reading needs T-1, the drift check OR-1).
 */
export interface OpenRouterRouteConfig {
  /** Must be `true`: the route is off unless a person turned it on by pull request. */
  enabled: true;
  /** Spike S7 results (`core/spikes/s7/RESULTS.md`): both `passed`, or the route is off. */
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
