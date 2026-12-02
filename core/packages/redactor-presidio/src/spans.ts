// Turning Presidio's spans into redacted text, locally. Presidio counts in code points (Python
// `str`); JavaScript strings index UTF-16 code units, so an emoji before a name would shift every
// offset by one if they were used as-is and leave part of the name in clear.

import type { AnalyzerResult } from './presidio-api.js';

/** Replaces lone surrogates with U+FFFD so both sides agree on what a code point is. */
export function toWellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

/** `units[i]` is the UTF-16 index of code point `i`; `units[n]` is the string's length. */
export function codePointIndex(text: string): number[] {
  const units: number[] = [];
  let i = 0;
  for (const ch of text) {
    units.push(i);
    i += ch.length;
  }
  units.push(i);
  return units;
}

export interface MergedSpan {
  /** Code-point offsets. */
  readonly start: number;
  readonly end: number;
  /** Entity type of the highest-scoring result inside the span. */
  readonly entityType: string;
  readonly score: number;
}

/**
 * Merges overlapping and touching results into disjoint spans, sorted. A union redacts at least
 * everything each result covered (overlaps never leave a fragment in clear).
 */
export function mergeSpans(results: readonly AnalyzerResult[]): MergedSpan[] {
  const sorted = [...results].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: MergedSpan[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) {
      const better = r.score > last.score;
      out[out.length - 1] = {
        start: last.start,
        end: Math.max(last.end, r.end),
        entityType: better ? r.entity_type : last.entityType,
        score: better ? r.score : last.score,
      };
    } else {
      out.push({ start: r.start, end: r.end, entityType: r.entity_type, score: r.score });
    }
  }
  return out;
}

/** Replaces each span (code-point offsets into `text`) with `label(span)`. */
export function applySpans(text: string, spans: readonly MergedSpan[], label: (s: MergedSpan) => string): string {
  const units = codePointIndex(text);
  let out = '';
  let cursor = 0;
  for (const s of spans) {
    const a = units[s.start];
    const b = units[s.end];
    if (a === undefined || b === undefined) throw new RangeError('span outside text');
    out += text.slice(cursor, a) + label(s);
    cursor = b;
  }
  return out + text.slice(cursor);
}

/** `[person]`, `[email-address]`: the mask's placeholder style. */
export function placeholderFor(entityType: string): string {
  return `[${entityType.toLowerCase().replace(/_/g, '-')}]`;
}
