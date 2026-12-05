// AU-20 (plan-autonomy §3, "Interactive feature explainer"): the `visual:explain` skill's data.
// The agent returns `explain.json` only: nested blocks, flow arrows among siblings, a plain-words
// explanation per block, details for engineers and, after the build, refs to line ranges of the
// pull request's files. It is model-written, so it is untrusted data: this module checks its shape
// (strict, capped) and its text (no HTML, Markdown link, URL, mention, control or hidden
// character). The code a reader sees beside a block is never agent text: the service reads the
// referenced ranges from the forge at the pull request's head, masks them and stores them as
// `ExplainCode` (`service/src/visuals/explain.ts`). One trusted viewer renders it (`explain.html`,
// served with a hash-pinned CSP); every string reaches the page through `textContent` only.
//
// Nothing here changes a default install: the step schemas are unchanged unless an app lists
// `visual:explain` in `apps.<app>.skills` while the `visual` pack is pinned.
import { z } from 'zod';
import { ShaSchema } from './ids.js';
import { type StepKind, stepOutputJsonSchema } from './steps.js';
import { isUnsafeForTerminal } from './terminal-text.js';

export const EXPLAIN_VERSION = 1 as const;

/** What a box is: a block of parts, one step, a join (⊕), input or output, a store, an outside system. */
export const EXPLAIN_NODE_KINDS = ['block', 'step', 'join', 'io', 'store', 'external'] as const;
export type ExplainNodeKind = (typeof EXPLAIN_NODE_KINDS)[number];

/** Fixed caps *(ours, AU-20)*. Lengths are characters; bytes are UTF-8 bytes. */
export const EXPLAIN_LIMITS = {
  title: 80,
  summary: 300,
  label: 40,
  explain: 600,
  detail: 1200,
  flowLabel: 40,
  /** Nodes in the whole tree, the root included. */
  nodes: 80,
  /** Levels, the root being level 1. */
  depth: 5,
  /** Flow edges of one node (among its direct children). */
  flowPerNode: 60,
  refsPerNode: 6,
  refs: 60,
  /** Lines one ref may span. */
  refLines: 200,
  /** A ref's file path. */
  path: 200,
  /** The agent's `explain.json`, as JSON. */
  docBytes: 64 * 1024,
  /** All code excerpts of one explainer, after masking (later refs go without code). */
  codeBytes: 64 * 1024,
  /** The stored record (doc, code and facts) in `item_visuals` / `run_text`. */
  storedBytes: 160 * 1024,
} as const;

/** A node id: a lower-case slug, unique in the tree. */
export const EXPLAIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The output field that carries the explainer (beside `visuals`). */
export const EXPLAIN_FIELD = 'explain';
/** The name it is stored under in the item's visuals (a later step replaces it). */
export const EXPLAIN_VISUAL_NAME = 'explain';

/** The step kinds that may return an explainer: the planned design, then the built one. */
export const EXPLAIN_STEP_KINDS = ['triage', 'spec', 'verify'] as const satisfies readonly StepKind[];
export type ExplainStepKind = (typeof EXPLAIN_STEP_KINDS)[number];
export function isExplainStepKind(k: string): k is ExplainStepKind {
  return (EXPLAIN_STEP_KINDS as readonly string[]).includes(k);
}

export interface ExplainRef {
  file: string;
  start: number;
  end: number;
}
export interface ExplainFlow {
  from: string;
  to: string;
  label?: string;
}
export interface ExplainNode {
  id: string;
  label: string;
  kind: ExplainNodeKind;
  explain: string;
  detail?: string;
  refs?: ExplainRef[];
  children?: ExplainNode[];
  flow?: ExplainFlow[];
}
export interface ExplainDoc {
  version: 1;
  title: string;
  summary: string;
  root: ExplainNode;
}

const str = (max: number) => z.string().min(1).max(max);
export const ExplainRefSchema = z
  .object({
    file: str(EXPLAIN_LIMITS.path),
    start: z.number().int().min(1),
    end: z.number().int().min(1),
  })
  .strict();
