// O2 parse (plan-ofs §6.1): YAML 1.2 core, one document, duplicate keys refused, non-string mapping keys
// refused, frontmatter between two lines that are exactly `---`, empty frontmatter `{}`, the body raw text,
// and `schemaVersion: 0.1` unquoted (a float) refused with the fix "quote it". Anchors, aliases and tags
// are refused under `strictness: 'asf'` (A0) and resolved under `'ofs'`.
import type { Document, Node } from 'yaml';
import { isMap, isPair, isScalar, isSeq, LineCounter, parseAllDocuments, visit } from 'yaml';
import { type Diagnostic, diag } from './diagnostics.js';
import type { Lookup, ReadTree, Strictness } from './read.js';

export type DocPath = readonly (string | number)[];

/** One parsed OFS resource: a YAML file's mapping, or a Markdown file's frontmatter and body. */
export interface OfsDoc {
  readonly file: string;
  readonly value: Readonly<Record<string, unknown>>;
  /** The raw Markdown body (Markdown resources only). */
  readonly body?: string;
  /** The 1-based line of the key or item at `path`, else of its nearest present ancestor. */
  locate(path: DocPath): number;
}

export interface OfsSuite {
  readonly suite: OfsDoc | null;
  readonly tasks: ReadonlyMap<string, OfsDoc>;
}

/** The parsed tree. Identity is path-derived (§2.1): the map keys are the resource names. */
export interface OfsTree {
  readonly factory: OfsDoc | null;
  readonly workers: ReadonlyMap<string, OfsDoc>;
  readonly automations: ReadonlyMap<string, OfsDoc>;
  readonly runners: ReadonlyMap<string, OfsDoc>;
  readonly webhooks: ReadonlyMap<string, OfsDoc>;
  readonly scorers: ReadonlyMap<string, OfsDoc>;
  readonly suites: ReadonlyMap<string, OfsSuite>;
  /** `workers/<n>`, `automations/<n>` and `scorers/<n>` folders, present with or without their resource file. */
  readonly resourceDirs: { readonly workers: readonly string[]; readonly automations: readonly string[] };
  /** Every file read (normalised text), for `prompt.file` and skills. */
  readonly files: ReadonlyMap<string, string>;
  readonly symlinks: ReadonlySet<string>;
  /** Reads a file outside the layout on demand (`prompt.file`), through the tree's own fs. */
  readonly lookup: (path: string) => Lookup;
}

type YamlResult = { ok: true; value: unknown; locate: (p: DocPath) => number } | { ok: false };

function lineOf(lc: LineCounter, offset: number | undefined, lineOffset: number): number {
  return lc.linePos(offset ?? 0).line + lineOffset;
}

