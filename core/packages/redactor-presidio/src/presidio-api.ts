// Presidio's REST shapes, from its public docs (sources in core/.build/notes/ahead-v1x-presidio.md):
//
// Analyzer   POST /analyze   {text, language, entities?, score_threshold?, return_decision_process?}
//                            → [{entity_type, start, end, score, analysis_explanation?, recognition_metadata?}]
//            GET  /health    → "Presidio Analyzer service is up" (text/plain)
// Anonymizer POST /anonymize {text, anonymizers: {<ENTITY>|DEFAULT: {type: "replace", new_value}}, analyzer_results}
//                            → {text, items: [{start, end, entity_type, text, operator}]}
//            GET  /health    → "Presidio Anonymizer service is up"
//
// Offsets are Python `str` indices: Unicode code points, not UTF-16 code units.
// Everything that comes back is untrusted: a wrong shape, a wrong type, an offset out of range,
// or an entity name that is not a plain identifier rejects the whole answer.

import { z } from 'zod';
import { ENTITY_NAME_RE } from './config.js';

/** At most this many results per call; more is treated as a bad answer. */
export const MAX_RESULTS = 10_000;
/** Byte caps on bodies. */
export const MAX_ANALYZE_BYTES = 4 * 1024 * 1024;
export const MAX_HEALTH_BYTES = 4 * 1024;

export interface AnalyzeRequestBody {
  readonly text: string;
  readonly language: string;
  readonly entities: readonly string[];
  readonly score_threshold?: number;
  readonly return_decision_process: false;
}

const AnalyzerResultSchema = z.object({
  entity_type: z.string().regex(ENTITY_NAME_RE),
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  score: z.number().min(0).max(1),
});
export type AnalyzerResult = z.infer<typeof AnalyzerResultSchema>;

const AnalyzeResponseSchema = z.array(AnalyzerResultSchema).max(MAX_RESULTS);

/**
 * Parses an `/analyze` body against a text of `codePoints` code points. Returns null for any
 * deviation (never a partial list: a half-valid answer is a bad answer).
 */
export function parseAnalyzeResponse(body: string, codePoints: number): AnalyzerResult[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = AnalyzeResponseSchema.safeParse(raw);
  if (!parsed.success) return null;
  for (const r of parsed.data) if (r.start >= r.end || r.end > codePoints) return null;
  return parsed.data;
}

export interface AnonymizeRequestBody {
  readonly text: string;
  readonly anonymizers: Readonly<Record<string, { readonly type: 'replace'; readonly new_value: string }>>;
  readonly analyzer_results: readonly {
    readonly entity_type: string;
    readonly start: number;
    readonly end: number;
    readonly score: number;
  }[];
}

const AnonymizeResponseSchema = z.object({
  text: z.string(),
  items: z.array(z.unknown()).max(MAX_RESULTS),
});

/** Returns the anonymized text, or null when the body is not the documented shape. */
export function parseAnonymizeResponse(body: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = AnonymizeResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data.text : null;
}