export const ExplainFlowSchema = z
  .object({
    from: z.string().regex(EXPLAIN_ID_RE),
    to: z.string().regex(EXPLAIN_ID_RE),
    label: str(EXPLAIN_LIMITS.flowLabel).optional(),
  })
  .strict();

/**
 * The node at `level` (1 is the root). Built level by level, so the depth cap is part of the shape
 * and the JSON Schema the harness gets has no recursive reference: a node at the last level has
 * no `children` field at all.
 */
function nodeAt(level: number): z.ZodType<ExplainNode> {
  const fields = {
    id: z.string().regex(EXPLAIN_ID_RE),
    label: str(EXPLAIN_LIMITS.label),
    kind: z.enum(EXPLAIN_NODE_KINDS),
    explain: str(EXPLAIN_LIMITS.explain),
    detail: str(EXPLAIN_LIMITS.detail).optional(),
    refs: z.array(ExplainRefSchema).min(1).max(EXPLAIN_LIMITS.refsPerNode).optional(),
  };
  if (level >= EXPLAIN_LIMITS.depth) return z.object(fields).strict() as z.ZodType<ExplainNode>;
  return z
    .object({
      ...fields,
      children: z
        .array(nodeAt(level + 1))
        .min(1)
        .max(EXPLAIN_LIMITS.nodes - 1)
        .optional(),
      flow: z.array(ExplainFlowSchema).min(1).max(EXPLAIN_LIMITS.flowPerNode).optional(),
    })
    .strict() as z.ZodType<ExplainNode>;
}

export const ExplainNodeSchema = nodeAt(1);
export const ExplainDocSchema = z
  .object({
    version: z.literal(EXPLAIN_VERSION),
    title: str(EXPLAIN_LIMITS.title),
    summary: str(EXPLAIN_LIMITS.summary),
    root: ExplainNodeSchema,
  })
  .strict() as z.ZodType<ExplainDoc>;

/** Why an explainer was refused: a code, never text. */
export const EXPLAIN_RULES = [
  'not-an-object',
  'too-large',
  'too-deep',
  'too-many-nodes',
  'unknown-field',
  'too-long',
  'shape',
  'unsafe-char',
  'line-break',
  'html',
  'markdown-link',
  'url',
  'mention',
  'duplicate-id',
  'flow-endpoint',
  'flow-self',
  'flow-duplicate',
  'too-many-refs',
  'ref-path',
  'ref-range',
  'ref-without-pr',
  'ref-not-in-pr',
] as const;
export type ExplainRule = (typeof EXPLAIN_RULES)[number];
export interface ExplainProblem {
  rule: ExplainRule;
  /** Where: a JSON path such as `root.children.1.label`. Fixed text built from keys and indexes. */
  at: string;
}

const HTML_RE = /<\s*[A-Za-z/!?]|&#|&[a-z][a-z0-9]*;/i;
/** Inline `[text](…)`, reference `[text][ref]` or `[ref]: …` definitions, and `<scheme:…>` autolinks. */
const MD_LINK_RE = /\[[^\]\n]*\]\s*[([]|^\s*\[[^\]\n]+\]:\s|<[a-z][a-z0-9+.-]*:/im;
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:javascript|vbscript)\s*:/i;
/** `@name` (a person or `@org/team` on a forge). An email address (`a@b.c`) is not one. */
const MENTION_RE = /(^|[^A-Za-z0-9_.+-])@[A-Za-z0-9_]/;

/** The first text rule `s` breaks, or null. `multiline`: newlines (and tabs) are allowed. */
export function explainTextProblem(s: string, multiline: boolean): ExplainRule | null {
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x2028 || cp === 0x2029 || isUnsafeForTerminal(cp)) return 'unsafe-char';
    if (!multiline && (cp === 0x0a || cp === 0x09)) return 'line-break';
  }
  if (HTML_RE.test(s)) return 'html';
  if (MD_LINK_RE.test(s)) return 'markdown-link';
  if (URL_RE.test(s)) return 'url';
  if (MENTION_RE.test(s)) return 'mention';
  return null;
}

