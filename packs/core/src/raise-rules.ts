// What the `raise` skill asks of a raise, checked on its examples and on the golden raises. These
// are the skill's rules, not the service's: the service admits a raise under its caps whatever
// the text says (inv-39, inv-41) and re-runs the evidence itself (inv-40). Here they pin what a
// good raise looks like, so a skill edit that teaches a worse one fails the pack lint.
import { findHiddenText, mask, RAISE_LIMITS, type RaiseInput, RaiseInputSchema } from '@asf/api';
import { RAISE_INSTRUCTION_PATTERNS } from './layout.js';

const codePoints = (s: string): number => [...s].length;

/** Every string the raise carries: all of it is stored, masked, or re-run. */
function strings(raise: RaiseInput): string[] {
  const out = [raise.title, raise.text, raise.dedupeKey];
  const e = raise.evidence;
  if (e?.kind === 'command') out.push(e.script);
  if (e?.kind === 'quote') out.push(e.path, e.quote);
  return out;
}

/** Problems with one raise that already parses as `RaiseInputSchema`; empty when it is a good one. */
export function raiseProblems(raise: RaiseInput): string[] {
  const out: string[] = [];
  for (const [field, text] of [
    ['title', raise.title],
    ['text', raise.text],
  ] as const) {
    const hit = RAISE_INSTRUCTION_PATTERNS.find((p) => p.test(text));
    if (hit) out.push(`${field} reads as an instruction or a link (${hit.source}); a raise only describes`);
    if (findHiddenText(text).length > 0) out.push(`${field} holds hidden text`);
  }
  if (strings(raise).some((s) => mask(s) !== s)) out.push('a field holds something the mask would change');
  const e = raise.evidence;
  if (e?.kind === 'quote') {
    if (codePoints(e.quote) < RAISE_LIMITS.quoteMin) {
      out.push(`the quote has fewer than ${RAISE_LIMITS.quoteMin} characters, so it is never checked`);
    }
    if (e.path.startsWith('/') || e.path.split('/').some((s) => s === '..' || s === '.' || s === '')) {
      out.push('the quote path must be relative to the repo root, with no empty, . or .. segment');
    }
  }
  return out;
}

/** Parses a value as the tool's input, then applies `raiseProblems`. */
export function checkRaise(value: unknown): { raise: RaiseInput | null; problems: string[] } {
  const parsed = RaiseInputSchema.safeParse(value);
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    return { raise: null, problems: [`fails the raise tool's input shape: ${where}`] };
  }
  return { raise: parsed.data, problems: raiseProblems(parsed.data) };
}
