// A checked proposal as the data the run/PR path publishes: one file's new content (or its
// removal) and the pull request's text. The curator writes nothing itself.
import { maskLine } from '@asf/api';
import { applyEdits } from './edits.js';
import type { CuratorProposal } from './plan.js';
import type { RepoSnapshot } from './scan.js';

export interface CuratorPublish {
  /** The one changed file: new content, or null to delete it. */
  readonly file: { path: string; content: string | null };
  readonly pullRequest: {
    title: string;
    body: string;
    baseCommit: string;
    lane: string;
    agent: string;
    review: 'human';
    autoMerge: false;
  };
}

export type MaterializeResult =
  | { ok: true; publish: CuratorPublish }
  | { ok: false; reason: 'needs-text' | 'base-mismatch' | 'unknown-file' | 'stale-edit' };

/**
 * Who merges the pull request, as its body says: `person` (the default), or `factory` while the
 * applied Policy says `context.autoMerge: true` (the service, not the proposal, decides that at
 * merge time; the proposal itself never certifies: `review: 'human'`, `autoMerge: false`).
 */
export type CuratorMergedBy = 'person' | 'factory';

/** The body's line on who merges it. */
export function mergedByLine(by: CuratorMergedBy): string {
  return by === 'factory'
    ? 'Proposed by `core:context-review` from service-computed findings. With `context.autoMerge` on, the factory merges it once its checks are green and every guard holds (context paths only, within the size caps, the head it published); a person may still merge or close it first.'
    : 'Proposed by `core:context-review` from service-computed findings. A person merges it; it never auto-merges.';
}

function bodyFor(p: CuratorProposal, by: CuratorMergedBy): string {
  const lines = [
    `Scheduled context review of \`${p.path}\` at \`${p.baseCommit}\`: ${p.kinds.join(', ')}.`,
    '',
    mergedByLine(by),
    '',
  ];
  if (p.summary) lines.push(`Summary: ${p.summary}`, '');
  lines.push('Findings:');
  for (const f of p.evidence) {
    switch (f.code) {
      case 'orphan-line':
        lines.push(`- orphan lines ${f.lines.join(', ')}: named paths are gone (${f.gonePaths.join(', ')})`);
        break;
      case 'orphan-file':
        lines.push(`- orphan file (${f.reason}), ${f.lineCount} lines`);
        break;
      case 'conflict-loser':
        lines.push(
          `- conflicting lines ${f.lines.join(', ')} lose by ${f.rule} to ${f.winners.map((w) => `${w.path}:${w.line}`).join(', ')}`,
        );
        break;
      case 'overdue':
        lines.push(`- overdue: stale_after ${f.staleAfter ?? 'unreadable'}`);
        break;
      case 'needs-rule':
        lines.push(`- needs a rule: ${f.fromPaths.join(', ')}`);
        break;
      case 'conflict-undecided':
        break;
    }
  }
  if (p.counts) {
    const c = p.counts;
    const checks = Object.entries(c.failedChecks)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ');
    lines.push(
      '',
      `Counts: merged ${c.merged}, rejected ${c.rejected}, reverted ${c.reverted}, rounds ${c.rounds}, commits behind ${c.commitsBehind}, citations ${c.citations}${checks ? `, failed checks: ${checks}` : ''}.`,
    );
  }
  lines.push('', `Changed lines: ${p.changedLines}.`);
  return lines.map((l) => (l === '' ? l : maskLine(l, 1000))).join('\n');
}

/** Builds the publishable change for a checked, ready proposal against the snapshot it was planned on. */
export function materialize(
  p: CuratorProposal,
  snapshot: RepoSnapshot,
  by: CuratorMergedBy = 'person',
): MaterializeResult {
  if (p.status !== 'ready') return { ok: false, reason: 'needs-text' };
  if (p.baseCommit !== snapshot.commit) return { ok: false, reason: 'base-mismatch' };
  const file = snapshot.files.find((f) => f.path === p.path);
  if (!file) return { ok: false, reason: 'unknown-file' };
  let content: string | null = null;
  if (p.change.type === 'edit') {
    const applied = applyEdits(file.content, p.change.edits);
    if (!applied.ok) return { ok: false, reason: 'stale-edit' };
    content = applied.content;
  }
  return {
    ok: true,
    publish: {
      file: { path: p.path, content },
      pullRequest: {
        title: p.title,
        body: bodyFor(p, by),
        baseCommit: p.baseCommit,
        lane: p.lane,
        agent: p.agent,
        review: 'human',
        autoMerge: false,
      },
    },
  };
}
