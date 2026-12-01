// The raise payload (plan-v0.5 §3.1 step 2; inv-41): parse, scan, mask. Raised text is data from
// an untrusted model: it is bounded by the schema, refused when it hides text, and masked before
// anything stores it. Nothing here echoes the text back to the raiser.
import { type AlertRaiseInput, AlertRaiseInputSchema, findHiddenText, mask, maskLine } from '@asf/api';
import { z } from 'zod';
import { type Evidence, type PreparedRaise, RAISE_LIMITS, RaiseInputSchema } from './proposed-contract.js';

/**
 * The raise payload as parsed: v0.8's `RaiseInput`, or (v0.8 agentic defence) an `alert` run's
 * `AlertRaiseInput`, whose evidence may also be `alert`. Every later stage takes the wider shape.
 */
type RaiseInput = AlertRaiseInput;

export type ParsedRaise = { ok: true; input: RaiseInput } | { ok: false; refused: 'malformed'; fields: string[] };

/**
 * The MCP door's parse. A failure is `malformed` with the failing field paths only: no message,
 * no value, so a refused payload is never reflected anywhere.
 */
export function parseRaiseInput(raw: unknown, o: { alertEvidence?: boolean } = {}): ParsedRaise {
  // v0.8 agentic defence (VS-6): a `scan` step of an `alert` run takes `AlertRaiseInputSchema`
  // (evidence `alert` beside v0.8's three); every other step keeps v0.8's schema (X1).
  const r = (o.alertEvidence === true ? AlertRaiseInputSchema : RaiseInputSchema).safeParse(raw);
  if (r.success) return { ok: true, input: r.data };
  const fields = [...new Set(r.error.issues.map((i) => i.path.map(String).join('.') || '(root)'))].sort();
  return { ok: false, refused: 'malformed', fields };
}

const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** A code point that does not show as itself, or that drives a terminal (ours: wider than the publish scan). */
function hiddenCodePoint(ch: string, allowNewline: boolean): boolean {
  const cp = ch.codePointAt(0) as number;
  if (cp === 0x09) return false;
  if (cp === 0x0a) return !allowNewline;
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true; // C0 (ESC, BEL, a bare CR), DEL, C1
  if (cp === 0xfe0f) return false; // emoji presentation, as `findHiddenText`
  return DEFAULT_IGNORABLE.test(ch);
}

function hidesText(s: string, allowNewline: boolean): boolean {
  // CRLF line endings are allowed in the text; any other CR is a hit (as `findHiddenText`).
  const t = allowNewline ? s.replace(/\r\n/g, '\n') : s;
  for (const ch of t) if (hiddenCodePoint(ch, allowNewline)) return true;
  return findHiddenText(t).length > 0;
}

/**
 * The `hidden-text` check (3.1 step 3): title and text, before the mask (the mask folds invisible
 * characters away, so a scan after it would see nothing). It catches what `findHiddenText` does
 * (bidi controls, zero-width and tag characters, `<!--`, Markdown comments, a bare CR) and also
 * escape sequences and every other control or default-ignorable code point (ours).
 */
export function scanRaiseText(input: Pick<RaiseInput, 'title' | 'text'>): boolean {
  return hidesText(input.title, false) || hidesText(input.text, true);
}

/** True when the mask leaves the string as it is (no secret-like value, nothing to fold). */
function maskStable(s: string): boolean {
  return mask(s) === s;
}

/**
 * The evidence as it may be stored. A script, path or quote the mask would change holds a
 * secret-like value (or text the mask folds): it is not stored and not run, and the raise is
 * `unverified` at once (ours). The check then runs on exactly what the agent sent.
 */
function storableEvidence(e: Evidence | undefined): Evidence | null {
  if (!e) return null;
  switch (e.kind) {
    case 'command':
      return maskStable(e.script) ? e : null;
    case 'quote':
      return maskStable(e.path) && maskStable(e.quote) ? e : null;
    case 'run':
    // v0.8 agentic defence (v1.x SEC): a delivery ID (`DeliveryIdSchema`): nothing the mask would change.
    case 'alert':
      return e;
  }
}

/** Masks the text and settles what evidence is kept. Call only after `scanRaiseText` passed. */
export function prepareRaise(input: RaiseInput): PreparedRaise {
  const evidence = storableEvidence(input.evidence);
  return {
    app: input.app,
    title: maskLine(input.title, RAISE_LIMITS.title),
    text: mask(input.text),
    dedupeKey: input.dedupeKey,
    private: input.private,
    evidence,
    initialEvidence: evidence ? null : 'unverified',
  };
}

/** The JSON Schema the MCP tool advertises (refinements are enforced by the parse, not here). */
export function raiseToolInputJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(RaiseInputSchema, { unrepresentable: 'any' }) as Record<string, unknown>;
}
