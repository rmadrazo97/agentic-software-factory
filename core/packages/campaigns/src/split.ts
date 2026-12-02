// Splitting one accepted campaign into bounded work items (code health §3, cleanup rules; plan v1.x
// CMP-1 to CMP-3). Pure and deterministic: the same targets, CODEOWNERS and cap give the same plan.
//
// - One file is never split across items (two open pull requests on one file conflict).
// - Each item stays inside one CODEOWNERS area and under the cap; a single file over the cap is its
//   own item, expected to be full review by the existing tier rule (CMP-3: no new refusal).
// - Targets a sweep must not touch are excluded with a reason, never silently dropped.
// - No item may auto-merge: campaign items are agent-raised (CMP-1, decision 4).
import {
  ALWAYS_HUMAN_PATHS,
  forbiddenClass,
  hasHiddenPathCodePoint,
  matchAny,
  neverAutoMergeClass,
  pathSegments,
} from '@asf/api';
import { z } from 'zod';
import { type Area, areaOf, type CodeownersRule } from './codeowners.js';
import type { CampaignDefinition } from './definition.js';
import type { SizeCap } from './switch.js';

/** CMP-2: a sweep never touches the code-health limits. */
export const CODE_HEALTH_CONFIG_PATHS = ['.github/code-health/**'] as const;

/** One finding a finder (or a recipe dry run) reported. Untrusted input. */
export const TargetSchema = z
  .object({
    id: z.string().min(1).max(256),
    /** The finding type, `tool:rule`; must equal the campaign's (one campaign, one finding type). */
    finding: z.string().min(1).max(256),
    path: z.string().min(1).max(1024),
    /** Estimated changed lines (added + removed). */
    lines: z.number().int().positive().max(1_000_000),
    /** The fix deletes code (a symbol or the file): the text-match veto applies. */
    deletes: z.boolean().default(false),
    symbol: z.string().min(1).max(256).optional(),
    /**
     * Repo paths where the deleted symbol's name appears as text, from the sweep's search. Required
     * for a deletion: an unchecked deletion is vetoed (fail closed).
     */
    textMatches: z.array(z.string().max(1024)).max(10_000).optional(),
  })
  .strict();
export type Target = z.infer<typeof TargetSchema>;

/** A refused target the reviewer turned into an ignore entry (under `.github/code-health/`). */
export interface IgnoreEntry {
  path: string;
  /** The finding type; `*` for every type. */
  finding: string;
  symbol?: string;
  reason: string;
}

