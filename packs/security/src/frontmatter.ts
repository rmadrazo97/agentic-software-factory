// YAML frontmatter of a Markdown file: `---` on line 1, YAML, `---`, then the body.
import { parse } from 'yaml';

export interface Frontmatter {
  readonly data: unknown;
  readonly body: string;
  /** 1-based line of the body's first line in the file. */
  readonly bodyLine: number;
}

export type FrontmatterResult = { ok: true; value: Frontmatter } | { ok: false; line: number; message: string };

export function splitFrontmatter(text: string): FrontmatterResult {
  const lines = text.split('\n');
  if (lines[0] !== '---') return { ok: false, line: 1, message: 'the file must start with a `---` frontmatter line' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { ok: false, line: 1, message: 'the frontmatter has no closing `---` line' };
  let data: unknown;
  try {
    data = parse(lines.slice(1, end).join('\n'), { strict: true, uniqueKeys: true });
  } catch (e) {
    return { ok: false, line: 2, message: `the frontmatter is not valid YAML: ${(e as Error).message.split('\n')[0]}` };
  }
  return { ok: true, value: { data, body: lines.slice(end + 1).join('\n'), bodyLine: end + 2 } };
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
