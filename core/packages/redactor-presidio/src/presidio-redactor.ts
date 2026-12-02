// The Presidio Redactor (plan v1.x PRS). Pipeline for one field:
//
//   raw ──mask──► masked ──(Presidio Analyzer: spans)──► spans applied locally ──mask──► result
//                   │                                     (optional Anonymizer cross-check)
//                   └──────────── any failure: { ok: false, reason, masked } (triage waits)
//
// - The mask runs first, so secrets and patterned data never reach Presidio, and the mask's
//   folding (NFKC, invisible characters removed) defeats zero-width tricks for Presidio too.
// - The mask runs again last (PRS-1): the result is always a fixed point of `mask`.
// - Fail closed (PRS-2): unreachable, slow, non-2xx, redirected, oversized or malformed answers,
//   unconfigured fields and too-long input all return `ok: false` with the mask-only copy.
// - No text in logs (PRS-3): this file logs nothing; the optional `onEvent` hook gets codes and
//   numbers; failure reasons are fixed codes; `redact` never throws.

import type { RedactFailure, Redactor, RedactorEvent, RedactRequest, RedactResult } from '@asf/seams';
import { mask } from '@asf/seams';
import { type ResolvedField, type ResolvedPresidioConfig, resolvePresidioConfig } from './config.js';
import { httpCall } from './http.js';
import {
  type AnalyzeRequestBody,
  type AnonymizeRequestBody,
  MAX_ANALYZE_BYTES,
  MAX_HEALTH_BYTES,
  parseAnalyzeResponse,
  parseAnonymizeResponse,
} from './presidio-api.js';
import { applySpans, codePointIndex, type MergedSpan, mergeSpans, placeholderFor, toWellFormed } from './spans.js';

/** Placeholder for an entity the field did not ask for but Presidio returned anyway (still redacted). */
export const OFF_LIST_PLACEHOLDER = '[pii]';
/** `found` key for such entities. */
export const OFF_LIST_KEY = 'OTHER';

export interface PresidioRedactorOptions {
  /** Called once per `redact`, with codes and numbers only. Its errors are swallowed. */
  readonly onEvent?: (e: RedactorEvent) => void;
}

type Step<T> = { ok: true; value: T } | { ok: false; reason: RedactFailure };

export class PresidioRedactor implements Redactor {
  readonly name = 'presidio';
  readonly #cfg: ResolvedPresidioConfig;
  readonly #onEvent: ((e: RedactorEvent) => void) | undefined;

  /** Throws `RedactorConfigError` (naming the redactor) on an invalid config (X-4). */
  constructor(config: unknown, options: PresidioRedactorOptions = {}) {
    this.#cfg = resolvePresidioConfig(config);
    this.#onEvent = options.onEvent;
  }

