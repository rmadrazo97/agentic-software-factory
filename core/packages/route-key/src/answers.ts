// What an Anthropic answer means for the run (plan 3.1 "Errors, never retried elsewhere"), and the
// usage-mode request check. Error shapes follow the Messages API: `{ type: 'error', error: { type,
// message, details? } }`. A spend-limit stop is a 429 with `error.details.error_code`
// `enforced_spend_limit_reached` (no `retry-after`); billing problems are 402 `billing_error`, or a
// 400 whose message says the credit balance is too low.
import type { AnswerClass, RequestCheck } from '@asf/seams';

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function errorOf(body: unknown): { type: string; message: string; code: string } {
  const e = isObject(body) && isObject(body.error) ? body.error : {};
  const details = isObject(e.details) ? e.details : {};
  return {
    type: typeof e.type === 'string' ? e.type : '',
    message: typeof e.message === 'string' ? e.message : '',
    code: typeof details.error_code === 'string' ? details.error_code : '',
  };
}

export function classifyAnthropicAnswer(status: number, body: unknown): AnswerClass {
  if (status >= 200 && status < 300) return 'ok';
  const e = errorOf(body);
  if (status === 429 && e.code === 'enforced_spend_limit_reached') return 'budget';
  if (status === 402 || e.type === 'billing_error') return 'budget';
  if (status === 400 && /credit balance is too low/i.test(e.message)) return 'budget';
  if (status === 401) return 'auth';
  if (status === 403 || status === 404) return 'queue';
  if (status === 408 || status === 429 || status >= 500) return 'retryable';
  return 'refused';
}

/**
 * A request that asks for a billed premium the price row cannot hold (decision 42: `prices` hold the
 * list price, no multiplier): `speed` other than `standard` (fast mode, 2x and more) or an
 * `inference_geo` other than `global`. Both Messages-speaking routes refuse it as `price-modifier`
 * before the key is added. Count mode reads no body, so there only the fast-mode beta value is
 * stripped (`STRIPPED_BETA_PREFIXES`); the provider's spend limit is count mode's stop (plan 3.2).
 */
export function priceModifier(body: Record<string, unknown>): RequestCheck | null {
  if ('speed' in body && body.speed !== 'standard') {
    return { ok: false, reason: 'price-modifier', detail: 'speed other than standard' };
  }
  if ('inference_geo' in body && body.inference_geo !== 'global') {
    return { ok: false, reason: 'price-modifier', detail: 'inference_geo other than global' };
  }
  return null;
}

/**
 * Top-level request fields a key route forwards (v0.7 review fix S1; default deny). Each is work
 * whose whole cost is in the four token counts at the row's price, or a premium `priceModifier`
 * checks. Anything else (`mcp_servers`, `container`, `service_tier`, a field a later API adds) is
 * refused `server-tool` before the key is added: it could make the provider act or fetch on its
 * side (outside the run's egress rules) or bill outside the counts. A harness that needs another
 * field is a deliberate change to this list (spike KR-2 checks the pinned harness against it).
 */
export const METERED_BODY_FIELDS: readonly string[] = [
  'model',
  'messages',
  'system',
  'max_tokens',
  'metadata',
  'stop_sequences',
  'stream',
  'temperature',
  'top_k',
  'top_p',
  'tools',
  'tool_choice',
  'thinking',
  'context_management',
  'output_format',
  'output_config',
  'speed',
  'inference_geo',
];

/** A tool the client runs: no `type`, or `custom`. Every typed tool (web search, web fetch, code execution, MCP toolsets, tool search, …) is the provider's. */
function isClientTool(t: unknown): boolean {
  return isObject(t) && (!('type' in t) || t.type === 'custom');
}

/** Content sources an image or document block itself carries; `url` and `file` make the provider fetch (egress, files API). */
const INLINE_SOURCES = new Set(['base64', 'text', 'content']);

/** The most JSON nodes the guard walks; a larger body is refused (no answer is cheaper than a wrong one). */
export const GUARD_MAX_NODES = 2_000_000;

/**
 * Walks the body once for what no field name shows: a content `source` the provider fetches (a
 * URL or a file ID: egress outside the run's rules), and a `cache_control` with a TTL other than
 * five minutes (one-hour cache writes bill at twice the input price, which a price row does not
 * hold; usage mode would under-count them). Iterative, so a deep body cannot overflow the stack.
 */
function walkProblem(body: Record<string, unknown>): RequestCheck | null {
  const stack: unknown[] = [body];
  let seen = 0;
  while (stack.length > 0) {
    const v = stack.pop();
    seen += 1;
    if (seen > GUARD_MAX_NODES) return { ok: false, reason: 'server-tool', detail: 'request body too complex' };
    if (Array.isArray(v)) {
      for (const x of v) if (typeof x === 'object' && x !== null) stack.push(x);
      continue;
    }
    if (!isObject(v)) continue;
    // Content blocks only (a tool's input schema may well have a property named `source`).
    const fetched =
      ((v.type === 'image' || v.type === 'document') &&
        !(isObject(v.source) && INLINE_SOURCES.has(String(v.source.type)))) ||
      v.type === 'container_upload';
    if (fetched) return { ok: false, reason: 'server-tool', detail: 'a content source the provider fetches' };
    if (isObject(v.cache_control) && 'ttl' in v.cache_control && v.cache_control.ttl !== '5m') {
      return { ok: false, reason: 'price-modifier', detail: 'a cache TTL other than five minutes' };
    }
    for (const x of Object.values(v)) if (typeof x === 'object' && x !== null) stack.push(x);
  }
  return null;
}

/**
 * The request guard shared by both key routes (v0.7 review fix S1), run by the proxy in both meter
 * modes before the key is added: only fields of `METERED_BODY_FIELDS` (plus `extra`, a route's own
 * fields it rewrites), only client tools, no fetched content source, no long cache TTL, no premium.
 */
export function requestGuard(body: Record<string, unknown>, extra: readonly string[] = []): RequestCheck | null {
  for (const k of Object.keys(body)) {
    if (!METERED_BODY_FIELDS.includes(k) && !extra.includes(k)) {
      return { ok: false, reason: 'server-tool', detail: 'a request field outside the metered allowlist' };
    }
  }
  if ('tools' in body && (!Array.isArray(body.tools) || !body.tools.every(isClientTool))) {
    return { ok: false, reason: 'server-tool', detail: 'a tool the provider runs' };
  }
  return priceModifier(body) ?? walkProblem(body);
}

/**
 * Usage mode reads the request body (plan 3.1). The asked model is what the answer is checked
 * against. A request is refused when it asks for something the price row cannot price or the pin
 * cannot hold: `fallbacks` (another model answers: `drift`) or a billed premium (`priceModifier`).
 * Another model ID than the tier's is counted and priced, not refused (cost: stray calls are
 * counted, not hidden).
 */
export function checkAnthropicRequest(body: unknown): RequestCheck {
  if (!isObject(body)) return { ok: false, reason: 'drift', detail: 'body is not a JSON object' };
  if (typeof body.model !== 'string' || body.model.length === 0) {
    return { ok: false, reason: 'drift', detail: 'model is missing' };
  }
  if ('fallbacks' in body) return { ok: false, reason: 'drift', detail: 'fallbacks are not allowed' };
  return requestGuard(body) ?? { ok: true, model: body.model };
}
