// `factory explain --diff <ref>` (v0.4 §3.3): the rows at two commits, compared by path. A row
// changes when its value, its bound or where it comes from changes (a file, `built-in`, `pack`);
// the origin's line is left out, so a line inserted above a value lists nothing below it. The
// same rule as the CLI's own `--diff`.
import type { ExplainRow } from '@asf/api';

export interface ExplainChange {
  readonly path: string;
  /** Null: the row is new. */
  readonly before: ExplainRow | null;
  /** Null: the row is gone. */
  readonly after: ExplainRow | null;
}

function effective(r: ExplainRow): string {
  const origin = typeof r.origin === 'string' ? r.origin : r.origin.file;
  return JSON.stringify([r.value, origin, r.bound ?? null]);
}

/** Changed, added and removed rows: in `after`'s order, then the removed ones in `before`'s. */
export function diffExplainRows(before: readonly ExplainRow[], after: readonly ExplainRow[]): ExplainChange[] {
  const old = new Map(before.map((r) => [r.path, r]));
  const now = new Set(after.map((r) => r.path));
  const out: ExplainChange[] = [];
  for (const r of after) {
    const b = old.get(r.path) ?? null;
    if (!b || effective(b) !== effective(r)) out.push({ path: r.path, before: b, after: r });
  }
  for (const r of before) if (!now.has(r.path)) out.push({ path: r.path, before: r, after: null });
  return out;
}