  async redact(req: RedactRequest, signal?: AbortSignal): Promise<RedactResult> {
    const t0 = performance.now();
    let masked = '';
    let result: RedactResult;
    let spans = 0;
    try {
      masked = mask(String(req.text));
      const field = typeof req.field === 'string' ? this.#cfg.fields.get(req.field) : undefined;
      const step = field ? await this.#redactMasked(masked, field, signal) : fail('field-not-configured');
      if (step.ok) {
        spans = step.value.spans;
        result = { ok: true, text: mask(step.value.text), found: step.value.found };
      } else {
        result = { ok: false, reason: step.reason, masked };
      }
    } catch {
      result = { ok: false, reason: 'internal', masked };
    }
    this.#emit({
      redactor: this.name,
      field: typeof req.field === 'string' && this.#cfg.fields.has(req.field) ? req.field : '(unknown)',
      ok: result.ok,
      ...(result.ok ? {} : { reason: result.reason }),
      spans,
      ms: Math.round(performance.now() - t0),
    });
    return result;
  }

  async #redactMasked(
    masked: string,
    field: ResolvedField,
    signal: AbortSignal | undefined,
  ): Promise<Step<{ text: string; found: Record<string, number>; spans: number }>> {
    const sent = toWellFormed(masked);
    if (sent.length === 0) return { ok: true, value: { text: '', found: {}, spans: 0 } };
    const codePoints = codePointIndex(sent).length - 1;
    if (codePoints > this.#cfg.maxChars) return fail('too-long');

    const body: AnalyzeRequestBody = {
      text: sent,
      language: field.language,
      entities: field.entityList,
      ...(field.scoreThreshold === undefined ? {} : { score_threshold: field.scoreThreshold }),
      return_decision_process: false,
    };
    const res = await httpCall({
      url: new URL('analyze', this.#cfg.analyzerUrl),
      method: 'POST',
      json: body,
      timeoutMs: this.#cfg.timeoutMs,
      maxBytes: MAX_ANALYZE_BYTES,
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return fail(res.reason);
    const results = parseAnalyzeResponse(res.body, codePoints);
    if (!results) return fail('bad-response');

    const merged = mergeSpans(results);
    const onList = (s: MergedSpan) => field.entities.has(s.entityType);
    const label = (s: MergedSpan) => (onList(s) ? placeholderFor(s.entityType) : OFF_LIST_PLACEHOLDER);
    const redacted = applySpans(sent, merged, label);

    if (this.#cfg.anonymizerUrl && merged.length > 0) {
      const check = await this.#anonymize(sent, merged, field, signal);
      if (!check.ok) return check;
      if (check.value !== redacted) return fail('anonymizer-mismatch');
    }

    const found: Record<string, number> = {};
    for (const s of merged) {
      const key = onList(s) ? s.entityType : OFF_LIST_KEY;
      found[key] = (found[key] ?? 0) + 1;
    }
    return { ok: true, value: { text: redacted, found, spans: merged.length } };
  }

  async #anonymize(
    sent: string,
    merged: readonly MergedSpan[],
    field: ResolvedField,
    signal: AbortSignal | undefined,
  ): Promise<Step<string>> {
    const anonymizers: Record<string, { type: 'replace'; new_value: string }> = {
      DEFAULT: { type: 'replace', new_value: OFF_LIST_PLACEHOLDER },
    };
    for (const e of field.entityList) anonymizers[e] = { type: 'replace', new_value: placeholderFor(e) };
    const body: AnonymizeRequestBody = {
      text: sent,
      anonymizers,
      analyzer_results: merged.map((s) => ({ entity_type: s.entityType, start: s.start, end: s.end, score: s.score })),
    };
    const anonymizerUrl = this.#cfg.anonymizerUrl;
    if (!anonymizerUrl) return fail('internal');
    const res = await httpCall({
      url: new URL('anonymize', anonymizerUrl),
      method: 'POST',
      json: body,
      timeoutMs: this.#cfg.timeoutMs,
      maxBytes: MAX_ANALYZE_BYTES,
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return fail(res.reason);
    const text = parseAnonymizeResponse(res.body);
    return text === null ? fail('bad-response') : { ok: true, value: text };
  }

  #emit(e: RedactorEvent): void {
    try {
      this.#onEvent?.(e);
    } catch {
      // A broken hook must not change the result.
    }
  }

  /** Start-up check (X-4), also the health endpoint's probe. See `checkPresidio`. */
  check(signal?: AbortSignal): Promise<PresidioCheck> {
    return checkResolved(this.#cfg, signal);
  }
}

function fail(reason: RedactFailure): { ok: false; reason: RedactFailure } {
  return { ok: false, reason };
}

export type PresidioCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly service: 'analyzer' | 'anonymizer';
      readonly reason: RedactFailure | 'unsupported-entity';
      /** Set with `unsupported-entity`: a configured name, never text. */
      readonly entity?: string;
      readonly language?: string;
    };

const ENTITY_LIST_BYTES = 256 * 1024;

async function checkResolved(cfg: ResolvedPresidioConfig, signal?: AbortSignal): Promise<PresidioCheck> {
  const opt = signal ? { signal } : {};
  const health = await httpCall({
    url: new URL('health', cfg.analyzerUrl),
    method: 'GET',
    timeoutMs: cfg.timeoutMs,
    maxBytes: MAX_HEALTH_BYTES,
    ...opt,
  });
  if (!health.ok) return { ok: false, service: 'analyzer', reason: health.reason };

  // Every configured entity must be one the Analyzer can find, or the allow-list silently
  // redacts nothing for it: misconfigured, so fail closed and say which.
  const languages = new Set([...cfg.fields.values()].map((f) => f.language));
  for (const language of languages) {
    const url = new URL('supportedentities', cfg.analyzerUrl);
    url.searchParams.set('language', language);
    const res = await httpCall({ url, method: 'GET', timeoutMs: cfg.timeoutMs, maxBytes: ENTITY_LIST_BYTES, ...opt });
    if (!res.ok) return { ok: false, service: 'analyzer', reason: res.reason };
    let supported: unknown;
    try {
      supported = JSON.parse(res.body);
    } catch {
      return { ok: false, service: 'analyzer', reason: 'bad-response' };
    }
    if (!Array.isArray(supported) || !supported.every((s) => typeof s === 'string')) {
      return { ok: false, service: 'analyzer', reason: 'bad-response' };
    }
    const have = new Set<string>(supported);
    for (const f of cfg.fields.values()) {
      if (f.language !== language) continue;
      for (const e of f.entityList) {
        if (!have.has(e)) return { ok: false, service: 'analyzer', reason: 'unsupported-entity', entity: e, language };
      }
    }
  }

  if (cfg.anonymizerUrl) {
    const a = await httpCall({
      url: new URL('health', cfg.anonymizerUrl),
      method: 'GET',
      timeoutMs: cfg.timeoutMs,
      maxBytes: MAX_HEALTH_BYTES,
      ...opt,
    });
    if (!a.ok) return { ok: false, service: 'anonymizer', reason: a.reason };
  }
  return { ok: true };
}

/** Validates the config and probes the services once. Throws `RedactorConfigError` on a bad config. */
export function checkPresidio(config: unknown, signal?: AbortSignal): Promise<PresidioCheck> {
  return checkResolved(resolvePresidioConfig(config), signal);
}
