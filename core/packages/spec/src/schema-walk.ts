// Walks the schemas and the documents in the same coordinates, so the subset table can name
// every schema leaf and the subset layer can find the row of every value in a manifest.
//
// A schema path is `<schema>:<dotted path>`: a fixed property is its name, a map value is `*`
// (a fixed property wins over `*`, so `runners.default` and `runners.*` are distinct), a list
// item is `[]`. The document root is `<schema>:`. A **leaf** is a node that is not a
// container: scalars, lists of scalars, and map values that are scalars (`tiers.*`).
import type { DocPath } from './parse.js';
import type { SchemaName, SchemaNode } from './schemas.js';
import { SCHEMA_NAMES, schemaOf } from './schemas.js';

export type SchemaPath = string;

function deref(root: SchemaNode, node: SchemaNode): SchemaNode {
  let cur = node;
  for (let i = 0; i < 16 && cur.$ref; i++) {
    const ref = cur.$ref;
    if (!ref.startsWith('#/$defs/')) throw new Error(`external $ref not supported: ${ref}`);
    const target = root.$defs?.[ref.slice('#/$defs/'.length)];
    if (!target) throw new Error(`dangling $ref: ${ref}`);
    cur = target;
  }
  return cur;
}

function objectChild(node: SchemaNode): SchemaNode | null {
  const ap = node.additionalProperties;
  return ap !== undefined && typeof ap === 'object' ? ap : null;
}

/** True when the node has named or mapped children. */
function isObjectContainer(node: SchemaNode): boolean {
  return node.properties !== undefined || objectChild(node) !== null;
}

function isArrayContainer(root: SchemaNode, node: SchemaNode): boolean {
  return node.items !== undefined && isContainer(root, deref(root, node.items));
}

function isContainer(root: SchemaNode, node: SchemaNode): boolean {
  return isObjectContainer(node) || isArrayContainer(root, node);
}

function join(base: string, seg: string): string {
  if (seg === '[]') return `${base}[]`;
  return base.endsWith(':') ? `${base}${seg}` : `${base}.${seg}`;
}

export interface SchemaNodeInfo {
  readonly path: SchemaPath;
  readonly leaf: boolean;
}

/** Every node of one schema, containers and leaves, in document order. */
export function schemaNodes(name: SchemaName): SchemaNodeInfo[] {
  const root = schemaOf(name);
  const out: SchemaNodeInfo[] = [];
  const visit = (raw: SchemaNode, path: string, depth: number): void => {
    if (depth > 32) throw new Error(`schema too deep at ${path}`);
    const node = deref(root, raw);
    if (!isContainer(root, node)) {
      out.push({ path, leaf: true });
      return;
    }
    out.push({ path, leaf: false });
    for (const [key, child] of Object.entries(node.properties ?? {})) visit(child, join(path, key), depth + 1);
    const mapped = objectChild(node);
    if (mapped) visit(mapped, join(path, '*'), depth + 1);
    if (node.items) visit(node.items, join(path, '[]'), depth + 1);
  };
  visit(root, `${name}:`, 0);
  return out;
}

/** Every leaf path of every schema (the unclassified-leaf test's universe). */
export function allSchemaLeaves(): SchemaPath[] {
  return SCHEMA_NAMES.flatMap((n) =>
    schemaNodes(n)
      .filter((i) => i.leaf)
      .map((i) => i.path),
  );
}

export function allSchemaContainers(): SchemaPath[] {
  return SCHEMA_NAMES.flatMap((n) =>
    schemaNodes(n)
      .filter((i) => !i.leaf)
      .map((i) => i.path),
  );
}

export interface DocNode {
  readonly schemaPath: SchemaPath;
  readonly docPath: DocPath;
  /** The concrete keys that `*` segments matched, outermost first. */
  readonly keys: readonly string[];
  readonly value: unknown;
  readonly leaf: boolean;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Walks a schema-valid document. `enter` sees each container before its children and may
 * return false to skip them (a refused block is reported once, not once per leaf).
 */
export function walkDocument(name: SchemaName, value: unknown, enter: (n: DocNode) => boolean): void {
  const root = schemaOf(name);
  const visit = (raw: SchemaNode, v: unknown, path: string, docPath: DocPath, keys: readonly string[]): void => {
    const node = deref(root, raw);
    const leaf = !isContainer(root, node);
    const go = enter({ schemaPath: path, docPath, keys, value: v, leaf });
    if (leaf || !go) return;
    if (isRecord(v)) {
      const mapped = objectChild(node);
      for (const [key, child] of Object.entries(v)) {
        const named = node.properties?.[key];
        if (named) visit(named, child, join(path, key), [...docPath, key], keys);
        else if (mapped) visit(mapped, child, join(path, '*'), [...docPath, key], [...keys, key]);
      }
    } else if (Array.isArray(v) && node.items) {
      v.forEach((item, i) => {
        visit(node.items as SchemaNode, item, join(path, '[]'), [...docPath, i], keys);
      });
    }
  };
  visit(root, value, `${name}:`, [], []);
}
