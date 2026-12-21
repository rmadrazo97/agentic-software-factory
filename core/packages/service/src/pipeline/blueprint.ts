// The pipeline read's blueprint parse: any blueprint a factory could define, read defensively. Nothing
// here throws on a parseable file: a missing or wrong-typed field takes its empty value (a stage's
// `displayName` its id, `description` '', `to` and `gates` []), and a value past the action's caps is
// cut so the answer always validates. `null` only for text that is not YAML (or uses anchors, aliases
// or explicit tags, which a blueprint never needs), or no blueprint mapping at the path. Pure: text in,
// data out; the caller masks what it returns.
//
// `lines` is a stage's 1-based line range in the text, from the YAML parser's own source ranges. It is
// given only when it cannot be wrong: every key on the path to the stages occurs once, the stage's key
// occurs once and is the first token on its first line, and no other stage shares a line with it (a
// one-line flow mapping of several stages gets null).
import {
  PIPELINE_LIMITS,
  type PipelineEdge,
  type PipelineGate,
  type PipelineStage,
  type PipelineWorker,
} from '@asf/api';
import { isMap, isScalar, LineCounter, parseDocument, visit, type YAMLMap, type Node as YamlNode } from 'yaml';

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `s` within `max` UTF-16 units (what the schema counts), never splitting a surrogate pair. */
export function cut(s: string, max: number = PIPELINE_LIMITS.text): string {
  if (s.length <= max) return s;
  const end = /[\uD800-\uDBFF]/.test(s[max - 1] ?? '') ? max - 1 : max;
  return s.slice(0, end);
}

/** The schema's longest name. */
export const NAME_MAX = 200;

const str = (v: unknown): string | null =>
  typeof v === 'string' ? cut(v) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;

/** A name the action's schema takes (1 to 200 characters; a number is its text), or null. */
const name = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;
  return s !== null && s.length >= 1 && s.length <= NAME_MAX ? s : null;
};

export interface ParsedBlueprint {
  worker: string;
  start: string;
  /** In file order, at most `PIPELINE_LIMITS.stages`; `lines` in the text's own numbering. */
  stages: PipelineStage[];
  /** More stages than the cap were given; the rest are left out. */
  stagesTruncated: boolean;
  /** Every worker named (the root's first, then the stages', in order), once each. */
  workerIds: string[];
  /**
   * The blueprint's own line range in the text: the whole text at the root, else from the line of
   * its key (`blueprint:`) to the end of its value. Null when it cannot be placed truly (a key on the
   * path given twice, a key that is not first on its line, or anything but a comment after the value
   * on its last line).
   */
  block: [number, number] | null;
}

/** An edge list: a name is one edge with no condition; a list keeps its entries that name a stage. */
export function edgesOf(to: unknown): PipelineEdge[] {
  if (name(to) !== null) return [{ stage: name(to) as string, when: null }];
  if (!Array.isArray(to)) {
    if (isRecord(to) && name(to.stage) !== null) return edgesOf([to]);
    return [];
  }
  const out: PipelineEdge[] = [];
  for (const e of to) {
    if (name(e) !== null) out.push({ stage: name(e) as string, when: null });
    else if (isRecord(e) && name(e.stage) !== null) out.push({ stage: name(e.stage) as string, when: str(e.when) });
    if (out.length >= PIPELINE_LIMITS.edges) break;
  }
  return out;
}

function gatesOf(gates: unknown): PipelineGate[] {
  const out: PipelineGate[] = [];
  const push = (id: unknown, g: unknown) => {
    const n = name(id);
    if (n === null || out.length >= PIPELINE_LIMITS.gates) return;
    const r = isRecord(g) ? g : {};
    out.push({ id: n, when: str(r.when) ?? '', prompt: str(r.prompt) ?? '', outputs: str(r.outputs) });
  };
  if (isRecord(gates)) for (const [id, g] of Object.entries(gates)) push(id, g);
  else if (Array.isArray(gates)) for (const g of gates) if (isRecord(g)) push(g.id ?? g.name, g);
  return out;
}

/** One stage, normalised (`lines` null; the caller places it). */
export function stageOf(id: string, v: unknown): PipelineStage {
  const s = isRecord(v) ? v : {};
  const xasf = isRecord(s['x-asf']) ? s['x-asf'] : {};
  const prompt = isRecord(s.prompt) ? str(s.prompt.file) : typeof s.prompt === 'string' ? str(s.prompt) : null;
  const compose = Array.isArray(xasf.compose)
    ? xasf.compose.flatMap((c) => (str(c) === null ? [] : [str(c) as string])).slice(0, PIPELINE_LIMITS.compose)
    : [];
  return {
    id,
    displayName: str(s.displayName) ?? id,
    description: str(s.description) ?? '',
    worker: str(s.worker) ?? '',
    prompt,
    compose,
    gates: gatesOf(s.gates),
    to: edgesOf(s.to),
    lines: null,
  };
}

const keyText = (k: unknown): string | null =>
  isScalar(k) && (typeof k.value === 'string' || typeof k.value === 'number') ? String(k.value) : null;

