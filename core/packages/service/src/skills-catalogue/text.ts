// The Skills & tools read's text rules (pure): a SKILL.md split into its frontmatter description and
// its body, the checks that keep its text out (not UTF-8, a control character, hidden text), and the
// masking and the caps (`SKILLS_CATALOGUE_LIMITS`). Skill text is untrusted data, shown only: it is
// normalised, masked (`ctx.mask`, as the pipeline read) and cut; nothing in it is followed or run.
import { findHiddenText, type Mask, SKILLS_CATALOGUE_LIMITS } from '@asf/api';
import { parseDocument } from 'yaml';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// C0 controls but tab and newline, DEL and C1 controls (carriage returns included), as the loaders.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** `s` cut to at most `max` UTF-8 bytes, on a character boundary. */
export function cutBytes(s: string, max: number): { text: string; cut: boolean } {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= max) return { text: s, cut: false };
  let end = max;
  // Back off a UTF-8 continuation byte, so no character is split.
  while (end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) end--;
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), cut: true };
}

/** A string masked, then cut to the text cap (a mask can lengthen a value). */
export function maskText(s: string, mask: Mask, max: number = SKILLS_CATALOGUE_LIMITS.text): string {
  return cutBytes(mask(s), max).text;
}

/** A SKILL.md as shown: its description and body, or why its text is kept out. */
export type SkillText = { ok: true; description: string; body: string } | { ok: false; problem: string };

/** The YAML frontmatter's `description`, when it is a plain string; null otherwise. */
function descriptionOf(yaml: string): string | null {
  try {
    const d = parseDocument(yaml, { schema: 'core', uniqueKeys: false });
    if (d.errors.length > 0) return null;
    const v: unknown = d.toJS({ maxAliasCount: 0 });
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    const desc = (v as Record<string, unknown>).description;
    return typeof desc === 'string' ? desc : null;
  } catch {
    return null;
  }
}

/**
 * The text of a SKILL.md: strict UTF-8, no control character, no hidden text (an HTML comment
 * included: a reviewer reads the rendered file), then the frontmatter (`---` lines) split off. A file
 * with no frontmatter is all body and has no description.
 */
export function skillText(bytes: Uint8Array): SkillText {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return { ok: false, problem: 'not UTF-8 text' };
  }
  const lines = text.split('\n');
  const control = lines.findIndex((l) => CONTROL.test(l));
  if (control >= 0) return { ok: false, problem: `a control character on line ${control + 1}` };
  const hidden = findHiddenText(text)[0];
  if (hidden) return { ok: false, problem: `hidden text (${hidden.kind}) on line ${hidden.line}` };
  if (lines[0] !== '---') return { ok: true, description: '', body: text };
  const close = lines.indexOf('---', 1);
  if (close < 0) return { ok: true, description: '', body: text };
  const description = descriptionOf(lines.slice(1, close).join('\n')) ?? '';
  const body = lines
    .slice(close + 1)
    .join('\n')
    .replace(/^\n+/, '');
  return { ok: true, description, body };
}

/** The `x-asf` block of a `worker.md`'s frontmatter: its `pack`, `agentRef` and `tools`, when given. */
export function workerFrontmatter(bytes: Uint8Array | null): {
  pack: string | null;
  agentRef: string | null;
  tools: string[] | null;
} {
  const none = { pack: null, agentRef: null, tools: null };
  if (!bytes) return none;
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return none;
  }
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return none;
  const close = lines.indexOf('---', 1);
  if (close < 0) return none;
  try {
    const d = parseDocument(lines.slice(1, close).join('\n'), { schema: 'core', uniqueKeys: false });
    if (d.errors.length > 0) return none;
    const v: unknown = d.toJS({ maxAliasCount: 0 });
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return none;
    const x = (v as Record<string, unknown>)['x-asf'];
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return none;
    const r = x as Record<string, unknown>;
    const tools = Array.isArray(r.tools) && r.tools.every((t) => typeof t === 'string') ? (r.tools as string[]) : null;
    return {
      // An empty pack is no pack (the skill's folder prefix names it).
      pack: typeof r.pack === 'string' && r.pack !== '' ? r.pack : null,
      agentRef: typeof r.agentRef === 'string' ? r.agentRef : null,
      tools,
    };
  } catch {
    return none;
  }
}
