// CUR-1 (context invariant 4): the scheduled run's step input holds counts and paths only. It is
// built field by field from the plan, so no file text, gap text, other run's text or private item
// can ride along; the skill reads the certified files itself, in its own mount.
import {
  type ContextCounts,
  type ContextCountsByPath,
  type ContextReviewInput,
  ContextReviewInputSchema,
  CURATOR_AGENT,
  CURATOR_MAX_CHANGED_LINES,
  CURATOR_MAX_OPEN_PRS,
  type Finding,
} from '@asf/api';
import type { CuratorPlan } from './plan.js';

/** The `context-review` step input (api `ContextReviewInputSchema`, CUR D3). */
export type CuratorStepInput = ContextReviewInput;

function copyCounts(c: ContextCounts): ContextCounts {
  const failedChecks: Record<string, number> = {};
  for (const [k, v] of Object.entries(c.failedChecks)) failedChecks[k] = Number(v);
  return {
    merged: Number(c.merged),
    rejected: Number(c.rejected),
    reverted: Number(c.reverted),
    rounds: Number(c.rounds),
    failedChecks,
    commitsBehind: Number(c.commitsBehind),
    citations: Number(c.citations),
  };
}

function copyFinding(f: Finding): Finding {
  switch (f.code) {
    case 'orphan-line':
      return { code: f.code, path: f.path, lines: [...f.lines], gonePaths: [...f.gonePaths] };
    case 'orphan-file':
      return { code: f.code, path: f.path, reason: f.reason, lineCount: f.lineCount };
    case 'conflict-loser':
      return {
        code: f.code,
        path: f.path,
        lines: [...f.lines],
        winners: f.winners.map((w) => ({ path: w.path, line: w.line })),
        rule: f.rule,
      };
    case 'conflict-undecided':
      return { code: f.code, sides: f.sides.map((s) => ({ path: s.path, line: s.line })) };
    case 'overdue':
      return { code: f.code, path: f.path, staleAfter: f.staleAfter };
    case 'needs-rule':
      return { code: f.code, path: f.path, fromPaths: [...f.fromPaths] };
  }
}

/**
 * The step input of a `propose` plan; null for any other decision (no run starts). Parsed with the
 * strict api schema before it leaves, so a field the schema lacks can never ride along (CUR-1).
 */
export function buildStepInput(plan: CuratorPlan, counts: ContextCountsByPath): CuratorStepInput | null {
  if (plan.decision !== 'propose' || plan.lane === null) return null;
  const outCounts: Record<string, ContextCounts> = {};
  for (const path of Object.keys(counts).sort()) outCounts[path] = copyCounts(counts[path] as ContextCounts);
  const s = plan.selected;
  return ContextReviewInputSchema.parse({
    kind: 'context-review',
    agent: CURATOR_AGENT,
    lane: plan.lane,
    repo: plan.repo,
    commit: plan.commit,
    now: plan.now,
    limits: { maxChangedLines: CURATOR_MAX_CHANGED_LINES, maxOpenPRs: CURATOR_MAX_OPEN_PRS, filesPerProposal: 1 },
    counts: outCounts,
    findings: plan.findings.map(copyFinding),
    selected: s
      ? {
          path: s.path,
          kinds: [...s.kinds],
          lines: s.change.type === 'edit' ? s.change.edits.map((e) => (e.op === 'insert' ? e.after : e.line)) : [],
        }
      : null,
  });
}
