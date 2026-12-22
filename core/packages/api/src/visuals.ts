// AU-19 (plan-autonomy §3, "Visual by default, through portable skills"): the visuals a `triage` or
// `spec` step may return while the `visual` add-on pack is attached. A visual is model-written text,
// so it is untrusted: Mermaid is kept as plain diagram text (the console and the forge render it,
// never the page), and an HTML mock is kept only when it is a static, self-contained page with no
// script, no event handler, no script URL and nothing fetched from anywhere (`visualProblem`). The
// API serves an HTML mock with `VISUAL_HTML_CSP` for a sandboxed iframe (`sandbox=""`).
//
// Nothing here changes a default install: the step output schemas the harness gets and the service
// validates (`STEP_OUTPUT_SCHEMAS`) are unchanged. Only while the pack is attached does a step get
// `visualOutputJsonSchema` (its usual schema plus an optional `visuals` list), and the service splits
// the list off before the usual strict validation (`splitVisuals`).
import { z } from 'zod';
import type { ApiErrorCode } from './errors.js';
import { EXPLAIN_VISUAL_NAME } from './explain.js'; // AU-20
import { findHiddenText } from './hidden-text.js';
import type { ItemState, RunReason } from './states.js';
import { type StepKind, type StepOutputOffer, stepOutputJsonSchema } from './steps.js';
import { isUnsafeForTerminal } from './terminal-text.js';

export const VISUAL_KINDS = ['mermaid', 'html'] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

/** The step kinds that may return visuals while the pack is attached. */
export const VISUAL_STEP_KINDS = ['triage', 'spec'] as const satisfies readonly StepKind[];
export type VisualStepKind = (typeof VISUAL_STEP_KINDS)[number];
export function isVisualStepKind(k: string): k is VisualStepKind {
  return (VISUAL_STEP_KINDS as readonly string[]).includes(k);
}

/** Fixed caps *(ours, AU-19)*. Bytes are UTF-8 bytes of the body. */
export const VISUAL_LIMITS = {
  /** Visuals one step may return. */
  perStep: 3,
  /** Visuals kept per item (by name; a later step replaces a name). */
  perItem: 6,
  /** A Mermaid diagram (a 25-node flowchart is about 2 KB). */
  mermaidBytes: 16 * 1024,
  /** An HTML mock (the `visual:mock` skill's contract: at most 60 KB). */
  htmlBytes: 60 * 1024,
  /** Lines of one Mermaid diagram. */
  mermaidLines: 200,
} as const;

/** A visual's name: lower-case words joined by `-`, at most 40 characters (`flow`, `mock`, `status`). */
export const VISUAL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/**
 * NP-D1 (new-product spec §2.2): the stored name of the design a person sends with `request`
 * (`DesignSchema`). Reserved, so no agent visual can replace it.
 */
export const DESIGN_VISUAL_NAME = 'design';
/**
 * AU-20 review L3: names an agent's visual may not take (`visualProblem`, rule `reserved-name`):
 * `explain` is the `visual:explain` record's, which a visual of that name would replace (and the
 * reverse). The store keeps that name for the record's kind alone. NP-D1: `design` is the
 * requester's design's (`DESIGN_VISUAL_NAME`).
 */
export const RESERVED_VISUAL_NAMES: readonly string[] = [EXPLAIN_VISUAL_NAME, DESIGN_VISUAL_NAME];

/** One visual as a step returns it. Shape only: `visualProblem` checks the body. */
export const VisualSchema = z
  .object({
    kind: z.enum(VISUAL_KINDS),
    name: z.string().regex(VISUAL_NAME_RE),
    body: z.string().min(1).max(VISUAL_LIMITS.htmlBytes),
  })
  .strict();
export type Visual = z.infer<typeof VisualSchema>;
export const VisualsSchema = z.array(VisualSchema).max(VISUAL_LIMITS.perStep);

/** The output field that carries visuals. */
export const VISUALS_FIELD = 'visuals';

/**
 * The `--json-schema` of a `triage` or `spec` step while the pack is attached: the kind's usual wire
 * schema with one more optional property, `visuals`. Derived, so it cannot drift from either.
 */
export function visualOutputJsonSchema(kind: VisualStepKind, offer?: StepOutputOffer): Record<string, unknown> {
  const base = stepOutputJsonSchema(kind, offer);
  const list = z.toJSONSchema(VisualsSchema) as Record<string, unknown>;
  delete list.$schema;
  const properties = { ...((base.properties as Record<string, unknown> | undefined) ?? {}), [VISUALS_FIELD]: list };
  return { ...base, properties };
}

/**
 * Splits `visuals` off a step's structured output. With `offered` false (the pack is not attached),
 * the output is returned untouched, so a `visuals` field fails the usual strict validation as it does
 * today. With `offered` true, `rest` is the output without the field and `visuals` is its raw value
 * (null when absent), still unchecked.
 */