/** A repo-relative path: `/`-separated plain segments, no `.` or `..`, no leading `/`. */
export function explainPathOk(p: string): boolean {
  if (p.length === 0 || p.length > EXPLAIN_LIMITS.path) return false;
  return p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..' && /^[A-Za-z0-9._@+-]+$/.test(seg));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Depth and node count on the raw value, before the shape (so each has its own rule). */
function walkRaw(node: unknown, level: number, at: string, acc: { n: number }): ExplainProblem | null {
  acc.n++;
  if (acc.n > EXPLAIN_LIMITS.nodes) return { rule: 'too-many-nodes', at };
  if (!isRecord(node) || !Array.isArray(node.children)) return null;
  if (level >= EXPLAIN_LIMITS.depth) return { rule: 'too-deep', at: `${at}.children` };
  for (const [i, c] of node.children.entries()) {
    const p = walkRaw(c, level + 1, `${at}.children.${i}`, acc);
    if (p) return p;
  }
  return null;
}

function zodProblem(e: z.ZodError): ExplainProblem {
  const issue = e.issues[0];
  const at = (issue?.path ?? []).map(String).join('.') || '(root)';
  if (issue?.code === 'unrecognized_keys') return { rule: 'unknown-field', at };
  if (issue?.code === 'too_big' && issue.origin === 'string') return { rule: 'too-long', at };
  return { rule: 'shape', at };
}

export interface ExplainCheckOptions {
  /**
   * The pull request's changed files, when a pull request exists (after the build). Null before
   * one exists (triage, spec): a ref is then refused, since there is nothing to show it from.
   */
  prFiles: readonly string[] | null;
}

/**
 * The first rule a raw `explain` value breaks, or null when it may be kept. Pure. Shape: strict
 * (an unknown field is refused), capped lengths, at most `EXPLAIN_LIMITS.nodes` nodes and
 * `depth` levels. Text: no control, bidi, invisible or line-separator character, no line break in
 * a one-line field, no HTML or entity, Markdown link, URL or `@mention`. Tree: ids unique, flow
 * edges between two different direct children of the node that holds them, no edge twice. Refs:
 * only with a pull request, each to one of its changed files, `start ≤ end`, at most
 * `refLines` lines, at most `refsPerNode` per node and `refs` in all.
 */
export function explainProblem(raw: unknown, opts: ExplainCheckOptions): ExplainProblem | null {
  if (!isRecord(raw)) return { rule: 'not-an-object', at: '(root)' };
  let json: string;
  try {
    json = JSON.stringify(raw);
  } catch {
    return { rule: 'shape', at: '(root)' };
  }
  if (Buffer.byteLength(json, 'utf8') > EXPLAIN_LIMITS.docBytes) return { rule: 'too-large', at: '(root)' };
  const counted = walkRaw(raw.root, 1, 'root', { n: 0 });
  if (counted) return counted;
  const parsed = ExplainDocSchema.safeParse(raw);
  if (!parsed.success) return zodProblem(parsed.error);
  return explainDocProblem(parsed.data, opts);
}

/** The semantic rules over a doc that has the shape (see `explainProblem`). */
export function explainDocProblem(doc: ExplainDoc, opts: ExplainCheckOptions): ExplainProblem | null {
  const one = (s: string, at: string, multiline: boolean): ExplainProblem | null => {
    const r = explainTextProblem(s, multiline);
    return r ? { rule: r, at } : null;
  };
  const top = one(doc.title, 'title', false) ?? one(doc.summary, 'summary', true);
  if (top) return top;
  const ids = new Set<string>();
  const prFiles = opts.prFiles === null ? null : new Set(opts.prFiles);
  let refs = 0;
  const visit = (n: ExplainNode, at: string): ExplainProblem | null => {
    if (ids.has(n.id)) return { rule: 'duplicate-id', at: `${at}.id` };
    ids.add(n.id);
    const text =
      one(n.label, `${at}.label`, false) ??
      one(n.explain, `${at}.explain`, true) ??
      (n.detail !== undefined ? one(n.detail, `${at}.detail`, true) : null);
    if (text) return text;
    for (const [i, r] of (n.refs ?? []).entries()) {
      const rat = `${at}.refs.${i}`;
      if (prFiles === null) return { rule: 'ref-without-pr', at: rat };
      if (++refs > EXPLAIN_LIMITS.refs) return { rule: 'too-many-refs', at: rat };
      if (!explainPathOk(r.file)) return { rule: 'ref-path', at: `${rat}.file` };
      if (r.end < r.start || r.end - r.start + 1 > EXPLAIN_LIMITS.refLines) return { rule: 'ref-range', at: rat };
      if (!prFiles.has(r.file)) return { rule: 'ref-not-in-pr', at: `${rat}.file` };
    }
    const kids = new Set((n.children ?? []).map((c) => c.id));
    const edges = new Set<string>();
    for (const [i, f] of (n.flow ?? []).entries()) {
      const fat = `${at}.flow.${i}`;
      if (!kids.has(f.from) || !kids.has(f.to)) return { rule: 'flow-endpoint', at: fat };
      if (f.from === f.to) return { rule: 'flow-self', at: fat };
      const key = `${f.from}>${f.to}`;
      if (edges.has(key)) return { rule: 'flow-duplicate', at: fat };
      edges.add(key);
      if (f.label !== undefined) {
        const t = one(f.label, `${fat}.label`, false);
        if (t) return t;
      }
    }
    for (const [i, c] of (n.children ?? []).entries()) {
      const p = visit(c, `${at}.children.${i}`);
      if (p) return p;
    }
    return null;
  };
  return visit(doc.root, 'root');
}

/** Every ref of the doc, in tree order (pre-order), with duplicates removed. */
export function explainRefs(doc: ExplainDoc): ExplainRef[] {
  const out: ExplainRef[] = [];
  const seen = new Set<string>();
  const visit = (n: ExplainNode) => {
    for (const r of n.refs ?? []) {
      const k = explainRefKey(r);
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ file: r.file, start: r.start, end: r.end });
      }
    }
    for (const c of n.children ?? []) visit(c);
  };
  visit(doc.root);
  return out;
}

