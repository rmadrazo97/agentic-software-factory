// Text bound for a terminal (review M3). Brief titles and other strings that come from a model
// reading untrusted request text may carry escape sequences (an OSC-52 clipboard write, a screen
// retitle), bidi controls or invisible characters. Every door that prints such text passes it
// through here: each unsafe character is shown as `\u{…}`, so nothing is hidden or executed.
import { BIDI_CODE_POINTS, INVISIBLE_CODE_POINTS } from './hidden-text.js';

function inRanges(cp: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [a, b] of ranges) if (cp >= a && cp <= b) return true;
  return false;
}

/** C0 controls except tab and newline, DEL, C1 controls, bidi controls, invisible and format characters. */
export function isUnsafeForTerminal(cp: number): boolean {
  if (cp < 0x20) return cp !== 0x09 && cp !== 0x0a;
  if (cp >= 0x7f && cp <= 0x9f) return true;
  if (cp === 0x00ad || cp === 0xfeff || (cp >= 0xfff9 && cp <= 0xfffb)) return true;
  return inRanges(cp, BIDI_CODE_POINTS) || inRanges(cp, INVISIBLE_CODE_POINTS) || (cp >= 0x200b && cp <= 0x200f);
}

/** Keeps tabs and newlines; escapes every other unsafe character. */
export function terminalClean(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    out += isUnsafeForTerminal(cp) ? `\\u{${cp.toString(16)}}` : ch;
  }
  return out;
}

/** One line: newlines folded to spaces too (titles, codes, URLs, branch names). */
export function terminalLine(text: string): string {
  return terminalClean(text.replace(/\r?\n/g, ' '));
}
