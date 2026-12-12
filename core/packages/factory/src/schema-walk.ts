// The schema walk (plan-ofs §6.2, P3): lists every leaf path of a JSON Schema document, so the
// profile table can be proved complete. It ports the idea of `S/subset-table.test.ts` to the OFS and
// x-asf schemas.
//
// A path is a list of segments: a property name, `*` (a value of a map: `additionalProperties` or a
// non-`x-` pattern property) or `[]` (an array item). It prints as `repositories[].owner`,
// `apps.*.path`. A *leaf* is a place where a value that is not walked further can sit: a scalar, an
// opaque object (`{type: object}` with no properties) or an any-schema (`{}`). A node that is both an
// object and a scalar (`networkPolicy`: object or null) is a leaf *and* has children.
//
// `$ref`s resolve within a file (`#/$defs/x`) and across files (`common.schema.json#/$defs/x`,
// `operations.schema.json`), by the file names the schemas are registered under. `allOf`, `anyOf`,
// `oneOf`, `then` and `else` branches are merged; `if` and `not` are conditions, never shapes.
// Recursion (a nested blueprint scope's `stages`) stops where a `$ref` re-enters itself; the walk
// reports it as an alias from the inner path to the outer one, which the profile table repeats.
// Objects whose `patternProperties` hold `^x-` are extension slots, reported apart from the leaves.

export type Segment = string;
export type SchemaPath = readonly Segment[];

/** `['repositories', '[]', 'owner']` → `repositories[].owner`. The root is ''. */
export function formatPath(path: SchemaPath): string {
  let out = '';
  for (const s of path) {
    if (s === '[]') out += '[]';
    else out += out === '' ? s : `.${s}`;
  }
  return out;
}

/** The inverse of `formatPath`. */
export function parsePath(text: string): Segment[] {
  if (text === '') return [];
  const out: Segment[] = [];
  for (const part of text.split('.')) {
    const m = /^(.*?)((?:\[\])*)$/.exec(part);
    const name = m?.[1] ?? part;
    if (name !== '') out.push(name);
    for (let i = 0; i < (m?.[2]?.length ?? 0) / 2; i++) out.push('[]');
  }
  return out;
}

/** Resolves a schema file by the name it is registered under. */
export type SchemaSource = (file: string) => unknown;

export interface WalkResult {
  /** Every leaf path, formatted, sorted, unique. */
  readonly leaves: readonly string[];
  /** Every inner (non-leaf or mixed) path that has children, formatted. */
  readonly inner: readonly string[];
  /** Objects that allow `^x-` keys: the extension slots, formatted. */
  readonly extensionSlots: readonly string[];
  /** Recursion: the inner path where a `$ref` re-enters itself → the outer path it first entered at. */
  readonly aliases: Readonly<Record<string, string>>;
}

interface Ctx {
  readonly node: unknown;
  readonly file: string;
}

interface View {
  readonly props: Map<string, Ctx[]>;
  /** `additionalProperties` schemas and non-`x-` pattern properties: map values. */
  readonly map: Ctx[];
  readonly items: Ctx[];
  scalar: boolean;
  extension: boolean;
  /** `$ref` keys entered while gathering this node (for the recursion stack). */
  readonly entered: string[];
  /** Set when a `$ref` re-entered one on the stack: the outer path. */
  recursion: SchemaPath | null;
}

const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null']);
const STRUCTURE_KEYS = [
  'properties',
  'patternProperties',
  'additionalProperties',
  'items',
  'allOf',
  'anyOf',
  'oneOf',
  'then',
  'else',
  '$ref',
];

