// The model rule and its one decision: does this request get the key (plan 3.1; inv-59, inv-62).
// Pure: the proxy (V7-4, `packages/proxy`) renders the rule into Envoy and runs the same decision in
// `NodeProxy`. The key goes only on the bound host, `POST`, and an exact path. Every inbound
// credential header is removed first, so a header the sandbox sends never arrives.
import { MAX_OPEN_CALLS, type MeterMode, type ModelRule } from './proposed-contract.js';

/** The Anthropic API host. */
export const ANTHROPIC_HOST = 'api.anthropic.com';
/** The one metered path. Not a prefix: the batch path under it answers with no `usage` and bills later. */
export const MESSAGES_PATH = '/v1/messages';
/** Token counting: free, returns no `usage`. Carried only when spike KR-2 shows the harness needs it. */
export const COUNT_TOKENS_PATH = '/v1/messages/count_tokens';

/** Inbound credential headers removed from every request to the model host (lower case). */
export const STRIP_HEADERS = ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'] as const;

/**
 * `anthropic-beta` values removed from every request, in both meter modes (no body is read for this):
 * server-side fallback (security 6: no fallback; its answers come from, and bill at, another model)
 * and fast mode (a premium the price row does not hold; decision 42 keeps multipliers out of `prices`).
 * Without its beta value a request that names `fallbacks` is refused by the API itself.
 */
export const STRIPPED_BETAS: readonly RegExp[] = [/^server-side-fallback-/i, /^fallback-credit-/i, /^fast-mode-/i];

export interface RuleInput {
  host: string;
  secretRef: string;
  models: string[];
  mode: MeterMode;
  countTokens?: boolean;
}

export function anthropicRule(i: RuleInput): ModelRule {
  return {
    host: i.host.toLowerCase(),
    methods: ['POST'],
    paths: [MESSAGES_PATH],
    unmeteredPaths: i.countTokens ? [COUNT_TOKENS_PATH] : [],
    header: 'x-api-key',
    valuePrefix: '',
    secretRef: i.secretRef,
    strip: [...STRIP_HEADERS],
    models: [...i.models],
    mode: i.mode,
    maxOpenCalls: MAX_OPEN_CALLS,
  };
}

export interface OutboundRequest {
  method: string;
  /** The authority as the client sent it (`host` or `host:port`). */
  host: string;
  /** Raw request target: path and optional query, exactly as received (no decoding, no normalising). */
  target: string;
  headers: Record<string, string | string[] | undefined>;
}

export type RuleDecision =
  | {
      ok: true;
      /** True for a metered path: the proxy must `admit` before forwarding and `record` after. */
      metered: boolean;
      /** Headers to forward: inbound minus `strip`, plus the injected credential. */
      headers: Record<string, string | string[]>;
    }
  | { ok: false; status: 403; why: 'method' | 'path' | 'host' };

/** Host comparison: lower case; the default HTTPS port is the same authority. */
function sameHost(ruleHost: string, authority: string): boolean {
  const a = authority.toLowerCase();
  return a === ruleHost || a === `${ruleHost}:443`;
}

/** The path part of a raw request target; the query and any fragment are ignored. */
export function pathOf(target: string): string {
  const q = target.search(/[?#]/);
  return q === -1 ? target : target.slice(0, q);
}

/**
 * Decides one request to the model host. The path must equal a bound path byte for byte: `/v1/messages/`,
 * `/v1//messages`, `/V1/messages`, `/v1/messages/../messages/batches`, a percent-encoded variant and
 * every path under it are refused (403) and get no key.
 */
export function decide(rule: ModelRule, req: OutboundRequest, secret: string): RuleDecision {
  if (!sameHost(rule.host, req.host)) return { ok: false, status: 403, why: 'host' };
  if (!(rule.methods as string[]).includes(req.method)) return { ok: false, status: 403, why: 'method' };
  const path = pathOf(req.target);
  const metered = rule.paths.includes(path);
  if (!metered && !rule.unmeteredPaths.includes(path)) return { ok: false, status: 403, why: 'path' };
  const strip = new Set(rule.strip.map((h) => h.toLowerCase()));
  strip.add(rule.header);
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const name = k.toLowerCase();
    if (v === undefined || strip.has(name)) continue;
    if (name === 'anthropic-beta') {
      const kept = keptBetas(v);
      if (kept) headers[name] = kept;
      continue;
    }
    headers[name] = v;
  }
  headers[rule.header] = `${rule.valuePrefix}${secret}`;
  return { ok: true, metered, headers };
}

/** The `anthropic-beta` header without the stripped values; null when nothing is left. */
export function keptBetas(v: string | string[]): string | null {
  const values = (Array.isArray(v) ? v : [v])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && !STRIPPED_BETAS.some((re) => re.test(x)));
  return values.length > 0 ? values.join(',') : null;
}
