// Line edits: the only change shape a curator proposal has besides deleting one file. Small edits,
// never a rewrite: there is no "replace the file" operation.
import { joinLines, splitLines } from './doc.js';

export type LineEdit =
  /** Remove line `line` (1-based), whose current text is `expect`. */
  | { op: 'remove'; line: number; expect: string }
  /** Replace line `line`, whose current text is `expect`, with one line. */
  | { op: 'replace'; line: number; expect: string; text: string }
  /** Insert lines after line `after` (0 = before the first line). */
  | { op: 'insert'; after: number; text: string[] };

export type FileChange = { type: 'delete' } | { type: 'edit'; edits: LineEdit[] };

/** Lines a change adds or removes, as `git diff` counts them (a replace is one of each). */
export function changedLineCount(change: FileChange, fileLineCount: number): number {
  if (change.type === 'delete') return fileLineCount;
  let n = 0;
  for (const e of change.edits) n += e.op === 'remove' ? 1 : e.op === 'replace' ? 2 : e.text.length;
  return n;
}

export type ApplyError =
  | { code: 'line-out-of-range'; line: number }
  | { code: 'expect-mismatch'; line: number }
  | { code: 'overlapping-edits'; line: number };

/**
 * Applies line edits to `content`. Fails, changing nothing, when a line is out of range, its text
 * is not `expect` (the file moved since the proposal), or two edits target the same line or the
 * same insertion point.
 */
export function applyEdits(
  content: string,
  edits: readonly LineEdit[],
): { ok: true; content: string; lines: string[] } | { ok: false; error: ApplyError } {
  const { lines, trailingNewline } = splitLines(content);
  const touched = new Map<number, LineEdit>();
  const inserts = new Map<number, string[]>();
  for (const e of edits) {
    if (e.op === 'insert') {
      if (!Number.isInteger(e.after) || e.after < 0 || e.after > lines.length) {
        return { ok: false, error: { code: 'line-out-of-range', line: e.after } };
      }
      if (inserts.has(e.after)) return { ok: false, error: { code: 'overlapping-edits', line: e.after } };
      inserts.set(e.after, e.text);
      continue;
    }
    if (!Number.isInteger(e.line) || e.line < 1 || e.line > lines.length) {
      return { ok: false, error: { code: 'line-out-of-range', line: e.line } };
    }
    if (touched.has(e.line)) return { ok: false, error: { code: 'overlapping-edits', line: e.line } };
    if (lines[e.line - 1] !== e.expect) return { ok: false, error: { code: 'expect-mismatch', line: e.line } };
    touched.set(e.line, e);
  }
  const out: string[] = [];
  for (let i = 0; i <= lines.length; i++) {
    for (const t of inserts.get(i) ?? []) out.push(t);
    if (i === lines.length) break;
    const e = touched.get(i + 1);
    if (e === undefined) out.push(lines[i] as string);
    else if (e.op === 'replace') out.push(e.text);
  }
  const trailing = trailingNewline || (lines.length === 0 && out.length > 0);
  return { ok: true, content: joinLines(out, trailing), lines: out };
}
