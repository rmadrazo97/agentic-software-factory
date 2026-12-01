// Program children's draft briefs (plan-v0.3 §3.2): one per merged spec file of the Program run.
// Fix round (security review m1): the fields come from the files the owner reviewed and merged
// (`parseSpecFile`), not from the step's structured output, so the merge vouches for what each
// child says. Masked, re-validated, refused on hidden text. Pure.
import {
  briefSha256,
  type DraftBrief,
  DraftBriefSchema,
  isUnsafeForTerminal,
  type Mask,
  type SpecEntry,
  SpecEntrySchema,
  STEP_LIMITS,
} from '@asf/api';
import { z } from 'zod';

/** The spec list a Program run stored (1 to `specsMax`, each a valid `SpecEntry`). */
export const ProgramSpecsSchema = z.array(SpecEntrySchema).min(1).max(STEP_LIMITS.specsMax);

export type ChildDrafts =
  | { ok: true; children: { body: DraftBrief; sha256: string }[] }
  | { ok: false; check: 'invalid-specs' | 'hidden-text' };

export function childDrafts(specs: unknown, mask: Mask): ChildDrafts {
  const parsed = ProgramSpecsSchema.safeParse(specs);
  if (!parsed.success) return { ok: false, check: 'invalid-specs' };
  const children: { body: DraftBrief; sha256: string }[] = [];
  for (const s of parsed.data) {
    const draft: DraftBrief = {
      route: 'brief',
      title: mask(s.title),
      intent: mask(s.intent),
      acceptance: s.acceptance.map((c) => mask(c)),
      questions: [],
    };
    // Masking can lengthen a field past its cap: check the shape again, as triage does.
    const body = DraftBriefSchema.safeParse(draft);
    if (!body.success) return { ok: false, check: 'invalid-specs' };
    // The child brief is shown on the owner's terminal and in Slack (review M3).
    if ([...strings(s), ...strings(body.data)].some(unsafe)) return { ok: false, check: 'hidden-text' };
    children.push({ body: body.data, sha256: briefSha256(body.data) });
  }
  return { ok: true, children };
}

function strings(b: Pick<SpecEntry, 'title' | 'intent' | 'acceptance'>): string[] {
  return [b.title, b.intent, ...b.acceptance];
}

function unsafe(s: string): boolean {
  for (const ch of s) if (isUnsafeForTerminal(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

/** `<n>-<slug>.md` in a Program's spec folder (§3.2), `n` from 1. */
export const PROGRAM_SPEC_FILE = /^([1-9][0-9]?)-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.md$/;

/** What a child's brief takes from one merged spec file. */
export interface SpecFileFields {
  title: string;
  intent: string;
  acceptance: string[];
}

/**
 * Reads the fields a child's brief takes from a merged spec file, in the `core:spec` skill's
 * layout: the title line (`# <title>`), the **Goal** section (the child's intent) and the
 * **Acceptance criteria** section (one criterion per list item, or per line without a list). A
 * section starts at a heading (`## Goal`) or a bold label line (`**Goal**`, `**Goal**: text`),
 * named case-insensitively, with an optional leading number. Null when the title, the goal or
 * the criteria are missing: no child is made from a file that does not say what it is.
 */
export function parseSpecFile(text: string): SpecFileFields | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let title: string | null = null;
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  let fence = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      current?.push(line);
      continue;
    }
    if (fence) {
      current?.push(line);
      continue;
    }
    const h1 = /^#\s+(.+?)\s*#*$/.exec(line);
    if (h1 && title === null) {
      title = (h1[1] ?? '').trim();
      current = null;
      continue;
    }
    const header = sectionHeader(line);
    if (header) {
      current = [];
      if (!sections.has(header.name)) sections.set(header.name, current);
      if (header.rest) current.push(header.rest);
      continue;
    }
    current?.push(line);
  }
  const goal = sections.get('goal');
  const criteria = sections.get('acceptance criteria') ?? sections.get('acceptance');
  if (!title || !goal || !criteria) return null;
  const intent = goal
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const listed = criteria.map((l) => /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(l)?.[1]?.trim() ?? null);
  const items = listed.some((x) => x !== null)
    ? listed.filter((x): x is string => x !== null && x.length > 0)
    : criteria.map((l) => l.trim()).filter((l) => l.length > 0);
  if (intent.length === 0 || items.length === 0) return null;
  return { title, intent, acceptance: items };
}

function sectionHeader(line: string): { name: string; rest: string } | null {
  const heading = /^#{2,6}\s+(.+?)\s*#*$/.exec(line);
  const bold = heading ? null : /^\*\*(.+?)\*\*\s*:?\s*(.*)$/.exec(line);
  const name = (heading?.[1] ?? bold?.[1] ?? '').trim();
  if (!name) return null;
  const clean = name
    .toLowerCase()
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/[:.]\s*$/, '')
    .trim();
  return { name: clean, rest: (bold?.[2] ?? '').trim() };
}
