// Layer 1, parse: YAML 1.2 (core schema) with line numbers. Refuses what the spec refuses
// (anchors and aliases, duplicate keys, several documents) and, to keep manifests plain data,
// explicit tags, non-UTF-8 bytes and oversized files.
import type { SpecProblem } from '@asf/api';
import type { Document, Node } from 'yaml';
import { isMap, isPair, isScalar, isSeq, LineCounter, parseAllDocuments, visit } from 'yaml';
import { problem } from './problems.js';

/** Manifests are small; a larger file is refused before it is parsed. */
export const MAX_FILE_BYTES = 256 * 1024;

export type DocPath = readonly (string | number)[];

export interface ParsedYaml {
  readonly value: unknown;
  /** Line of the key (or list item) at `path`, else of its nearest present ancestor. */
  locate(path: DocPath): number;
}

export type ParseResult = { ok: true; parsed: ParsedYaml } | { ok: false; problems: SpecProblem[] };

const FIX_SYNTAX = 'Fix the YAML syntax at that line.';

/** Decodes bytes as strict UTF-8 (a leading BOM is dropped). */
export function decode(
  file: string,
  bytes: Buffer,
): { ok: true; text: string } | { ok: false; problems: SpecProblem[] } {
  if (bytes.length > MAX_FILE_BYTES) {
    return {
      ok: false,
      problems: [
        problem(
          'parse',
          'parse.too-large',
          file,
          null,
          `file is ${bytes.length} bytes; the limit is ${MAX_FILE_BYTES}`,
          'Keep manifests small; move prose into skills.',
        ),
      ],
    };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      problems: [problem('parse', 'parse.encoding', file, null, 'file is not valid UTF-8', 'Save the file as UTF-8.')],
    };
  }
}

function lineOf(lc: LineCounter, offset: number | undefined, lineOffset: number): number {
  return lc.linePos(offset ?? 0).line + lineOffset;
}

/** Parses one YAML document. `lineOffset` shifts reported lines (Markdown frontmatter). */
export function parseYaml(file: string, text: string, lineOffset = 0): ParseResult {
  const lc = new LineCounter();
  const docs = parseAllDocuments(text, {
    lineCounter: lc,
    version: '1.2',
    schema: 'core',
    uniqueKeys: true,
    strict: true,
    prettyErrors: false,
  });
  const problems: SpecProblem[] = [];
  if (!Array.isArray(docs) || docs.length === 0) {
    return {
      ok: false,
      problems: [problem('parse', 'parse.empty', file, null, 'file is empty', 'Write the manifest.')],
    };
  }
  if (docs.length > 1) {
    const second = docs[1] as Document;
    problems.push(
      problem(
        'parse',
        'parse.multiple-documents',
        file,
        lineOf(lc, second.range?.[0], lineOffset),
        `file holds ${docs.length} YAML documents; one is allowed`,
        'Remove the `---` separator and keep one document per file.',
      ),
    );
  }
  const doc = docs[0] as Document;
  for (const err of [...doc.errors, ...doc.warnings]) {
    const line = lineOf(lc, err.pos[0], lineOffset);
    if (err.code === 'DUPLICATE_KEY') {
      problems.push(
        problem('parse', 'parse.duplicate-key', file, line, 'a key appears twice in one mapping', 'Keep one of them.'),
      );
    } else {
      problems.push(problem('parse', 'parse.yaml', file, line, `YAML error ${err.code}`, FIX_SYNTAX));
    }
  }
  visit(doc, {
    Alias(_key, node) {
      problems.push(
        problem(
          'parse',
          'parse.alias',
          file,
          lineOf(lc, node.range?.[0], lineOffset),
          'YAML aliases are not allowed',
          'Write the value out in full.',
        ),
      );
    },
    Node(_key, node) {
      if (node.anchor) {
        problems.push(
          problem(
            'parse',
            'parse.anchor',
            file,
            lineOf(lc, node.range?.[0], lineOffset),
            'YAML anchors are not allowed',
            'Remove the `&` anchor.',
          ),
        );
      }
      if (node.tag) {
        problems.push(
          problem(
            'parse',
            'parse.tag',
            file,
            lineOf(lc, node.range?.[0], lineOffset),
            'explicit YAML tags are not allowed',
            'Remove the `!` tag; quote the value if it must be a string.',
          ),
        );
      }
    },
  });
  if (problems.length > 0) return { ok: false, problems };

  const value: unknown = doc.toJS({ maxAliasCount: 0 });
  const root = doc.contents as Node | null;
  const locate = (path: DocPath): number => {
    let node: unknown = root;
    let line = lineOf(lc, root?.range?.[0], lineOffset);
    for (const seg of path) {
      if (isMap(node)) {
        const pair = node.items.find((p) => isPair(p) && isScalar(p.key) && p.key.value === seg);
        if (!pair) break;
        const key = pair.key as Node;
        line = lineOf(lc, key.range?.[0], lineOffset);
        node = pair.value;
      } else if (isSeq(node) && typeof seg === 'number') {
        const item = node.items[seg] as Node | undefined;
        if (!item) break;
        line = lineOf(lc, item.range?.[0], lineOffset);
        node = item;
      } else {
        break;
      }
    }
    return line;
  };
  return { ok: true, parsed: { value, locate } };
}

export interface Frontmatter {
  readonly yaml: string;
  /** Lines before the YAML text (the opening `---`). */
  readonly lineOffset: number;
  readonly body: string;
}

/** Splits `---\n<yaml>\n---\n<body>`. Null when the file has no frontmatter. */
export function splitFrontmatter(text: string): Frontmatter | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  return { yaml: match[1] ?? '', lineOffset: 1, body: text.slice(match[0].length) };
}