export const EXCLUSION_REASONS = [
  'invalid-target',
  'duplicate-target',
  'other-finding',
  'unsafe-path',
  'code-health-config',
  'always-human',
  'forbidden',
  'never-auto-merge',
  'skip-listed',
  'ignored',
  'text-match-veto',
  'text-match-unchecked',
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export interface Exclusion {
  /** The target's id, or `#<index>` for an input that did not parse. */
  targetId: string;
  path: string | null;
  reason: ExclusionReason;
  detail?: string;
}

export type ExpectedTier = 'approve-merge' | 'full-review';
export type TierReason = 'within-limit' | 'over-max-lines' | 'no-approve-merge-tier';

export interface WorkItem {
  id: string;
  campaignId: string;
  ordinal: number;
  area: Area;
  paths: string[];
  targetIds: string[];
  lines: number;
  /** What the existing tier rule is expected to give; the service's tier function decides. */
  expectedTier: ExpectedTier;
  tierReason: TierReason;
  /** CMP-1: always false. */
  autoMerge: false;
}

export interface SplitPlan {
  campaignId: string;
  app: string;
  cap: SizeCap;
  items: WorkItem[];
  excluded: Exclusion[];
  /** Target ids past `limits.maxItems`, left for the next scan. */
  deferred: string[];
}

export interface SplitInput {
  definition: CampaignDefinition;
  targets: readonly unknown[];
  cap: SizeCap;
  codeowners: readonly CodeownersRule[];
  ignores?: readonly IgnoreEntry[];
  /** `dataBoundaries.deny`. */
  deny?: readonly string[];
}

function exclusionFor(t: Target, definition: CampaignDefinition, input: SplitInput): Exclusion | null {
  const ex = (reason: ExclusionReason, detail?: string): Exclusion => ({
    targetId: t.id,
    path: t.path,
    reason,
    ...(detail ? { detail } : {}),
  });
  if (t.finding !== definition.finding) return ex('other-finding', t.finding);
  if (pathSegments(t.path) === null || hasHiddenPathCodePoint(t.path)) return ex('unsafe-path');
  if (matchAny(CODE_HEALTH_CONFIG_PATHS, t.path)) return ex('code-health-config');
  if (matchAny(ALWAYS_HUMAN_PATHS, t.path)) return ex('always-human');
  const forbidden = forbiddenClass(t.path, input.deny ?? []);
  if (forbidden) return ex('forbidden', forbidden);
  const nam = neverAutoMergeClass(t.path);
  if (nam) return ex('never-auto-merge', nam);
  if (matchAny(definition.skip, t.path)) return ex('skip-listed');
  const ignore = (input.ignores ?? []).find(
    (i) =>
      i.path === t.path &&
      (i.finding === '*' || i.finding === t.finding) &&
      (i.symbol === undefined || i.symbol === t.symbol),
  );
  if (ignore) return ex('ignored', ignore.reason);
  if (t.deletes) {
    if (t.textMatches === undefined) return ex('text-match-unchecked');
    const elsewhere = t.textMatches.filter((p) => p !== t.path);
    if (elsewhere.length > 0) return ex('text-match-veto', [...new Set(elsewhere)].sort().slice(0, 5).join(', '));
  }
  return null;
}

interface FileUnit {
  path: string;
  area: Area;
  targetIds: string[];
  lines: number;
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function splitCampaign(input: SplitInput): SplitPlan {
  const { definition, cap } = input;
  const excluded: Exclusion[] = [];
  const seen = new Set<string>();
  const files = new Map<string, FileUnit>();

  input.targets.forEach((raw, index) => {
    const parsed = TargetSchema.safeParse(raw);
    if (!parsed.success) {
      const path = typeof (raw as { path?: unknown })?.path === 'string' ? (raw as { path: string }).path : null;
      excluded.push({ targetId: `#${index}`, path, reason: 'invalid-target' });
      return;
    }
    const t = parsed.data;
    if (seen.has(t.id)) {
      excluded.push({ targetId: t.id, path: t.path, reason: 'duplicate-target' });
      return;
    }
    seen.add(t.id);
    const ex = exclusionFor(t, definition, input);
    if (ex) {
      excluded.push(ex);
      return;
    }
    let unit = files.get(t.path);
    if (!unit) {
      unit = { path: t.path, area: areaOf(t.path, input.codeowners), targetIds: [], lines: 0 };
      files.set(t.path, unit);
    }
    unit.targetIds.push(t.id);
    unit.lines += t.lines;
  });

  // Areas in key order, files in path order: related files stay together and the plan is stable.
  const units = [...files.values()].sort((a, b) => byString(a.area.key, b.area.key) || byString(a.path, b.path));

  const groups: FileUnit[][] = [];
  let current: FileUnit[] = [];
  let currentLines = 0;
  const flush = () => {
    if (current.length > 0) groups.push(current);
    current = [];
    currentLines = 0;
  };
  for (const u of units) {
    const head = current[0];
    const fits =
      head !== undefined &&
      head.area.key === u.area.key &&
      currentLines + u.lines <= cap.maxLines &&
      (cap.maxFiles === null || current.length + 1 <= cap.maxFiles);
    if (!fits) flush();
    current.push(u);
    currentLines += u.lines;
    // A file alone over the cap is closed at once, so nothing joins it.
    if (u.lines > cap.maxLines) flush();
  }
  flush();

  const maxItems = definition.limits.maxItems ?? Number.POSITIVE_INFINITY;
  const items: WorkItem[] = [];
  const deferred: string[] = [];
  groups.forEach((g, i) => {
    const targetIds = g.flatMap((u) => [...u.targetIds].sort(byString));
    if (i >= maxItems) {
      deferred.push(...targetIds);
      return;
    }
    const lines = g.reduce((n, u) => n + u.lines, 0);
    const ordinal = i + 1;
    const approve = cap.approveMergeMaxLines;
    const tierReason: TierReason =
      approve === null ? 'no-approve-merge-tier' : lines > approve ? 'over-max-lines' : 'within-limit';
    items.push({
      id: `${definition.id}-${String(ordinal).padStart(3, '0')}`,
      campaignId: definition.id,
      ordinal,
      area: (g[0] as FileUnit).area,
      paths: g.map((u) => u.path),
      targetIds,
      lines,
      expectedTier: tierReason === 'within-limit' ? 'approve-merge' : 'full-review',
      tierReason,
      autoMerge: false,
    });
  });

  return { campaignId: definition.id, app: definition.app, cap, items, excluded, deferred };
}
