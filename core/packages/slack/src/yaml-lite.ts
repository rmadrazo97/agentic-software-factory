// A strict reader for the small YAML subset the door needs: `slack.yaml` (flat `key: value`) and
// the app manifest (nested mappings, sequences of scalars). The door may import no npm package
// outside `@slack/*`, so it cannot use `yaml`. Anything outside the subset is refused rather
// than guessed: anchors, aliases, tags, flow collections, block scalars, several documents, tabs.
// Error messages carry a line number and a rule, never the line's text (it may hold a token).

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

export class YamlLiteError extends Error {
  override readonly name = 'YamlLiteError';
  constructor(
    readonly line: number,
    readonly rule: string,
  ) {
    super(`line ${line}: ${rule}`);
  }
}

interface Line {
  no: number;
  indent: number;
  body: string;
}

/** Strips a comment that starts at `#` preceded by whitespace (or at the start), outside quotes. */
function stripComment(text: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i += 1;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1] ?? ''))) {
      return text.slice(0, i);
    }
  }
  return text;
}

function toLines(source: string): Line[] {
  const out: Line[] = [];
  const raw = source.replace(/^﻿/, '').split(/\r?\n/);
  raw.forEach((text, i) => {
    const no = i + 1;
    if (/^\t| \t|^ *\t/.test(text)) throw new YamlLiteError(no, 'tab-indent');
    const body = stripComment(text).trimEnd();
    if (body.trim() === '') return;
    if (/^(---|\.\.\.)(\s|$)/.test(body)) throw new YamlLiteError(no, 'document-marker');
    const indent = body.length - body.trimStart().length;
    out.push({ no, indent, body: body.trimStart() });
  });
  return out;
}

function scalar(text: string, no: number): string | number | boolean | null {
  const t = text.trim();
  if (t.startsWith('"')) {
    if (!t.endsWith('"') || t.length < 2) throw new YamlLiteError(no, 'unterminated-quote');
    try {
      const v: unknown = JSON.parse(t);
      if (typeof v !== 'string') throw new Error('not a string');
      return v;
    } catch {
      throw new YamlLiteError(no, 'bad-double-quoted');
    }
  }
  if (t.startsWith("'")) {
    if (!t.endsWith("'") || t.length < 2) throw new YamlLiteError(no, 'unterminated-quote');
    const inner = t.slice(1, -1);
    if (/(^|[^'])'([^']|$)/.test(inner.replace(/''/g, ''))) throw new YamlLiteError(no, 'bad-single-quoted');
    return inner.replace(/''/g, "'");
  }
  if (/^[&*!|>{[@`%]/.test(t)) throw new YamlLiteError(no, 'unsupported-syntax');
  if (t === '' || t === '~' || t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?(0|[1-9][0-9]{0,14})$/.test(t)) return Number(t);
  if (/: |:$/.test(t)) throw new YamlLiteError(no, 'nested-mapping-on-one-line');
  return t;
}

/** Index of the `:` that ends a mapping key (followed by a space or the end), outside quotes; -1 if none. */
function keyColon(body: string): number {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (quote) {
      if (c === '\\' && quote === '"') i += 1;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ':' && (i === body.length - 1 || body[i + 1] === ' ')) {
      return i;
    }
  }
  return -1;
}

function parseBlock(lines: Line[], start: number, indent: number): { value: YamlValue; next: number } {
  const first = lines[start];
  if (!first) return { value: null, next: start };
  if (first.body === '-' || first.body.startsWith('- ')) return parseSequence(lines, start, indent);
  return parseMapping(lines, start, indent);
}

function parseSequence(lines: Line[], start: number, indent: number): { value: YamlValue[]; next: number } {
  const out: YamlValue[] = [];
  let i = start;
  while (i < lines.length) {
    const l = lines[i] as Line;
    if (l.indent < indent) break;
    if (l.indent > indent) throw new YamlLiteError(l.no, 'bad-indent');
    if (!(l.body === '-' || l.body.startsWith('- '))) throw new YamlLiteError(l.no, 'mixed-block');
    const item = l.body.slice(1).trim();
    if (item === '' || keyColon(item) >= 0) throw new YamlLiteError(l.no, 'sequence-items-must-be-scalars');
    out.push(scalar(item, l.no));
    i += 1;
  }
  return { value: out, next: i };
}

function parseMapping(
  lines: Line[],
  start: number,
  indent: number,
): { value: { [key: string]: YamlValue }; next: number } {
  const out: { [key: string]: YamlValue } = {};
  let i = start;
  while (i < lines.length) {
    const l = lines[i] as Line;
    if (l.indent < indent) break;
    if (l.indent > indent) throw new YamlLiteError(l.no, 'bad-indent');
    if (l.body.startsWith('- ') || l.body === '-') throw new YamlLiteError(l.no, 'mixed-block');
    const colon = keyColon(l.body);
    if (colon <= 0) throw new YamlLiteError(l.no, 'expected-key');
    const key = scalar(l.body.slice(0, colon), l.no);
    if (typeof key !== 'string' || key === '__proto__') throw new YamlLiteError(l.no, 'bad-key');
    if (Object.hasOwn(out, key)) throw new YamlLiteError(l.no, 'duplicate-key');
    const rest = l.body.slice(colon + 1).trim();
    i += 1;
    if (rest !== '') {
      out[key] = scalar(rest, l.no);
      continue;
    }
    const child = lines[i];
    if (child && child.indent > indent) {
      const parsed = parseBlock(lines, i, child.indent);
      out[key] = parsed.value;
      i = parsed.next;
    } else {
      out[key] = null;
    }
  }
  return { value: out, next: i };
}

/** Parses the subset. The top level is a mapping (or empty: null). */
export function parseYamlLite(source: string): YamlValue {
  const lines = toLines(source);
  if (lines.length === 0) return null;
  const first = lines[0] as Line;
  if (first.indent !== 0) throw new YamlLiteError(first.no, 'bad-indent');
  const { value, next } = parseMapping(lines, 0, 0);
  const left = lines[next];
  if (left) throw new YamlLiteError(left.no, 'bad-indent');
  return value;
}
