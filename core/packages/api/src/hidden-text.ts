// Hidden text in instruction and skill files (security 3; §7 step 5; invariant 12). The service
// refuses to publish a step whose change adds any of these to a file in `isHiddenTextScope`.

export type HiddenTextKind = 'invisible' | 'bidi' | 'html-comment' | 'markdown-comment' | 'bare-cr';

export interface HiddenTextHit {
  kind: HiddenTextKind;
  /** 1-based line and column (in code points) of the hit. */
  line: number;
  column: number;
  /** The code point, as `U+XXXX`; absent for a comment. */
  codePoint?: string;
}

/** Bidirectional controls (Trojan Source) and marks. */
export const BIDI_CODE_POINTS: readonly (readonly [number, number])[] = [
  [0x061c, 0x061c], // arabic letter mark
  [0x200e, 0x200f], // LRM, RLM
  [0x202a, 0x202e], // LRE, RLE, PDF, LRO, RLO
  [0x2066, 0x2069], // LRI, RLI, FSI, PDI
];

/** Invisible or zero-width characters, tag characters and variation selectors used to smuggle text. */
export const INVISIBLE_CODE_POINTS: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad], // soft hyphen
  [0x034f, 0x034f], // combining grapheme joiner
  [0x115f, 0x1160], // hangul fillers
  [0x17b4, 0x17b5],
  [0x180b, 0x180f], // mongolian free variation selectors, vowel separator
  [0x200b, 0x200d], // zero-width space, non-joiner, joiner
  [0x2028, 0x2029], // line and paragraph separators (break a line where no newline shows)
  [0x2060, 0x2064], // word joiner, invisible operators
  [0x206a, 0x206f], // deprecated format characters
  [0x3164, 0x3164], // hangul filler
  [0xfe00, 0xfe0e], // variation selectors 1-15 (VS16 U+FE0F, emoji presentation, is allowed)
  [0xfeff, 0xfeff], // zero-width no-break space / BOM
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb], // interlinear annotation
  [0x1bca0, 0x1bca3], // shorthand format controls
  [0x1d173, 0x1d17a], // musical formatting
  [0xe0000, 0xe007f], // tag characters
  [0xe0100, 0xe01ef], // variation selectors supplement
];

function inRanges(cp: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [a, b] of ranges) if (cp >= a && cp <= b) return true;
  return false;
}

/**
 * A Markdown link reference definition used as a comment: `[//]: # (text)`, `[x]: <> "text"`,
 * `[comment]: #`. It never renders, so it hides text exactly as `<!--` does. Up to three spaces
 * of indent, as CommonMark allows.
 */
const MARKDOWN_COMMENT_RE = /^ {0,3}\[[^\]]*\]:[ \t]*(?:#|<>)/u;

/** Every hidden-text hit in `text` (apply it to the added lines only). */
export function findHiddenText(text: string): HiddenTextHit[] {
  const hits: HiddenTextHit[] = [];
  const lines = text.split('\n');
  lines.forEach((lineText, li) => {
    let col = 0;
    for (const ch of lineText) {
      col += 1;
      const cp = ch.codePointAt(0) as number;
      const kind: HiddenTextKind | null = inRanges(cp, BIDI_CODE_POINTS)
        ? 'bidi'
        : inRanges(cp, INVISIBLE_CODE_POINTS)
          ? 'invisible'
          : null;
      if (kind)
        hits.push({
          kind,
          line: li + 1,
          column: col,
          codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
        });
    }
    // A CR is a line ending only right before the newline (CRLF); anywhere else it moves the
    // terminal cursor back and can hide what precedes it.
    const cr = lineText.indexOf('\r');
    if (cr >= 0 && cr < lineText.length - 1) {
      hits.push({ kind: 'bare-cr', line: li + 1, column: [...lineText.slice(0, cr)].length + 1, codePoint: 'U+000D' });
    }
    const at = lineText.indexOf('<!--');
    if (at >= 0) hits.push({ kind: 'html-comment', line: li + 1, column: [...lineText.slice(0, at)].length + 1 });
    if (MARKDOWN_COMMENT_RE.test(lineText)) hits.push({ kind: 'markdown-comment', line: li + 1, column: 1 });
  });
  return hits;
}
