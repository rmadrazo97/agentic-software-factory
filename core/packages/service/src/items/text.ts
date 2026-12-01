// The raw text of a tracker item, for the tool-less triage step only (plan-v0.8 3.2 "Two views";
// signals 2, inv-72). This file is the one place in the service that calls `Tracker.rawText`: a
// structural test fails if any other file does. A run, a digest, a door row and the heartbeat get
// `ItemFacts` and the approved brief, never this text.
//
// The text is untrusted whoever wrote it (decision 23). It is checked for hidden text on the raw
// characters first (masking folds invisible characters away, so the check must come before it),
// then masked, then capped at the request text's limit, like v0.1's request text. Nothing here is
// stored: the triage step reads it on stdin and the brief is what stays.
import { findHiddenText, isUnsafeForTerminal, STEP_LIMITS } from '@asf/api';
import { TrackerError } from '@asf/seams';
import type { ServiceContext } from '../context.js';

/** The triage input of a tracker item, or why there is none. */
export type TriageText =
  | { ok: true; text: string; truncated: boolean }
  | { ok: false; why: 'hidden-text' | 'not-found' | 'unavailable' };

/** Code units of masked text triage reads at most (the request text's cap). */
export const TRIAGE_TEXT_MAX = STEP_LIMITS.requestText;

function hasHidden(s: string): boolean {
  if (findHiddenText(s).length > 0) return true;
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    // Newlines and tabs are text; every other control or terminal-unsafe character hides something.
    if (cp === 0x0a || cp === 0x09) continue;
    if (cp === 0x0d) continue; // a bare CR is caught by `findHiddenText`; CRLF is a line end
    if (isUnsafeForTerminal(cp)) return true;
  }
  return false;
}

/** Caps at `max` UTF-16 units without splitting a surrogate pair. */
function cap(s: string, max: number): { text: string; cut: boolean } {
  if (s.length <= max) return { text: s, cut: false };
  let end = max;
  const c = s.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  return { text: s.slice(0, end), cut: true };
}

/**
 * Reads `key`'s title and body for triage: hidden text fails, the rest is masked and capped.
 * A tracker refusal answers `not-found` or `unavailable`; it never throws.
 */
export async function triageTextOf(ctx: Pick<ServiceContext, 'tracker' | 'mask'>, key: string): Promise<TriageText> {
  let raw: { title: string; body: string; truncated: boolean };
  try {
    raw = await ctx.tracker.rawText(key);
  } catch (e) {
    return { ok: false, why: e instanceof TrackerError && e.code === 'not-found' ? 'not-found' : 'unavailable' };
  }
  const title = typeof raw.title === 'string' ? raw.title : '';
  const body = typeof raw.body === 'string' ? raw.body : '';
  if (hasHidden(title) || hasHidden(body)) return { ok: false, why: 'hidden-text' };
  const joined = body.trim() === '' ? title : `${title}\n\n${body}`;
  const capped = cap(ctx.mask(joined), TRIAGE_TEXT_MAX);
  return { ok: true, text: capped.text, truncated: capped.cut || raw.truncated === true };
}