export function splitVisuals(structured: unknown, offered: boolean): { rest: unknown; visuals: unknown } {
  if (!offered || typeof structured !== 'object' || structured === null || Array.isArray(structured)) {
    return { rest: structured, visuals: null };
  }
  if (!Object.hasOwn(structured, VISUALS_FIELD)) return { rest: structured, visuals: null };
  const { [VISUALS_FIELD]: visuals, ...rest } = structured as Record<string, unknown>;
  return { rest, visuals: visuals ?? null };
}

/** Why a visual was refused: a code, never text. */
export const VISUAL_RULES = [
  'too-large',
  'unsafe-char',
  'mermaid-type',
  'mermaid-too-long',
  'mermaid-directive',
  'mermaid-html',
  'mermaid-click',
  'mermaid-link',
  'mermaid-fence',
  'html-script',
  'html-handler',
  'html-script-url',
  'html-external-url',
  'html-iframe',
  'html-object',
  'html-embed',
  'html-link',
  'html-meta',
  'html-base',
  'html-form',
  'html-import',
  'html-css-url',
  'html-css-expression',
  // AU fixes S-L4
  'html-image-set',
  'html-entity',
  'html-tag',
  'html-attribute',
  // AU-20 review L3
  'reserved-name',
] as const;
export type VisualRule = (typeof VISUAL_RULES)[number];

/** The diagram types a Mermaid visual may start with. */
export const MERMAID_TYPES = [
  'flowchart',
  'graph',
  'sequenceDiagram',
  'journey',
  'stateDiagram',
  'stateDiagram-v2',
  'classDiagram',
  'erDiagram',
  'timeline',
] as const;

const utf8Bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

function unsafeChar(body: string): boolean {
  for (const ch of body) {
    const cp = ch.codePointAt(0) ?? 0;
    // Tabs and newlines are kept; a carriage return is refused like every other control.
    if (isUnsafeForTerminal(cp)) return true;
  }
  return false;
}

/** The body's first line that is neither blank nor a `%%` comment. */
function firstDiagramLine(body: string): string | null {
  for (const line of body.split('\n')) {
    const t = line.trim();
    if (t === '' || (t.startsWith('%%') && !t.startsWith('%%{'))) continue;
    return t;
  }
  return null;
}

