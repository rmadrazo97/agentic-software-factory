// Problems and notices of the `.factory/` loader. A problem refuses the tree; a notice only
// informs (`factory validate` prints both). Every message passes `mask` and quotes at most a
// short slice of a manifest value, because problems reach the `config` action and its doors.
import type { SpecProblem } from '@asf/api';
import { mask } from '@asf/api';

export type Layer = SpecProblem['layer'];

/** The rule every refused v0.1 leaf uses (plan §9). Removing subset rows is how later rungs widen. */
export const UNSUPPORTED_RULE = 'unsupported-in-v0.1';
/** v0.1 needs a value or file the full spec leaves optional (fail closed). */
export const REQUIRED_RULE = 'required-in-v0.1';

/** Informational finding: never refuses. */
export interface SpecNotice {
  file: string;
  line: number | null;
  rule: 'inert-in-v0.1' | 'ignored-file';
  message: string;
}

export function formatSpecNotice(n: SpecNotice): string {
  return `${n.file}:${n.line ?? 0} ${n.rule} ${n.message}`;
}

const QUOTE_MAX = 60;
// Built from a string so the source holds no control-character regex literal.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** A manifest value quoted for a message: one line, capped, masked. */
export function quote(value: unknown): string {
  // Mask before capping, so a cut cannot hide a secret from the mask's patterns.
  let text = mask(typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value)));
  text = text.replace(CONTROL_CHARS, '?');
  if (text.length > QUOTE_MAX) text = `${text.slice(0, QUOTE_MAX - 1)}…`;
  return `'${text}'`;
}

export function problem(
  layer: Layer,
  rule: string,
  file: string,
  line: number | null,
  message: string,
  fix: string,
): SpecProblem {
  return { layer, rule, file, line, message: mask(message), fix: mask(fix) };
}

export function notice(file: string, line: number | null, rule: SpecNotice['rule'], message: string): SpecNotice {
  return { file, line, rule, message: mask(message) };
}

function order(a: { file: string; line: number | null }, b: { file: string; line: number | null }): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0);
}

/** Sorted by file then line, exact duplicates removed. */
export function tidy<T extends { file: string; line: number | null; rule: string; message: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...items].sort(order)) {
    const key = `${item.file}\u0000${item.line}\u0000${item.rule}\u0000${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