const ANNOTATIONS = new Set(['description', 'title', 'default', 'examples', '$comment', 'deprecated', '$schema']);
const SCALAR_CONSTRAINTS = [
  'pattern',
  'minLength',
  'maxLength',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
];

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function pointerGet(root: unknown, pointer: string): unknown {
  if (pointer === '' || pointer === '/') return root;
  let cur: unknown = root;
  for (const raw of pointer.replace(/^\//, '').split('/')) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isObj(cur) || !Object.hasOwn(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function resolveRef(ref: string, file: string, source: SchemaSource): { key: string; ctx: Ctx } {
  const hash = ref.indexOf('#');
  const target = hash === -1 ? ref : ref.slice(0, hash);
  const pointer = hash === -1 ? '' : ref.slice(hash + 1);
  const targetFile = target === '' ? file : target;
  const root = source(targetFile);
  if (root === undefined) throw new Error(`schema walk: unknown schema file ${targetFile} (from ${file})`);
  const node = pointerGet(root, pointer);
  if (node === undefined) throw new Error(`schema walk: unresolved $ref ${ref} in ${file}`);
  return { key: `${targetFile}#${pointer}`, ctx: { node, file: targetFile } };
}

function typesOf(n: Record<string, unknown>): string[] {
  const t = n.type;
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  return [];
}

function gather(
  ctx: Ctx,
  source: SchemaSource,
  stack: ReadonlyMap<string, SchemaPath>,
  view: View,
  seen: Set<string>,
): void {
  const n = ctx.node;
  if (n === true) {
    view.scalar = true;
    return;
  }
  if (!isObj(n)) return;
  if (typeof n.$ref === 'string') {
    const { key, ctx: target } = resolveRef(n.$ref, ctx.file, source);
    const outer = stack.get(key);
    if (outer !== undefined) {
      view.recursion = outer;
    } else if (!seen.has(key)) {
      seen.add(key);
      // Only a structural target can recurse; a shared scalar def (`nonEmptyString`) never does.
      if (isObj(target.node) && STRUCTURE_KEYS.some((k) => (target.node as Record<string, unknown>)[k] !== undefined))
        view.entered.push(key);
      gather(target, source, stack, view, seen);
    }
  }
  for (const k of ['allOf', 'anyOf', 'oneOf'] as const) {
    const branches = n[k];
    if (Array.isArray(branches))
      for (const b of branches) gather({ node: b, file: ctx.file }, source, stack, view, seen);
  }
  for (const k of ['then', 'else'] as const)
    if (n[k] !== undefined) gather({ node: n[k], file: ctx.file }, source, stack, view, seen);

  const types = typesOf(n);
  if (isObj(n.properties)) {
    for (const [name, sub] of Object.entries(n.properties)) {
      const list = view.props.get(name) ?? [];
      list.push({ node: sub, file: ctx.file });
      view.props.set(name, list);
    }
  }
  if (isObj(n.patternProperties)) {
    for (const [pattern, sub] of Object.entries(n.patternProperties)) {
      if (pattern === '^x-') view.extension = true;
      else view.map.push({ node: sub, file: ctx.file });
    }
  }
  if (isObj(n.additionalProperties) || n.additionalProperties === true) {
    view.map.push({ node: n.additionalProperties, file: ctx.file });
  }
  if (n.items !== undefined && n.items !== false) view.items.push({ node: n.items, file: ctx.file });

  if (types.some((t) => SCALAR_TYPES.has(t))) view.scalar = true;
  if (n.const !== undefined || n.enum !== undefined) view.scalar = true;
  // An object or array with nothing to walk is opaque (or, closed and empty like `{}`, a value of its own).
  const hasProps = isObj(n.properties) && Object.keys(n.properties).length > 0;
  if (types.includes('object') && !hasProps && !isObj(n.patternProperties) && !isObj(n.additionalProperties))
    view.scalar = true;
  if (types.includes('array') && n.items === undefined) view.scalar = true;
  // An untyped scalar constraint (`{pattern}`), or an any-schema (`{}`, annotations only). A branch that
  // only constrains (`{required: [...]}`, `{not: ...}`) adds no shape.
  if (types.length === 0 && SCALAR_CONSTRAINTS.some((k) => n[k] !== undefined)) view.scalar = true;
  if (Object.keys(n).every((k) => ANNOTATIONS.has(k))) view.scalar = true;
}

function viewOf(ctxs: readonly Ctx[], source: SchemaSource, stack: ReadonlyMap<string, SchemaPath>): View {
  const view: View = {
    props: new Map(),
    map: [],
    items: [],
    scalar: false,
    extension: false,
    entered: [],
    recursion: null,
  };
  const seen = new Set<string>();
  for (const c of ctxs) gather(c, source, stack, view, seen);
  return view;
}

/** Walks one schema document (`root`, registered as `file`) and lists its leaves. */
export function walkSchema(file: string, source: SchemaSource): WalkResult {
  const leaves = new Set<string>();
  const inner = new Set<string>();
  const slots = new Set<string>();
  const aliases: Record<string, string> = {};
  const root = source(file);
  if (root === undefined) throw new Error(`schema walk: unknown schema file ${file}`);

  const visit = (ctxs: readonly Ctx[], path: SchemaPath, stack: ReadonlyMap<string, SchemaPath>): void => {
    const view = viewOf(ctxs, source, stack);
    const here = formatPath(path);
    if (view.recursion) aliases[here] = formatPath(view.recursion);
    if (view.scalar) leaves.add(here);
    if (view.extension) slots.add(here);
    const next = new Map(stack);
    for (const k of view.entered) next.set(k, path);
    const hasChildren = view.props.size > 0 || view.map.length > 0 || view.items.length > 0;
    if (hasChildren) inner.add(here);
    for (const [name, subs] of view.props) visit(subs, [...path, name], next);
    if (view.map.length > 0) visit(view.map, [...path, '*'], next);
    if (view.items.length > 0) visit(view.items, [...path, '[]'], next);
  };
  visit([{ node: root, file }], [], new Map());
  return {
    leaves: [...leaves].sort(),
    inner: [...inner].sort(),
    extensionSlots: [...slots].sort(),
    aliases,
  };
}
