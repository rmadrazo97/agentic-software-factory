// Explain rows (v0.4 §3.3): the api's `ExplainRow`, the list they are collected in, and the
// target filter. A row's path names an effective value in `EffectiveConfig`'s own coordinates
// (`runner.maxTurns`, `policy.ceilings.maxOpenPRs`); fields v0.1 does not carry use the spec's
// names in the same style (`runners.<name>.*`, `lanes.<name>.*`, `agent/<name>.*`).
import type { ExplainRow } from '@asf/api';
import type { DocPath } from '../parse.js';
import type { ManifestFile } from '../tree.js';

export type ExplainValue = ExplainRow['value'];
export type ExplainOrigin = ExplainRow['origin'];
export type ExplainBound = NonNullable<ExplainRow['bound']>;

/** The origin of a value a manifest states: its file and the line of the key. */
export function fileOrigin(f: ManifestFile, docPath: DocPath): ExplainOrigin {
  return { file: f.path, line: Math.max(1, f.parsed.locate(docPath)) };
}

function isScalar(v: unknown): v is string | number | boolean | null {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

/** A manifest value as a row value: a scalar or a list of scalars, copied. Anything else: none. */
export function toValue(v: unknown): ExplainValue | undefined {
  if (isScalar(v)) return v;
  if (Array.isArray(v) && v.every((x) => isScalar(x) && x !== null)) return [...(v as (string | number | boolean)[])];
  return undefined;
}

/** Rows in the order they are added; a path is added once (the first add wins). */
export class RowList {
  private readonly rows: ExplainRow[] = [];
  private readonly paths = new Set<string>();

  add(path: string, value: unknown, origin: ExplainOrigin | null, bound?: ExplainBound): void {
    const v = toValue(value);
    if (v === undefined || origin === null || this.paths.has(path)) return;
    this.paths.add(path);
    this.rows.push({ path, value: v, origin, ...(bound ? { bound } : {}) });
  }

  has(path: string): boolean {
    return this.paths.has(path);
  }

  list(): ExplainRow[] {
    return [...this.rows];
  }
}

/**
 * `target` keeps the rows whose path equals it or continues it with `.`, `/` or `[`
 * (`policy.ceilings`, `agent/build`, `policy.areas`). No target keeps every row.
 */
export function filterTarget(rows: readonly ExplainRow[], target?: string): ExplainRow[] {
  if (target === undefined || target === '') return [...rows];
  return rows.filter(
    (r) =>
      r.path === target ||
      r.path.startsWith(`${target}.`) ||
      r.path.startsWith(`${target}/`) ||
      r.path.startsWith(`${target}[`),
  );
}
