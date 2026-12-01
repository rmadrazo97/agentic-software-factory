// The Anthropic model rule and the one decision any `ModelRule` makes: does this request get the
// key (plan-v0.7 3.1; inv-59, inv-62). Pure: the proxy (V7-4, `packages/proxy`) renders a rule into
// Envoy and runs the same decision in `NodeProxy`; `decide` is the reference it is tested against
// (route-key's `testing/rule-proxy.ts` uses it). The key goes only on the bound host, `POST`, and an
// exact path. Every header in `strip` (a name, or a prefix ending in `*`) is removed first, so a
// header the sandbox sends never arrives; `stripValues` drops values of a list header.
import { MAX_OPEN_CALLS, type MeterMode, type ModelRule } from '@asf/seams';

/** The Anthropic API host. */
export const ANTHROPIC_HOST = 'api.anthropic.com';
/** The one metered path. Not a prefix: the batch path under it answers with no `usage` and bills later. */
export const MESSAGES_PATH = '/v1/messages';
/** Token counting: free, returns no `usage`. Carried only when spike KR-2 shows the harness needs it. */
export const COUNT_TOKENS_PATH = '/v1/messages/count_tokens';

/** Inbound credential headers removed from every request to the model host (lower case). */
export const STRIP_HEADERS = ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'] as const;

/**
 * `anthropic-beta` value prefixes removed from every request, in both meter modes (no body is read
 * for this): server-side fallback (security 6: no fallback; its answers come from, and bill at,
 * another model) and fast mode (a premium the price row does not hold; decision 42 keeps
 * multipliers out of `prices`). Without its beta value a request that names `fallbacks` is refused
 * by the API itself. Carried in the rule as `stripValues`, so the proxy needs no Anthropic knowledge.
 */
export const STRIPPED_BETA_PREFIXES: readonly string[] = ['server-side-fallback-', 'fallback-credit-', 'fast-mode-'];

/**
 * v0.7 review fix S1: the `anthropic-beta` values a key route forwards (default deny; any case).
 * Each is a feature whose whole cost is in the four token counts at the row's price, run by the
 * client. Every other beta is dropped in both meter modes, with no body read: server tools
 * (`web-fetch-`, `code-execution-`, tool search), the MCP connector (`mcp-client-`: the provider
 * would call a remote server, outside the run's egress), `files-api-`, `skills-`, `context-1m-`
 * (a dearer tier above 200K input), `extended-cache-ttl-` (one-hour writes at twice the input
 * price), fast mode and server-side fallback. Spike KR-2 checks the pinned harness against it.
 */
export const METERED_BETA_PREFIXES: readonly string[] = [
  'claude-code-',
  'interleaved-thinking-',
  'fine-grained-tool-streaming-',
  'context-management-',
  'token-efficient-tools-',
  'output-128k-',
  'prompt-caching-',
  'token-counting-',
  'effort-',
  'structured-outputs-',
  'tool-examples-',
];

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
    stripValues: [{ header: 'anthropic-beta', prefixes: [...STRIPPED_BETA_PREFIXES] }],
    keepValues: [{ header: 'anthropic-beta', prefixes: [...METERED_BETA_PREFIXES] }],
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
  | { ok: false; status: 403; why: 'method' | 'path' | 'host' | 'fragment' };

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
  // A request target never carries a fragment; one that does is not ours to read (review fix S8).
  if (req.target.includes('#')) return { ok: false, status: 403, why: 'fragment' };
  const path = pathOf(req.target);
  const metered = rule.paths.includes(path);
  if (!metered && !rule.unmeteredPaths.includes(path)) return { ok: false, status: 403, why: 'path' };
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const name = k.toLowerCase();
    if (v === undefined || name === rule.header || stripped(rule.strip, name)) continue;
    const kept = listValues(rule, name, v);
    if (kept) headers[name] = kept;
  }
  headers[rule.header] = `${rule.valuePrefix}${secret}`;
  return { ok: true, metered, headers };
}

/** True when `name` (lower case) is in `strip`, by name or by a `prefix*` entry. */
export function stripped(strip: readonly string[], name: string): boolean {
  return strip.some((s) => {
    const e = s.toLowerCase();
    return e.endsWith('*') ? name.startsWith(e.slice(0, -1)) : name === e;
  });
}

/** A list header without the values that start with one of `prefixes` (any case); null when nothing is left. */
export function keptValues(v: string | string[], prefixes: readonly string[]): string | null {
  const lower = prefixes.map((p) => p.toLowerCase());
  const values = (Array.isArray(v) ? v : [v])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && !lower.some((p) => x.toLowerCase().startsWith(p)));
  return values.length > 0 ? values.join(',') : null;
}

/**
 * A header's value after `stripValues` (values dropped) and `keepValues` (only listed values kept);
 * null when nothing is left. Any other header passes as sent.
 */
export function listValues(
  rule: Pick<ModelRule, 'stripValues' | 'keepValues'>,
  name: string,
  v: string | string[],
): string | string[] | null {
  const strip = rule.stripValues.find((s) => s.header.toLowerCase() === name);
  const keep = rule.keepValues.find((s) => s.header.toLowerCase() === name);
  if (!strip && !keep) return v;
  let out: string | null = strip ? keptValues(v, strip.prefixes) : (Array.isArray(v) ? v : [v]).join(',');
  if (out !== null && keep) out = onlyValues(out, keep.prefixes);
  return out;
}

/** A list header with only the values that start with one of `prefixes` (any case); null when nothing is left. */
export function onlyValues(v: string | string[], prefixes: readonly string[]): string | null {
  const lower = prefixes.map((p) => p.toLowerCase());
  const values = (Array.isArray(v) ? v : [v])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && lower.some((p) => x.toLowerCase().startsWith(p)));
  return values.length > 0 ? values.join(',') : null;
}

/** The `anthropic-beta` header without the stripped fallback and fast-mode values; null when nothing is left. */
export function keptBetas(v: string | string[]): string | null {
  return keptValues(v, STRIPPED_BETA_PREFIXES);
}