function mermaidProblem(body: string): VisualRule | null {
  if (utf8Bytes(body) > VISUAL_LIMITS.mermaidBytes) return 'too-large';
  if (body.split('\n').length > VISUAL_LIMITS.mermaidLines) return 'mermaid-too-long';
  // Frontmatter and `%%{init}%%` directives can set the renderer's security level or theme script.
  if (/%%\s*\{/.test(body) || /^\s*---\s*$/m.test(body)) return 'mermaid-directive';
  const first = firstDiagramLine(body);
  const type = first?.split(/\s+/)[0] ?? '';
  if (!(MERMAID_TYPES as readonly string[]).includes(type)) return 'mermaid-type';
  // A fence would end the block a forge comment wraps the diagram in.
  if (body.includes('```') || body.includes('~~~')) return 'mermaid-fence';
  // HTML labels: a `<` that opens a tag, a comment or a declaration (arrows such as `<--` and
  // `<|--` stay allowed).
  if (/<\s*[A-Za-z/!?]/.test(body) || /&#|&[a-z]+;/i.test(body)) return 'mermaid-html';
  // `click` (and its `callback` / `call` forms) runs a function or opens a link on the viewer's page.
  if (/^\s*click\s/im.test(body) || /\bcallback\b/i.test(body) || /\bcall\s+[A-Za-z_$][\w$]*\s*\(/.test(body)) {
    return 'mermaid-click';
  }
  // Sequence-diagram menus (`link`, `links`) and any URL: a diagram is text, not a way out.
  if (
    /^\s*links?\s/im.test(body) ||
    /\b[a-z][a-z0-9+.-]*:\/\//i.test(body) ||
    /javascript\s*:/i.test(body) ||
    /url\s*\(/i.test(body)
  ) {
    return 'mermaid-link';
  }
  return null;
}

// ---- AU fixes S-L4: decoding before the scan, and the allowlists ----

/**
 * The named character references a mock may hold, decoded before the scan (with `;`; the names that
 * spell URL punctuation are here so a spelled scheme is caught). Any other `&name;` is refused
 * (`html-entity`): the scan cannot see through a reference it does not decode.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  middot: '·',
  bull: '•',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  times: '×',
  divide: '÷',
  deg: '°',
  plusmn: '±',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  check: '✓',
  cross: '✗',
  colon: ':',
  sol: '/',
  bsol: '\\',
  lpar: '(',
  rpar: ')',
  period: '.',
  comma: ',',
  semi: ';',
  excl: '!',
  quest: '?',
  num: '#',
  percnt: '%',
  equals: '=',
  plus: '+',
  commat: '@',
  lowbar: '_',
  dollar: '$',
  tab: '\t',
  newline: '\n',
};

function codePoint(n: number): string {
  return Number.isFinite(n) ? String.fromCodePoint(n % 0x110000) : '�';
}

/** Numeric and known named references decoded; an unknown named one is kept as written. */
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]{1,8});?/gi, (_m, h: string) => codePoint(Number.parseInt(h, 16)))
    .replace(/&#([0-9]{1,10});?/g, (_m, d: string) => codePoint(Number.parseInt(d, 10)))
    .replace(/&([a-z][a-z0-9]*);/gi, (m, n: string) => NAMED_ENTITIES[n.toLowerCase()] ?? m);
}

/** An `&name;` the decoder does not know (refused). */
function unknownEntity(body: string): boolean {
  for (const m of body.matchAll(/&([a-z][a-z0-9]*);/gi)) {
    if (!Object.hasOwn(NAMED_ENTITIES, (m[1] ?? '').toLowerCase())) return true;
  }
  return false;
}

/** CSS escapes decoded (`\75 rl(` is `url(`; `\:` is `:`); an escaped line break is dropped. */
function decodeCssEscapes(s: string): string {
  return s
    .replace(/\\([0-9a-f]{1,6})[ \t\n\f]?/gi, (_m, h: string) => codePoint(Number.parseInt(h, 16)))
    .replace(/\\\n/g, '')
    .replace(/\\([^\n])/g, '$1');
}

/**
 * The body as a browser could read a scheme or a CSS function in it: references and CSS escapes
 * decoded (twice: an escape may spell a reference, and the other way round), whitespace and
 * controls removed, lower-cased.
 */
function normalisedForSchemes(body: string): string {
  return (
    decodeCssEscapes(decodeEntities(decodeCssEscapes(decodeEntities(body))))
      // biome-ignore lint/suspicious/noControlCharactersInRegex: controls split a scheme in a browser's eyes only.
      .replace(/[\s\u0000-\u001f]+/g, '')
      .toLowerCase()
  );
}

/** The elements a mock may use: static HTML and inline SVG shapes. Anything else is `html-tag`. */
const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'html',
  'head',
  'body',
  'title',
  'style',
  'main',
  'header',
  'footer',
  'nav',
  'section',
  'article',
  'aside',
  'div',
  'span',
  'p',
  'br',
  'hr',
  'wbr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'small',
  'mark',
  'code',
  'pre',
  'kbd',
  'samp',
  'var',
  'blockquote',
  'q',
  'abbr',
  'cite',
  'dfn',
  'time',
  'sup',
  'sub',
  'del',
  'ins',
  'figure',
  'figcaption',
  'address',
  'label',
  'input',
  'button',
  'select',
  'option',
  'optgroup',
  'textarea',
  'fieldset',
  'legend',
  'details',
  'summary',
  'progress',
  'meter',
  'output',
  'a',
  'img',
  // inline SVG: shapes, text and gradients (no `use`, `image`, `foreignObject`, `animate`, `set`)
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'desc',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
]);

/** The attributes a mock may use (plus `aria-*` and `data-*`). No URL attribute is among them. */
const ALLOWED_ATTRS: ReadonlySet<string> = new Set([
  'class',
  'id',
  'style',
  'title',
  'lang',
  'dir',
  'role',
  'hidden',
  'tabindex',
  'translate',
  'colspan',
  'rowspan',
  'scope',
  'headers',
  'span',
  'type',
  'name',
  'value',
  'placeholder',
  'checked',
  'disabled',
  'selected',
  'readonly',
  'for',
  'alt',
  'open',
  'min',
  'max',
  'step',
  'low',
  'high',
  'optimum',
  'rows',
  'cols',
  'size',
  'maxlength',
  'minlength',
  'multiple',
  'required',
  'label',
  'datetime',
  'start',
  'reversed',
  'width',
  'height',
  'align',
  'valign',
  // SVG presentation and geometry
  'viewbox',
  'xmlns',
  'd',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'opacity',
  'color',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'dx',
  'dy',
  'points',
  'transform',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'preserveaspectratio',
  'vector-effect',
  'shape-rendering',
]);

/** The one `xmlns` value an inline SVG may carry. */
const SVG_NS = 'http://www.w3.org/2000/svg';

