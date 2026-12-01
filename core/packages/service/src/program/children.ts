// Program children's draft briefs (plan-v0.3 §3.2): one per spec of the Program run's `spec` step,
// from its validated fields only (`title`, `intent`, `acceptance`), never from the spec files.
// Masked, re-validated, refused on hidden text. Pure.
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