export function explainRefKey(r: ExplainRef): string {
  return `${r.file}#${r.start}-${r.end}`;
}

// ---- what the service stores and serves ----

/**
 * One referenced range as the service read it from the forge at the head, masked, with unsafe
 * characters made visible, plus a few lines of context. `start`/`end` are the ref's (the viewer
 * highlights them); `text` stops at the file's last line. `text` null: not included (the file or
 * range is gone at the head, or the excerpts' byte cap was reached).
 */
export const ExplainCodeSchema = z
  .object({
    file: str(EXPLAIN_LIMITS.path),
    start: z.number().int().min(1),
    end: z.number().int().min(1),
    /** The line number of `text`'s first line (context lines come before `start`). */
    firstLine: z.number().int().min(1),
    text: z.string().max(EXPLAIN_LIMITS.codeBytes).nullable(),
  })
  .strict();
export type ExplainCode = z.infer<typeof ExplainCodeSchema>;

/** The stored record (the `explain` visual's body, JSON): the agent's doc plus the service's facts. */
export const StoredExplainSchema = z
  .object({
    version: z.literal(EXPLAIN_VERSION),
    stepKind: z.enum(EXPLAIN_STEP_KINDS),
    /** The pull request head the code was read at; null before a pull request exists. */
    head: ShaSchema.nullable(),
    doc: ExplainDocSchema,
    code: z.array(ExplainCodeSchema).max(EXPLAIN_LIMITS.refs),
  })
  .strict();