/** Each key's count in a map. */
function keyCounts(m: YAMLMap): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of m.items) {
    const k = keyText(p.key);
    if (k !== null) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** The pair at `path` (mapping keys), and whether every key on the way occurs once. */
function pairAt(root: unknown, path: readonly string[]): { key: YamlNode | null; value: unknown; unique: boolean } {
  let n: unknown = root;
  let key: YamlNode | null = null;
  let unique = true;
  for (const k of path) {
    if (!isMap(n)) return { key: null, value: null, unique: false };
    if ((keyCounts(n).get(k) ?? 0) !== 1) unique = false;
    const pair = n.items.find((p) => keyText(p.key) === k);
    if (!pair) return { key: null, value: null, unique: false };
    key = pair.key as YamlNode;
    n = pair.value;
  }
  return { key, value: n, unique };
}

const lineOf = (lc: LineCounter, offset: number) => lc.linePos(offset).line;

/** Whether `id` is the first token of `line` (plain, quoted, or a number's text). */
function keyFirst(line: string, id: string): boolean {
  const lead = line.trimStart();
  return [`${id}:`, `${id} :`, `"${id}"`, `'${id}'`].some((p) => lead.startsWith(p));
}

/** Each stage key's line range, by the rules above; a stage it cannot place truly is left out. */
function stageLines(stagesNode: unknown, lc: LineCounter, lines: readonly string[]): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (!isMap(stagesNode)) return out;
  const counts = keyCounts(stagesNode);
  const spans: { id: string; from: number; to: number }[] = [];
  for (const pair of stagesNode.items) {
    const id = keyText(pair.key);
    if (id === null) continue;
    const key = pair.key as YamlNode;
    const value = pair.value as YamlNode | null;
    const start = key.range?.[0];
    const end = (value?.range ?? key.range)?.[1];
    if (start === undefined || end === undefined) continue;
    // The value's end is exclusive: the line of its last character.
    spans.push({ id, from: lineOf(lc, start), to: lineOf(lc, Math.max(start, end - 1)) });
    if (spans.length > PIPELINE_LIMITS.stages) break;
  }
  // Overlap with a neighbour, in line order (spans come in source order, so already sorted by `from`).
  const overlaps = new Set<number>();
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1];
    const b = spans[i];
    if (a && b && b.from <= a.to) {
      overlaps.add(i - 1);
      overlaps.add(i);
    }
  }
  spans.forEach((s, i) => {
    if (overlaps.has(i) || counts.get(s.id) !== 1 || s.to < s.from) return;
    if (keyFirst(lines[s.from - 1] ?? '', s.id)) out.set(s.id, [s.from, s.to]);
  });
  return out;
}

/**
 * The stage ids in file order. JS puts integer-like keys first (`b, 2, a, 1` reads `1, 2, b, a`), so the
 * order comes from the YAML map's own items when the path to it is unique (else the map found may not
 * be the one `toJS` kept: today's order). Any id the walk does not yield (a key that is not a scalar of
 * text, a number or a boolean) follows, so no stage is lost.
 */
function stageOrder(values: Rec, stagesNode: unknown): string[] {
  const out: string[] = [];
  if (isMap(stagesNode))
    for (const pair of stagesNode.items) {
      const k = pair.key;
      const id = isScalar(k) && ['string', 'number', 'boolean'].includes(typeof k.value) ? String(k.value) : null;
      if (id !== null && Object.hasOwn(values, id)) out.push(id);
    }
  const walked = new Set(out);
  for (const id of Object.keys(values)) if (!walked.has(id)) out.push(id);
  return out;
}

/**
 * Whether nothing but blanks or a comment follows a value ending at `end` on its last line. A block
 * value's end is past its newline; a flow value's is not, and in a flow root a sibling key
 * (`blueprint: {…}, secrets: {…}`) can share that line, which a block of whole lines would serve.
 */
function aloneToLineEnd(text: string, end: number): boolean {
  if (end <= 0 || text[end - 1] === '\n') return true;
  const nl = text.indexOf('\n', end);
  const rest = text.slice(end, nl < 0 ? text.length : nl).trim();
  return rest === '' || rest.startsWith('#');
}

/** Whether only blanks precede `start` on its line, so no sibling key (`a:x: 1, blueprint: {…}`) comes first. */
function aloneFromLineStart(text: string, start: number): boolean {
  return text.slice(text.lastIndexOf('\n', start - 1) + 1, start).trim() === '';
}

/** True when the document uses an anchor, an alias or an explicit tag. */
function usesRefsOrTags(doc: ReturnType<typeof parseDocument>): boolean {
  let found = false;
  visit(doc, {
    Alias() {
      found = true;
      return visit.BREAK;
    },
    Node(_, n) {
      if ((n as { anchor?: string }).anchor || (n as { tag?: string }).tag) {
        found = true;
        return visit.BREAK;
      }
      return undefined;
    },
  });
  return found;
}

