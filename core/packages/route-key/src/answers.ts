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
  return priceModifier(body) ?? { ok: true, model: body.model };
}
