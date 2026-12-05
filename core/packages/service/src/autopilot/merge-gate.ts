// AU-16 (plan-autonomy §3 "Autopilot", §4.4, §4.5, §4.7): the merge's risk limit and the one-tap
// approval. While the applied policy sets `autoMergeMaxRisk` (the autopilot preset sets `low`), a
// change whose effective risk is above it is not merged by the service until one authorized person
// approves its current head: an `/approve` comment (the whole comment) on the pull request's
// conversation or the item's issue, by the owner's forge ID or by a person the people registry
// places at Ship now. GitHub's own approval still works as before (a person merges).
//
// The risk is the brief's (the model's, raised by the service's floor for sensitive words and the
// policy's capped areas) raised again by the changed paths. Unclassified: unknown, so it is held
// (fail closed). An approval counts only when made at or after the factory published the head
// (the run's `publish.done` row for that commit): a push makes every earlier approval stale. The
// App's own comments, bots, other Apps, Propose and Build members and non-members never count; the
// comment's text is compared, never copied or acted on (§4.5). Off (`autoMergeMaxRisk` absent):
// nothing here is read and nothing changes (today's behaviour).
import {
  APPROVE_COMMENT,
  type ApprovalComment,
  type EffectiveConfig,
  type EffectiveRisk,
  effectiveRisk,
  type ItemComment,
  type MergeApproval,
  mergeApprovalOf,
  type Run,
  type RunLogEntry,
  riskWithin,
  type WorkItem,
} from '@asf/api';
import type { Pr, Repo } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { mayComment } from '../items/updates.js';
import { runRow } from '../review/steps.js';
import { trackerKeyOf } from '../review/tracker-merged.js';

export type RiskGateDeps = Pick<ServiceContext, 'store' | 'forge' | 'tracker' | 'people' | 'config' | 'log'>;

export type RiskGate =
  /** No limit set, or the change is within it. */
  | { hold: false; risk: EffectiveRisk | null; approval: null }
  /** Above the limit (or unknown), and an authorized person approved this head. */
  | { hold: false; risk: EffectiveRisk | null; approval: MergeApproval }
  /** Above the limit (or unknown), and no approval of this head. */
  | { hold: true; risk: EffectiveRisk | null; approval: null };

/** When the factory published `headSha` for `run` (its `publish.done` row), or null when unknown. */
export function headSinceOf(rows: readonly RunLogEntry[], run: Pick<Run, 'id'>, headSha: string): Date | null {
  const row = rows.find(
    (r) => r.runId === run.id && r.event === 'publish.done' && (r.data as { commit?: unknown }).commit === headSha,
  );
  return row ? row.at : null;
}

function asApproval(c: ItemComment, source: ApprovalComment['source']): ApprovalComment {
  return {
    id: c.id,
    authorId: c.author.reason === 'user' ? c.author.forgeId : null,
    createdAt: c.createdAt,
    body: c.body,
    source,
  };
}

/**
 * The risk gate for one merge attempt of `run` at `pr.headSha` (see the header). Never throws: a
 * read that fails leaves the change held (fail closed). Logs `merge.approval` once per run, head
 * and comment when an approval lifts the hold.
 */
export async function riskGate(
  d: RiskGateDeps,
  m: { run: Run; item: WorkItem; pr: Pick<Pr, 'number' | 'headSha' | 'files'>; repo: Repo; config: EffectiveConfig },
): Promise<RiskGate> {
  const limit = m.config.policy.autoMergeMaxRisk;
  if (limit === undefined) return { hold: false, risk: null, approval: null };
  let risk: EffectiveRisk | null = null;
  try {
    const brief = await d.store.getBrief(m.run.briefId);
    if (brief) {
      risk = effectiveRisk(brief.body, { paths: m.pr.files, areas: m.config.policy.areas, app: m.run.app });
    }
  } catch {
    risk = null;
  }
  if (risk !== null && riskWithin(risk.risk, limit)) return { hold: false, risk, approval: null };

  const approval = await approvalOfHead(d, m).catch(() => null);
  if (approval === null) return { hold: true, risk, approval: null };
  await logApproval(d, m.run, m.pr.headSha, risk, approval);
  // An approval of an unclassified change lifts the hold too: a person read it and said yes.
  return { hold: false, risk, approval };
}

/**
 * The first authorized `/approve` of the current head on the pull request or the item's issue.
 * Q-M1: also read by `tryAutoMerge` to answer an `/approve` it cannot act on.
 */
export async function approvalOfHead(
  d: RiskGateDeps,
  m: { run: Run; item: WorkItem; pr: Pick<Pr, 'number' | 'headSha'>; repo: Repo },
): Promise<MergeApproval | null> {
  const rows = await d.store.listLog({ runId: m.run.id, limit: 5000 });
  const since = headSinceOf(rows, m.run, m.pr.headSha);
  if (since === null) return null;
  const comments: ApprovalComment[] = [];
  // Each source on its own: one that is missing or unreadable gives no approval, the other still can.
  try {
    if (d.forge.prComments) {
      for (const c of await d.forge.prComments(m.repo, m.pr.number, since)) comments.push(asApproval(c, 'pr'));
    }
  } catch {
    // Unreadable: no approval from there.
  }
  try {
    if (d.tracker?.comments && mayComment(m.item)) {
      const key = await trackerKeyOf(d.store, m.item);
      for (const c of await d.tracker.comments(key, since)) comments.push(asApproval(c, 'issue'));
    }
  } catch {
    // Unreadable: no approval from there.
  }
  const shipIds = await shipMembers(d, comments);
  return mergeApprovalOf({ comments, ownerId: d.config.owner.id, shipIds, headSince: since });
}

/** The commenters (not the owner) the people registry places at Ship now. Unreadable: none. */
async function shipMembers(d: Pick<RiskGateDeps, 'people' | 'config'>, comments: readonly ApprovalComment[]) {
  const out = new Set<number>();
  const ids = new Set(
    comments
      .filter((c) => c.body.trim() === APPROVE_COMMENT)
      .map((c) => c.authorId)
      .filter((id): id is number => id !== null && id !== d.config.owner.id),
  );
  for (const id of ids) {
    try {
      const l = await d.people.levelOf(id);
      if (l.kind === 'level' && l.level === 'ship') out.add(id);
    } catch {
      // Unreadable: not a Ship member.
    }
  }
  return out;
}

const loggedApprovals = new WeakMap<object, Set<string>>();

async function logApproval(
  d: RiskGateDeps,
  run: Run,
  headSha: string,
  risk: EffectiveRisk | null,
  a: MergeApproval,
): Promise<void> {
  const seen = loggedApprovals.get(d.store) ?? new Set<string>();
  loggedApprovals.set(d.store, seen);
  const k = `${run.id}:${headSha}:${a.commentId}`;
  if (seen.has(k)) return;
  seen.add(k);
  try {
    await d.store.appendLog({
      event: 'merge.approval',
      data: {
        headSha,
        risk: risk?.risk ?? null,
        approverId: a.approverId,
        source: a.source,
        commentId: a.commentId,
      },
      ...runRow(run),
      decision: 'ok',
    });
  } catch {
    d.log.warn('autopilot.approval_log_failed', { runId: run.id });
  }
}