export type StoredExplain = z.infer<typeof StoredExplainSchema>;

/** `GET /v1/items/<key>/explain.json`, and the data the viewer page embeds. */
export const ExplainViewSchema = z
  .object({
    key: z.string(),
    stepKind: z.enum(EXPLAIN_STEP_KINDS),
    head: ShaSchema.nullable(),
    createdAt: z.string(),
    doc: ExplainDocSchema,
    code: z.array(ExplainCodeSchema).max(EXPLAIN_LIMITS.refs),
  })
  .strict();
export type ExplainView = z.infer<typeof ExplainViewSchema>;

// ---- the output schema while offered ----

/** The JSON Schema of `explain.json` (no recursive reference: the depth is unrolled). */
export function explainJsonSchema(): Record<string, unknown> {
  const s = z.toJSONSchema(ExplainDocSchema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

/**
 * The standalone schema file the pack ships (`packs/visual/viewer/explain.schema.json`), so a
 * reviewer outside a service can check a document too. A test keeps the file equal to this.
 */
export function explainSchemaDocument(): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'explain.json (visual:explain, version 1)',
    description:
      'The explain skill output. The service also refuses HTML, Markdown links, URLs, mentions, control and hidden characters, duplicate ids, arrows between non-siblings, and refs outside the change.',
    ...explainJsonSchema(),
  };
}

/**
 * AU-20 review L4: the `explain` property as the harness gets it, any value with a description. A
 * harness may enforce its `--json-schema` (Claude Code asks again, then ends the step
 * `error_max_structured_output_retries`, a failed step), so the optional extra must never be what
 * fails a step: its shape and caps are checked strictly by the service afterwards (`splitExplain`,
 * then `explainProblem`), and a bad one is dropped. The skill text and `explain.schema.json` give the
 * agent the shape.
 */
export const EXPLAIN_OUTPUT_PROPERTY: Readonly<Record<string, unknown>> = Object.freeze({
  description:
    'Optional. The explainer: one explain.json object (version 1) exactly as the explain skill says. Checked after the step; one that breaks its rules is dropped.',
});

/**
 * A step's `--json-schema` with one more optional property, `explain` (loosely typed, review L4):
 * `base` is the step's schema as it would be launched (its usual one, or AU-19's with `visuals`).
 */
export function withExplainOutput(base: Record<string, unknown>): Record<string, unknown> {
  const properties = {
    ...((base.properties as Record<string, unknown> | undefined) ?? {}),
    [EXPLAIN_FIELD]: { ...EXPLAIN_OUTPUT_PROPERTY },
  };
  return { ...base, properties };
}

/** `stepOutputJsonSchema(kind)` plus `explain` (a convenience for tests and the verify step). */
export function explainOutputJsonSchema(kind: ExplainStepKind): Record<string, unknown> {
  return withExplainOutput(stepOutputJsonSchema(kind));
}

/**
 * Splits `explain` off a step's structured output. Not offered: the output is returned untouched
 * (so an `explain` field fails the usual strict validation, as today). Offered: `rest` is the
 * output without it and `explain` its raw value (null when absent), still unchecked.
 */
export function splitExplain(structured: unknown, offered: boolean): { rest: unknown; explain: unknown } {
  if (!offered || !isRecord(structured) || !Object.hasOwn(structured, EXPLAIN_FIELD)) {
    return { rest: structured, explain: null };
  }
  const { [EXPLAIN_FIELD]: explain, ...rest } = structured;
  return { rest, explain: explain ?? null };
}

// ---- the viewer page's data block ----

/**
 * JSON for a `<script type="application/json">` block: `<`, `>`, `&`, U+2028 and U+2029 escaped,
 * so no string in it can end the block, open a comment or break a line in a script parser.
 * `JSON.parse` of the block's `textContent` gives the value back unchanged.
 */
export function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