/** One attribute of a tag as a browser reads it: the lower-cased name, the raw value, and its span. */
interface RawAttr {
  readonly name: string;
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

/**
 * What a `<` at `lt` opens, read as a browser reads it: text (`a < b`, `</ x`), a comment opener
 * or `<!doctype html>` (skipped), a refused declaration (`<?`, any other `<!`), or a tag with its
 * attributes up to its `>` (`end` is the index of that `>`, or the body's length when none).
 */
type TagRead =
  | { readonly kind: 'text' | 'skip'; readonly next: number }
  | { readonly kind: 'bad' }
  | {
      readonly kind: 'tag';
      readonly tag: string;
      readonly closing: boolean;
      readonly attrs: readonly RawAttr[];
      readonly end: number;
    };

function readTag(body: string, lt: number): TagRead {
  const n = body.length;
  let i = lt + 1;
  const next = body[i] ?? '';
  if (next === '!') {
    if (body.startsWith('<!--', lt)) return { kind: 'skip', next: lt + 4 };
    if (/^<!doctype\s+html\s*>/i.test(body.slice(lt, lt + 40))) {
      return { kind: 'skip', next: body.indexOf('>', lt) + 1 };
    }
    return { kind: 'bad' };
  }
  if (next === '?') return { kind: 'bad' };
  const closing = next === '/';
  if (closing) i += 1;
  const m = /^[A-Za-z][A-Za-z0-9:-]*/.exec(body.slice(i, i + 64));
  if (!m) return { kind: 'text', next: i };
  const tag = m[0].toLowerCase();
  i += m[0].length;
  const attrs: RawAttr[] = [];
  // Attributes, as a browser reads them, up to the tag's `>`. Whitespace is HTML's (tab, LF, FF, CR,
  // space), never JS `\s`: a browser keeps U+00A0 in a value, so `href=\u00A0"#x"` is not a fragment.
  for (;;) {
    while (i < n && /[\t\n\f\r /]/.test(body[i] as string)) i += 1;
    if (i >= n || body[i] === '>') break;
    const start = i;
    i += 1; // a name may start with `=` (a browser keeps it in the name)
    while (i < n && !/[\t\n\f\r />=]/.test(body[i] as string)) i += 1;
    const name = body.slice(start, i).toLowerCase();
    let end = i;
    while (i < n && /[\t\n\f\r ]/.test(body[i] as string)) i += 1;
    let value = '';
    if (body[i] === '=') {
      i += 1;
      while (i < n && /[\t\n\f\r ]/.test(body[i] as string)) i += 1;
      const q = body[i];
      if (q === '"' || q === "'") {
        const close = body.indexOf(q, i + 1);
        value = body.slice(i + 1, close < 0 ? n : close);
        i = close < 0 ? n : close + 1;
      } else {
        const s = i;
        while (i < n && !/[\t\n\f\r >]/.test(body[i] as string)) i += 1;
        value = body.slice(s, i);
      }
      end = i;
    }
    attrs.push({ name, value, start, end });
  }
  return { kind: 'tag', tag, closing, attrs, end: i };
}

/**
 * Every tag and attribute of the body, against the allowlists. A `<` that opens no tag (`a < b`)
 * is text; `<!doctype html>` and a comment opener are the only declarations; `<?` and any other
 * `<!` are refused. Tags inside a comment, `<style>` or `<title>` are checked too (fail closed).
 */
function markupProblem(body: string): VisualRule | null {
  let i = 0;
  for (;;) {
    const lt = body.indexOf('<', i);
    if (lt < 0) return null;
    const t = readTag(body, lt);
    if (t.kind === 'bad') return 'html-tag';
    if (t.kind !== 'tag') {
      i = t.next;
      continue;
    }
    i = t.end + 1;
    if (!ALLOWED_TAGS.has(t.tag)) return 'html-tag';
    if (t.closing) continue;
    for (const { name: attr, value } of t.attrs) {
      if (attr === 'xmlns') {
        if (t.tag !== 'svg' || decodeEntities(value).trim() !== SVG_NS) return 'html-attribute';
        continue;
      }
      if (attr.startsWith('aria-') || attr.startsWith('data-')) {
        if (!/^(?:aria|data)-[a-z0-9-]+$/.test(attr)) return 'html-attribute';
        continue;
      }
      if (!ALLOWED_ATTRS.has(attr)) return 'html-attribute';
    }
  }
}
// ---- end AU fixes S-L4 ----

/** Attributes that load or navigate to a URL (AU fixes S-L4: any of them is refused, whatever its value). */
const URL_ATTR =
  /(?:^|[\s"'/<`])(?:src|href|srcset|imagesrcset|lowsrc|dynsrc|action|formaction|poster|background|data|xlink:href|ping|cite|longdesc|manifest|codebase|usemap)\s*=/i;

function htmlProblem(body: string): VisualRule | null {
  if (utf8Bytes(body) > VISUAL_LIMITS.htmlBytes) return 'too-large';
  // Scanned over the whole body, not tag by tag: a `>` inside a quoted value cannot hide anything
  // (a match in plain text refuses the mock too: fail closed).
  if (/<\s*script/i.test(body)) return 'html-script';
  if (/<\s*i?frame/i.test(body) || /<\s*portal/i.test(body)) return 'html-iframe';
  if (/<\s*object/i.test(body) || /<\s*applet/i.test(body)) return 'html-object';
  if (/<\s*embed/i.test(body)) return 'html-embed';
  if (/<\s*link/i.test(body)) return 'html-link';
  if (/<\s*meta/i.test(body)) return 'html-meta';
  if (/<\s*base/i.test(body)) return 'html-base';
  if (/<\s*form/i.test(body)) return 'html-form';
  if (/[\s"'/`]on[a-z]+\s*=/i.test(body)) return 'html-handler';
  const flat = normalisedForSchemes(body);
  if (flat.includes('javascript:') || flat.includes('vbscript:')) return 'html-script-url';
  if (flat.includes('@import')) return 'html-import';
  if (flat.includes('expression(') || flat.includes('-moz-binding') || flat.includes('behavior:')) {
    return 'html-css-expression';
  }
  // AU fixes S-L4: `image-set(` (and `-webkit-image-set(`) picks a URL as `url(` does, quoted or not.
  if (flat.includes('image-set(')) return 'html-image-set';
  // `url(` only to an inline `data:` image; anything else would fetch.
  for (const m of flat.matchAll(/url\(([^)]*)/g)) {
    if (!/^["']?data:image\//.test(m[1] ?? '')) return 'html-css-url';
  }
  // AU fixes S-L4: no URL attribute at all (`src`, `href`, `srcset`, `xlink:href`, `action`,
  // `formaction`, `poster`, `background`, …), whatever its value: a mock loads and links nothing.
  if (URL_ATTR.test(body)) return 'html-external-url';
  // AU fixes S-L4: a reference the scan cannot decode, then the tag and attribute allowlists.
  if (unknownEntity(body)) return 'html-entity';
  return markupProblem(body);
}

/**
 * The first rule a visual breaks, or null when it may be kept. Pure. Mermaid must be one diagram of
 * `MERMAID_TYPES`, plain text (no HTML, directive, `click`, link or fence). HTML must hold no
 * `<script`, `on*=` handler, `javascript:` URL, URL attribute (`src`, `href`, `srcset`,
 * `xlink:href`, `action`, `formaction`, `poster`, `background`, …, whatever the value),
 * `<iframe`, `<object`, `<embed`, `<link`, `<meta`, `<base`, `<form`, `@import`, `image-set(`, or
 * `url(` to anything but `data:image/`, read after references and CSS escapes are decoded; and
 * (AU fixes S-L4) only the tags and attributes of the allowlists (`ALLOWED_TAGS`, `ALLOWED_ATTRS`,
 * `aria-*`, `data-*`) and known named references. Both kinds refuse a control, bidi or invisible
 * character and an oversized body.
 *
 * The check is one layer: every surface that renders a stored mock must also send
 * `VISUAL_HTML_CSP` (as `VISUAL_RAW_HEADERS`) and show it only in `<iframe sandbox="">`.
 */
export function visualProblem(v: Visual): VisualRule | null {
  if (RESERVED_VISUAL_NAMES.includes(v.name)) return 'reserved-name'; // AU-20 review L3
  return bodyProblem(v.kind, v.body);
}

/** `visualProblem` without the name: the body's first broken rule. */
function bodyProblem(kind: VisualKind, body: string): VisualRule | null {
  if (unsafeChar(body)) return 'unsafe-char';
  return kind === 'mermaid' ? mermaidProblem(body) : htmlProblem(body);
}

// ---- NP-D1 (new-product spec §2.2): a design the person sends with `request` ----

/** The cap on a design's body, in UTF-8 bytes *(ours)*: it rides in a request body capped at 64 KiB. */
export const DESIGN_LIMITS = { htmlBytes: 32 * 1024 } as const;

/**
 * `request.input.design`: one static HTML page, the person's own mock. Shape only (the string cap
 * counts UTF-16 units); `designProblem` checks the bytes and the body. The service checks it before
 * and after masking, refuses the whole request when it fails (`designActionError`), and stores it
 * as the item's visual `DESIGN_VISUAL_NAME`. It is data, never instructions.
 */
export const DesignSchema = z
  .object({
    kind: z.literal('html'),
    body: z.string().min(1).max(DESIGN_LIMITS.htmlBytes),
  })
  .strict();
export type Design = z.infer<typeof DesignSchema>;

/** The checks a design can fail: an HTML visual's (never a name or Mermaid rule), and hidden text. */
export type DesignCheck = Exclude<VisualRule, 'reserved-name' | `mermaid-${string}`> | 'hidden-text';
/** Why a design refused its request: `design-` and the check, a code, never text. */
export type DesignRule = `design-${DesignCheck}`;
/** The refusal of a request with a design while the `visual` pack is not pinned. */
export const DESIGN_UNAVAILABLE_RULE = 'design-unavailable';
export type DesignRefusalRule = DesignRule | typeof DESIGN_UNAVAILABLE_RULE;

/**
 * True when the body has an end tag a browser reads as a bogus comment or whose text it drops:
 * `</` not followed by an ASCII letter (`</ x>`, `</1 x>`, `</>`), or an end tag with anything but
 * whitespace before its `>` (`</p data-x="...">`, `</p/>`, `</p_x>`), with the tag name
 * read as `markupProblem` reads it. The page never shows that text, so a
 * person cannot see it, while an agent reading the raw file can. Fails closed: also hits the same
 * characters inside an attribute value or `<style>`.
 */
function hiddenEndTag(body: string): boolean {
  for (let lt = body.indexOf('</'); lt >= 0; lt = body.indexOf('</', lt + 2)) {
    const m = /^<\/[A-Za-z][A-Za-z0-9:-]*\s*(.)?/.exec(body.slice(lt, lt + 80));
    if (m?.[1] !== '>') return true;
  }
  return false;
}

// ---- NP-D1b: the ordinary HTML of a saved page, accepted in a design only ----

/** `<meta charset>`'s one value a design may carry. */
const DESIGN_CHARSET = /^utf-?8$/i;
/** One `key=value` of a design's `<meta name="viewport" content>`: listed keys and values only, no free text. */
const VIEWPORT_PAIR =
  /^(?:width|height|initial-scale|minimum-scale|maximum-scale|user-scalable|viewport-fit|shrink-to-fit|interactive-widget)\s*=\s*(?:device-width|device-height|\d{1,4}(?:\.\d{1,3})?|yes|no|auto|contain|cover|resizes-visual|resizes-content|overlays-content)$/i;
/** A viewport `content`: at most 256 characters, 1 to 9 pairs split by `,` or `;` (one trailing). */
function viewportContent(v: string): boolean {
  if (v.length > 256) return false;
  const parts = v.split(/[,;]/).map((p) => p.trim());
  if (parts.length > 1 && parts.at(-1) === '') parts.pop();
  return parts.length <= 9 && parts.every((p) => VIEWPORT_PAIR.test(p));
}
/** An `<a href>` a design may carry: this page's own fragment, spelled with no reference. */
const DESIGN_HREF = /^#[A-Za-z0-9_.:-]{0,64}$/;
/** An `<img src>` a design may carry: a base64 raster image, spelled with no reference or whitespace. */
const DESIGN_IMG_SRC = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]*={0,2}$/i;

/** A `<meta>` that only names the page's encoding (`charset="utf-8"`) or its viewport. */
function designMeta(attrs: readonly RawAttr[]): boolean {
  const names = attrs.map((a) => a.name);
  if (new Set(names).size !== names.length) return false; // a browser keeps the first: refuse both
  const value = (name: string) => attrs.find((a) => a.name === name)?.value ?? '';
  if (names.length === 1 && names[0] === 'charset') return DESIGN_CHARSET.test(value('charset'));
  if (names.length === 2 && names.includes('name') && names.includes('content')) {
    return /^viewport$/i.test(value('name')) && viewportContent(value('content'));
  }
  return false;
}

/**
 * The body the HTML checks read for a design: the ordinary constructs of a saved page that an HTML
 * visual refuses, blanked (each character a space), and nothing else changed. Read by `readTag`, as
 * `markupProblem` reads it, on open tags only:
 * - `<meta charset="utf-8">` and `<meta name="viewport" content="…">` (only listed keys and values),
 *   with no other or repeated attribute: the whole tag;
 * - `href` on `<a>` with a fragment of this page (`#`, `#pay`): the attribute;
 * - `src` on `<img>` with a base64 `data:image/` of a raster type: the attribute.
 * Every other `<meta>`, `href` or `src` stays and is refused as before (`html-meta`,
 * `html-external-url`), and so does any reference (`&…;`) in those values. The page's CSP allows
 * `data:` images only, so none of them loads or links anything.
 */
function designScanBody(body: string): string {
  const spans: [number, number][] = [];
  let i = 0;
  for (;;) {
    const lt = body.indexOf('<', i);
    if (lt < 0) break;
    const t = readTag(body, lt);
    if (t.kind === 'bad') break; // refused by `markupProblem` all the same
    if (t.kind !== 'tag') {
      i = t.next;
      continue;
    }
    i = t.end + 1;
    if (t.closing) continue;
    if (t.tag === 'meta') {
      if (t.end < body.length && designMeta(t.attrs)) spans.push([lt, t.end + 1]);
      continue;
    }
    for (const a of t.attrs) {
      if (
        (t.tag === 'a' && a.name === 'href' && DESIGN_HREF.test(a.value)) ||
        (t.tag === 'img' && a.name === 'src' && DESIGN_IMG_SRC.test(a.value))
      ) {
        spans.push([a.start, a.end]);
      }
    }
  }
  let out = '';
  let at = 0;
  for (const [from, to] of spans) {
    out += `${body.slice(at, from)}${' '.repeat(to - from)}`;
    at = to;
  }
  return out + body.slice(at);
}

/** The elements whose text a browser never reads as markup: a `<!--` in them is text, not a comment. */
const RAW_TEXT_OPEN = /^<(script|style|title|textarea|xmp|iframe|noembed|noframes|plaintext)(?=[\s/>])/i;

/**
 * NP-D1b: a design as the service keeps it: CRLF line ends made LF, and every complete HTML
 * comment dropped, ended where a browser ends it (`<!-->`, `<!--->`, the first `-->` or `--!>`).
 * Pure. A comment is text the person never sees and an agent reading the file does, so it is
 * removed, never kept: run `designProblem` on this output, which still refuses any `<!--` left (an
 * unclosed comment, one inside `<style>`, `<title>` or `<textarea>`, where a browser shows it as
 * text, or one that dropping another spelled), and store exactly what it checked.
 */
export function designBody(body: string): string {
  const s = body.replace(/\r\n/g, '\n');
  let out = '';
  let at = 0;
  let i = 0;
  for (;;) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    const raw = RAW_TEXT_OPEN.exec(s.slice(lt, lt + 12));
    if (raw) {
      // Case-insensitive by regex: lower-casing can change the length of other text.
      const closeRe = new RegExp(`</${raw[1] as string}`, 'gi');
      closeRe.lastIndex = lt + 1;
      const close = closeRe.exec(s);
      if (!close) break;
      i = close.index + 2;
      continue;
    }
    if (!s.startsWith('<!--', lt)) {
      i = lt + 1;
      continue;
    }
    let end: number;
    if (s.startsWith('<!-->', lt)) end = lt + 5;
    else if (s.startsWith('<!--->', lt)) end = lt + 6;
    else {
      // One search for whichever ending comes first: two `indexOf`s each ran to the end of the text
      // when their ending was absent, quadratic over many comments.
      const ending = /--!?>/g;
      ending.lastIndex = lt + 4;
      const m = ending.exec(s);
      if (!m) break; // unclosed: kept, and refused
      end = m.index + m[0].length;
    }
    out += s.slice(at, lt);
    at = end;
    i = end;
  }
  return out + s.slice(at);
}
// ---- end NP-D1b ----

/**
 * The first rule a design's body breaks, or null when it may be kept. Pure. The HTML checks of
 * `visualProblem` (without the reserved name, which the design itself takes), the byte cap of
 * `DESIGN_LIMITS`, and no hidden text: `findHiddenText` (invisible or bidi characters, `<!--`
 * comments) and `hiddenEndTag` (a bogus comment or an end tag's attributes). NP-D1b: the HTML
 * checks read `designScanBody`, so a design (never an agent's visual) may carry
 * `<meta charset="utf-8">`, the viewport `<meta>`, `<a href="#…">` and a base64 raster
 * `<img src="data:image/…">`; comments are dropped by `designBody` before this check, never kept.
 * Text that is in the markup but hidden by CSS or attributes (`hidden`, `display:none`, `<title>`,
 * `data-*`) is not caught here: the fixed "data, never instructions" framing is the control for it.
 */
export function designProblem(body: string): DesignRule | null {
  if (utf8Bytes(body) > DESIGN_LIMITS.htmlBytes) return 'design-too-large';
  if (unsafeChar(body)) return 'design-unsafe-char';
  const rule = bodyProblem('html', designScanBody(body));
  if (rule) return `design-${rule as DesignCheck}`;
  if (findHiddenText(body).length > 0 || hiddenEndTag(body)) return 'design-hidden-text';
  return null;
}

/**
 * The `ApiError` code a design refusal is thrown with (`new ApiError(designActionError(rule),
 * <fixed text>, rule)`): the person can fix a design (`invalid-input`); the missing pack is the
 * install's (`refused`). No event and no `request.refused` row: nothing is created.
 */
export function designActionError(rule: DesignRefusalRule): ApiErrorCode {
  return rule === DESIGN_UNAVAILABLE_RULE ? 'refused' : 'invalid-input';
}
// ---- end NP-D1 ----

/**
 * The headers the API sends with a visual's raw body (`GET /v1/items/<key>/visuals/<name>`): no
 * script, no fetch, no form, no base and a sandbox even when it is opened on its own. The console
 * still shows it only in `<iframe sandbox="">`.
 */
export const VISUAL_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox";
export const VISUAL_RAW_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'content-security-policy': VISUAL_HTML_CSP,
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
});

// ---- AU-20: the stored kinds add `explain` (the `visual:explain` record, JSON built by the service
// around the agent's checked doc), stored by a `triage`, `spec` or `verify` step. An agent's
// `visuals` list still takes `VISUAL_KINDS` only. ----
export const STORED_VISUAL_KINDS = [...VISUAL_KINDS, 'explain'] as const;
export type StoredVisualKind = (typeof STORED_VISUAL_KINDS)[number];
export const STORED_VISUAL_STEP_KINDS = [...VISUAL_STEP_KINDS, 'verify'] as const;
export type StoredVisualStepKind = (typeof STORED_VISUAL_STEP_KINDS)[number];
/** What `VisualStore.put` takes: an agent's checked visual, or the service's explain record. */
export type StorableVisual = Visual | { kind: 'explain'; name: string; body: string };
// ---- end AU-20 ----

/** One stored visual, as the API serves it (`GET /v1/items/<key>/visuals`). */
export const StoredVisualSchema = z
  .object({
    name: z.string().regex(VISUAL_NAME_RE),
    kind: z.enum(STORED_VISUAL_KINDS), // AU-20
    stepKind: z.enum(STORED_VISUAL_STEP_KINDS), // AU-20
    bytes: z.number().int().positive(),
    createdAt: z.string(),
    body: z.string(),
  })
  .strict();
export type StoredVisual = z.infer<typeof StoredVisualSchema>;

export const ItemVisualsViewSchema = z
  .object({ key: z.string(), visuals: z.array(StoredVisualSchema).max(VISUAL_LIMITS.perItem) })
  .strict();
export type ItemVisualsView = z.infer<typeof ItemVisualsViewSchema>;

/**
 * AU-19: the store port of the visuals table (`item_visuals`, migration `…09000000010_visual`). The
 * body is masked text in `run_text` (kind `report`), so it expires with the other run text and goes
 * with it (`TEXT_TTL_DAYS`). `put` replaces a visual of the same name on the item.
 */
export interface VisualStore {
  put(i: {
    workItemId: string;
    stepId: string | null;
    stepKind: StoredVisualStepKind; // AU-20
    visual: StorableVisual; // AU-20
    expiresAt: Date;
  }): Promise<void>;
  /** The item's visuals whose text has not expired, by name. */
  list(workItemId: string): Promise<StoredVisual[]>;
}

// ---- the status diagram for a tracker comment (AU-2's status comments embed it) ----

/** The happy path, in plain words (AU-15: status reads for every role). */
const PATH: readonly { state: ItemState; label: string }[] = [
  { state: 'created', label: 'Asked' },
  { state: 'triaged', label: 'Brief ready' },
  { state: 'queued', label: 'Accepted' },
  { state: 'running', label: 'Building' },
  { state: 'in_review', label: 'In review' },
  { state: 'merged', label: 'Shipped' },
];

/**
 * A fenced Mermaid block of the item's statuses for an issue comment: the path from asked to
 * shipped, the current status highlighted; a failed or cancelled item ends in a highlighted stop
 * node naming the reason code. Pure, and fixed text only (no brief or model text), so it is safe on
 * a public repo (plan-autonomy §4 line 6). The forge renders it, on the phone too.
 */
export function mermaidBlockFor(item: { readonly state: ItemState; readonly reason?: RunReason | null }): string {
  const lines = ['flowchart LR'];
  PATH.forEach((p, i) => {
    const now = p.state === item.state ? ':::now' : '';
    lines.push(`  s${i}["${p.label}"]${now}`);
  });
  for (let i = 1; i < PATH.length; i++) lines.push(`  s${i - 1} --> s${i}`);
  if (item.state === 'failed' || item.state === 'cancelled') {
    const word = item.state === 'failed' ? 'Failed' : 'Cancelled';
    const reason = item.reason && /^[a-z0-9-]{1,40}$/.test(item.reason) ? `: ${item.reason}` : '';
    lines.push(`  stop["${word}${reason}"]:::now`, '  s3 -.-> stop');
  }
  lines.push('  classDef now fill:#fde68a,stroke:#b45309,stroke-width:2px,color:#111');
  return `\`\`\`mermaid\n${lines.join('\n')}\n\`\`\``;
}

/**
 * A stored Mermaid visual as a fenced block, or null (an HTML mock, or a body that breaks a rule).
 * Model-written: AU-2 embeds it only where the brief's body may go (`tracker.updates: detailed`,
 * never on a private item).
 */
export function visualMermaidBlock(v: Pick<Visual, 'kind' | 'name' | 'body'>): string | null {
  if (v.kind !== 'mermaid' || visualProblem({ kind: v.kind, name: v.name, body: v.body }) !== null) return null;
  return `\`\`\`mermaid\n${v.body.replace(/\n+$/, '')}\n\`\`\``;
}