/**
 * The blueprint at `path` in `text` (`['blueprint']` in `factory.yaml`, `[]` in a pack's fragment).
 * Null only when the text is not YAML (as above) or there is no mapping at `path`.
 */
export function parseBlueprint(text: string, path: readonly string[]): ParsedBlueprint | null {
  const lc = new LineCounter();
  let doc: ReturnType<typeof parseDocument>;
  let value: unknown;
  try {
    doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false, schema: 'core' });
    if (doc.errors.length > 0 || usesRefsOrTags(doc)) return null;
    value = doc.toJS({ maxAliasCount: 0 });
  } catch {
    return null;
  }
  let bp: unknown = value;
  for (const k of path) bp = isRecord(bp) && Object.hasOwn(bp, k) ? bp[k] : undefined;
  if (!isRecord(bp)) return null;

  const lines = text.split('\n');
  const at = pairAt(doc.contents, path);
  const stagesAt = pairAt(doc.contents, [...path, 'stages']);
  const placed = at.unique && stagesAt.unique ? stageLines(stagesAt.value, lc, lines) : new Map();

  const stages: PipelineStage[] = [];
  const seen = new Set<string>();
  let stagesTruncated = false;
  if (isRecord(bp.stages)) {
    const values = bp.stages;
    for (const id of stageOrder(values, at.unique && stagesAt.unique ? stagesAt.value : null)) {
      if (name(id) === null || seen.has(id)) continue;
      if (stages.length >= PIPELINE_LIMITS.stages) {
        stagesTruncated = true;
        break;
      }
      seen.add(id);
      stages.push({ ...stageOf(id, values[id]), lines: placed.get(id) ?? null });
    }
  }
  const start = edgesOf(isRecord(bp.start) ? bp.start.to : bp.start)[0]?.stage ?? '';
  const worker = str(bp.worker) ?? '';
  const workerIds: string[] = [];
  for (const w of [worker, ...stages.map((s) => s.worker)]) {
    if (name(w) !== null && !workerIds.includes(w) && workerIds.length < PIPELINE_LIMITS.workers) workerIds.push(w);
  }

  let block: [number, number] | null = null;
  const total = text.endsWith('\n') ? lines.length - 1 : lines.length;
  if (path.length === 0) block = [1, Math.max(1, total)];
  else if (at.unique && at.key?.range) {
    const from = lineOf(lc, at.key.range[0]);
    const v = at.value as YamlNode | null;
    const end = v?.range?.[1];
    const last = path[path.length - 1] as string;
    if (
      end !== undefined &&
      aloneFromLineStart(text, at.key.range[0]) &&
      keyFirst(lines[from - 1] ?? '', last) &&
      aloneToLineEnd(text, end)
    )
      block = [from, lineOf(lc, Math.max(0, end - 1))];
  }
  return { worker, start, stages, stagesTruncated, workerIds, block };
}

/**
 * A `worker.md`'s front matter as the screen shows it (`description`, `workerRole`,
 * `x-asf.agentRef`); nulls when the file is absent, has no front matter or it does not parse.
 */
export function workerOf(text: string | null): PipelineWorker {
  const none: PipelineWorker = { description: null, role: null, agentRef: null };
  if (text === null) return none;
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return none;
  const close = lines.indexOf('---', 1);
  if (close < 0) return none;
  let fm: unknown;
  try {
    const d = parseDocument(lines.slice(1, close).join('\n'), { schema: 'core', uniqueKeys: false });
    if (d.errors.length > 0 || usesRefsOrTags(d)) return none;
    fm = d.toJS({ maxAliasCount: 0 });
  } catch {
    return none;
  }
  if (!isRecord(fm)) return none;
  const x = isRecord(fm['x-asf']) ? fm['x-asf'] : {};
  return {
    description: typeof fm.description === 'string' ? cut(fm.description) : null,
    role: typeof fm.workerRole === 'string' ? cut(fm.workerRole) : null,
    agentRef: typeof x.agentRef === 'string' ? cut(x.agentRef) : null,
  };
}

/**
 * `text` within `max` UTF-8 bytes, cut at the end of a line (a line longer than the cap is cut
 * within it, at a code point). `truncated`: something was left out. `complete`: how many of the
 * returned lines are whole.
 */
export function capText(
  text: string,
  max: number = PIPELINE_LIMITS.yamlBytes,
): { text: string; truncated: boolean; complete: number } {
  const enc = new TextEncoder();
  const whole = (t: string) => (t.endsWith('\n') ? t.split('\n').length - 1 : t.split('\n').length);
  if (enc.encode(text).length <= max) return { text, truncated: false, complete: whole(text) };
  let out = '';
  let bytes = 0;
  for (const line of text.split(/(?<=\n)/)) {
    const n = enc.encode(line).length;
    if (bytes + n > max) {
      if (out === '') {
        for (const ch of line) {
          const c = enc.encode(ch).length;
          if (bytes + c > max) break;
          out += ch;
          bytes += c;
        }
        return { text: out, truncated: true, complete: 0 };
      }
      break;
    }
    out += line;
    bytes += n;
  }
  return { text: out, truncated: true, complete: whole(out) };
}