/** Parses one YAML document; pushes O2 diagnostics. `lineOffset` shifts lines (frontmatter). */
export function parseYaml(
  file: string,
  text: string,
  strictness: Strictness,
  out: Diagnostic[],
  lineOffset = 0,
): YamlResult {
  const lc = new LineCounter();
  const docs = parseAllDocuments(text, {
    lineCounter: lc,
    version: '1.2',
    schema: 'core',
    uniqueKeys: true,
    strict: true,
    prettyErrors: false,
  });
  const before = out.length;
  if (!Array.isArray(docs) || docs.length === 0) return { ok: true, value: null, locate: () => 1 + lineOffset };
  if (docs.length > 1) {
    out.push(
      diag(
        'yaml-syntax',
        'error',
        'parse',
        file,
        lineOf(lc, (docs[1] as Document).range?.[0], lineOffset),
        `file holds ${docs.length} YAML documents; one is allowed`,
        'Keep one document.',
      ),
    );
  }
  const doc = docs[0] as Document;
  for (const err of [...doc.errors, ...doc.warnings]) {
    const line = lineOf(lc, err.pos[0], lineOffset);
    if (err.code === 'DUPLICATE_KEY') {
      out.push(diag('duplicate-key', 'error', 'parse', file, line, 'a key appears twice in one mapping', 'Keep one.'));
    } else {
      out.push(diag('yaml-syntax', 'error', 'parse', file, line, `YAML error ${err.code}`, 'Fix the YAML syntax.'));
    }
  }
  visit(doc, {
    Pair(_key, pair) {
      const k = pair.key as Node | null;
      if (isScalar(k) && typeof k.value === 'string') return;
      out.push(
        diag(
          'non-string-key',
          'error',
          'parse',
          file,
          lineOf(lc, (k as Node | null)?.range?.[0], lineOffset),
          `mapping key ${isScalar(k) ? JSON.stringify(k.value) : 'is not a scalar'} is not a string`,
          'Quote the key.',
        ),
      );
    },
    Alias(_key, node) {
      if (strictness !== 'asf') return;
      out.push(
        diag(
          'yaml-anchor-refused',
          'error',
          'parse',
          file,
          lineOf(lc, node.range?.[0], lineOffset),
          'YAML aliases are refused',
          'Write the value out.',
        ),
      );
    },
    Node(_key, node) {
      if (strictness !== 'asf') return;
      if (node.anchor) {
        out.push(
          diag(
            'yaml-anchor-refused',
            'error',
            'parse',
            file,
            lineOf(lc, node.range?.[0], lineOffset),
            'YAML anchors are refused',
            'Remove the `&` anchor.',
          ),
        );
      }
      if (node.tag) {
        out.push(
          diag(
            'yaml-tag-refused',
            'error',
            'parse',
            file,
            lineOf(lc, node.range?.[0], lineOffset),
            'explicit YAML tags are refused',
            'Remove the `!` tag.',
          ),
        );
      }
    },
  });
  const root = doc.contents as Node | null;
  if (isMap(root)) {
    const version = root.items.find((p) => isPair(p) && isScalar(p.key) && p.key.value === 'schemaVersion');
    if (version && isScalar(version.value) && typeof version.value.value === 'number') {
      out.push(
        diag(
          'unquoted-version',
          'error',
          'parse',
          file,
          lineOf(lc, (version.key as Node).range?.[0], lineOffset),
          `schemaVersion is the number ${version.value.value}, not a string`,
          'Quote it: schemaVersion: "0.1".',
          ['schemaVersion'],
        ),
      );
    }
  }
  if (out.length > before) return { ok: false };

  const value: unknown = doc.toJS();
  const locate = (path: DocPath): number => {
    let node: unknown = root;
    let line = lineOf(lc, root?.range?.[0], lineOffset);
    for (const seg of path) {
      if (isMap(node)) {
        const pair = node.items.find((p) => isPair(p) && isScalar(p.key) && p.key.value === seg);
        if (!pair) break;
        line = lineOf(lc, (pair.key as Node).range?.[0], lineOffset);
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
  return { ok: true, value, locate };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A YAML resource: one mapping. */
export function parseYamlResource(
  file: string,
  text: string,
  strictness: Strictness,
  out: Diagnostic[],
): OfsDoc | null {
  const r = parseYaml(file, text, strictness, out);
  if (!r.ok) return null;
  if (!isRecord(r.value)) {
    out.push(diag('yaml-syntax', 'error', 'parse', file, 1, 'the file must hold one YAML mapping', 'Write a mapping.'));
    return null;
  }
  return { file, value: r.value, locate: r.locate };
}

/** A Markdown resource: the first line is exactly `---`, a later line is exactly `---`; empty frontmatter is `{}`. */
export function parseMarkdownResource(
  file: string,
  text: string,
  strictness: Strictness,
  out: Diagnostic[],
): OfsDoc | null {
  const lines = text.split('\n');
  if (lines[0] !== '---') {
    out.push(
      diag(
        'bad-frontmatter',
        'error',
        'parse',
        file,
        1,
        'the first line must be exactly `---` (YAML frontmatter)',
        'Start the file with a `---` line.',
      ),
    );
    return null;
  }
  const close = lines.indexOf('---', 1);
  if (close < 0) {
    out.push(
      diag(
        'bad-frontmatter',
        'error',
        'parse',
        file,
        1,
        'the frontmatter has no closing line that is exactly `---`',
        'Close the frontmatter with a `---` line.',
      ),
    );
    return null;
  }
  const yaml = lines.slice(1, close).join('\n');
  const body = lines.slice(close + 1).join('\n');
  const r = parseYaml(file, yaml, strictness, out, 1);
  if (!r.ok) return null;
  if (r.value === null || r.value === undefined) return { file, value: {}, body, locate: () => 1 };
  if (!isRecord(r.value)) {
    out.push(
      diag('bad-frontmatter', 'error', 'parse', file, 2, 'the frontmatter must be a YAML mapping', 'Write a mapping.'),
    );
    return null;
  }
  return { file, value: r.value, body, locate: r.locate };
}

/** O2 over a read tree: classifies paths by the OFS layout and parses each resource. */
export function parseTree(read: ReadTree, strictness: Strictness): { tree: OfsTree; diagnostics: Diagnostic[] } {
  const out: Diagnostic[] = [];
  let factory: OfsDoc | null = null;
  const workers = new Map<string, OfsDoc>();
  const automations = new Map<string, OfsDoc>();
  const runners = new Map<string, OfsDoc>();
  const webhooks = new Map<string, OfsDoc>();
  const scorers = new Map<string, OfsDoc>();
  const suites = new Map<string, { suite: OfsDoc | null; tasks: Map<string, OfsDoc> }>();
  const suite = (name: string) => {
    let s = suites.get(name);
    if (!s) {
      s = { suite: null, tasks: new Map() };
      suites.set(name, s);
    }
    return s;
  };

  for (const [file, text] of read.files) {
    const p = file.split('/');
    const yamlStem = /^(.+)\.yaml$/.exec(p[p.length - 1] ?? '')?.[1];
    if (file === 'factory.yaml') {
      factory = parseYamlResource(file, text, strictness, out);
    } else if (p.length === 3 && p[0] === 'workers' && p[2] === 'worker.md') {
      const d = parseMarkdownResource(file, text, strictness, out);
      if (d) workers.set(p[1] ?? '', d);
    } else if (p.length === 3 && p[0] === 'automations' && p[2] === 'automation.md') {
      const d = parseMarkdownResource(file, text, strictness, out);
      if (d) automations.set(p[1] ?? '', d);
    } else if (p.length === 3 && p[0] === 'scorers' && p[2] === 'scorer.md') {
      const d = parseMarkdownResource(file, text, strictness, out);
      if (d) scorers.set(p[1] ?? '', d);
    } else if (p.length === 2 && p[0] === 'runners' && yamlStem) {
      const d = parseYamlResource(file, text, strictness, out);
      if (d) runners.set(yamlStem, d);
    } else if (p.length === 2 && p[0] === 'webhooks' && yamlStem) {
      const d = parseYamlResource(file, text, strictness, out);
      if (d) webhooks.set(yamlStem, d);
    } else if (p.length === 3 && p[0] === 'benchmarks' && p[2] === 'suite.yaml') {
      const d = parseYamlResource(file, text, strictness, out);
      if (d) suite(p[1] ?? '').suite = d;
    } else if (p.length === 4 && p[0] === 'benchmarks' && p[2] === 'tasks' && yamlStem) {
      const d = parseYamlResource(file, text, strictness, out);
      if (d) suite(p[1] ?? '').tasks.set(yamlStem, d);
    }
    // stages/** and skills/** (and worker skills) are raw files; anything else is outside the layout.
  }

  // A factory.yaml that was skipped (a symbolic link, or not UTF-8) counts as missing: with no root
  // manifest there is no factory to validate.
  if (!read.files.has('factory.yaml')) {
    out.push(
      diag(
        'missing-resource-file',
        'error',
        'resolve',
        'factory.yaml',
        null,
        read.symlinks.has('factory.yaml')
          ? 'factory.yaml is a symbolic link, which is not followed, so the tree has no factory.yaml'
          : 'the tree has no factory.yaml at its root',
        read.symlinks.has('factory.yaml')
          ? 'Replace the link with the file.'
          : 'Point at the folder that holds factory.yaml.',
      ),
    );
  }
  const dirsUnder = (top: string) =>
    [...read.dirs]
      .filter((d) => d.startsWith(`${top}/`) && d.split('/').length === 2)
      .map((d) => d.slice(top.length + 1));
  return {
    tree: {
      factory,
      workers,
      automations,
      runners,
      webhooks,
      scorers,
      suites,
      resourceDirs: { workers: dirsUnder('workers'), automations: dirsUnder('automations') },
      files: read.files,
      symlinks: read.symlinks,
      lookup: read.lookup,
    },
    diagnostics: out,
  };
}
