// The `session` lane in "Needs you" (v0.2 §3.4): slots, posted review briefs and the reviewer's
// row, merged into the session rows from a `SessionLane` snapshot. Nothing is stored: the slot is
// the snapshot's, and "has a brief" is a `session.review` row with outcome `posted` for the head.
// Rows add no notification (attended lane, "pull, not push"): the Slack notifier skips them.
import type { NeedsYouRow, Repo, SessionLaneCount, Verdict } from '@asf/api';
import type { ServiceContext, SessionLaneSnapshot } from '../context.js';
import { displayLine, prUrl, repoOf } from './common.js';
import { type AppSessionRows, keyFromBranch } from './session-rows.js';

type SessionPrRow = Extract<NeedsYouRow, { kind: 'session-pr' }>;
type SessionReviewRow = Extract<NeedsYouRow, { kind: 'session-review' }>;
type SessionState = SessionPrRow['states'][number];

/** A posted brief's verdict for (item key, pull request, head), or null when that head has none. */
export type BriefLookup = (key: string, prNumber: number, headSha: string) => Verdict | null;

/** A pull request whose head may carry a posted brief. */
export interface BriefCandidate {
  key: string;
  prNumber: number;
  headSha: string;
}

/**
 * A waiting pull request's states: `waiting_slot` takes the place of `in_review` (nothing reviews
 * it yet); a human reviewer's word still stands first, with `waiting_slot` right after it.
 */
export function withWaitingSlot(states: readonly SessionState[]): SessionState[] {
  if (states.includes('waiting_slot')) return [...states];
  const [stand, ...flags] = states;
  if (stand === undefined) return ['waiting_slot'];
  if (stand === 'in_review') return ['waiting_slot', ...flags];
  return [stand, 'waiting_slot', ...flags];
}

export interface LaneRows {
  prs: SessionPrRow[];
  reviews: SessionReviewRow[];
  lane: SessionLaneCount;
}

/**
 * Merges one app's snapshot into its session rows (pure). A ready pull request in the snapshot
 * gains `slot`; a waiting one also `waiting_slot`. A row whose current head has a posted brief
 * gains `reviewBrief` (it stays when the slot is lost: call 3). A `session-review` row exists only
 * for a pull request of an item that holds a slot and whose current head has a posted brief
 * (invariant 19). Overlap (`sharedFiles`) is left exactly as read.
 */
export function laneRows(i: {
  app: string;
  repo: Repo;
  rows: Pick<AppSessionRows, 'prs' | 'heads'>;
  snapshot: SessionLaneSnapshot;
  briefOf: BriefLookup;
}): LaneRows {
  const { snapshot } = i;
  const inLane = new Map(snapshot.prs.map((p) => [p.pr.number, p]));
  const prs = i.rows.prs.map((row): SessionPrRow => {
    const out: SessionPrRow = { ...row, states: [...row.states] };
    const lane = inLane.get(row.prNumber);
    if (lane && !lane.pr.draft && !row.states.includes('draft')) {
      const held = lane.slot === 'held';
      out.slot = { ahead: held ? 0 : Math.max(1, lane.ahead), max: snapshot.max };
      if (!held) out.states = withWaitingSlot(row.states);
    }
    const head = i.rows.heads.get(row.prNumber);
    const verdict = row.key !== null && head !== undefined ? i.briefOf(row.key, row.prNumber, head) : null;
    if (verdict) out.reviewBrief = { verdict, url: row.prUrl };
    return out;
  });

  const reviews: SessionReviewRow[] = [];
  for (const { pr, itemKey, slot } of snapshot.prs) {
    // The snapshot's key is the confirmed head branch `session/<key>` (§3.1); it must agree.
    if (slot !== 'held' || pr.draft || itemKey === null || keyFromBranch(pr.headRef) !== itemKey) continue;
    const verdict = i.briefOf(itemKey, pr.number, pr.headSha);
    if (!verdict) continue;
    const url = prUrl(i.repo, pr.number);
    reviews.push({
      kind: 'session-review',
      id: `session-review:${i.app}:${pr.number}`,
      app: i.app,
      key: itemKey,
      prNumber: pr.number,
      prUrl: url,
      branch: pr.headRef,
      title: displayLine(pr.title),
      headSha: pr.headSha,
      reviewBrief: { verdict, url },
    });
  }
  reviews.sort((a, b) => a.prNumber - b.prNumber);

  return {
    prs,
    reviews,
    lane: { app: i.app, max: snapshot.max, held: snapshot.held, waiting: snapshot.waiting },
  };
}

/** Every head that could show a brief: the rows' heads (drafts included) and the snapshot's. */
export function briefCandidates(rows: Pick<AppSessionRows, 'prs' | 'heads'>, snapshot: SessionLaneSnapshot) {
  const out: BriefCandidate[] = [];
  for (const r of rows.prs) {
    const headSha = rows.heads.get(r.prNumber);
    if (r.key !== null && headSha !== undefined) out.push({ key: r.key, prNumber: r.prNumber, headSha });
  }
  for (const p of snapshot.prs) {
    if (p.itemKey !== null) out.push({ key: p.itemKey, prNumber: p.pr.number, headSha: p.pr.headSha });
  }
  return out;
}

function sameRepo(a: Repo, b: Repo): boolean {
  return `${a.owner}/${a.name}`.toLowerCase() === `${b.owner}/${b.name}`.toLowerCase();
}

const LOG_PAGE = 1000;

/**
 * The posted briefs of the candidates' items, from the run log (`session.review`, outcome
 * `posted`, matched on pull request number and head SHA). An item of another repo has none here:
 * its key on this repo's branch is not its session pull request (§3.1).
 */
export async function postedBriefs(
  ctx: ServiceContext,
  repo: Repo,
  candidates: readonly BriefCandidate[],
): Promise<BriefLookup> {
  const wanted = new Map<string, Set<string>>();
  for (const c of candidates) {
    const set = wanted.get(c.key) ?? new Set<string>();
    set.add(`${c.prNumber}:${c.headSha}`);
    wanted.set(c.key, set);
  }
  const found = new Map<string, Verdict>();
  const config = ctx.factory.current();
  for (const [key, heads] of wanted) {
    const item = await ctx.store.getWorkItemByKey(key);
    const itemRepo = item ? repoOf(config, item.app) : null;
    if (!item || !itemRepo || !sameRepo(itemRepo, repo)) continue;
    let afterId: number | undefined;
    for (;;) {
      const page = await ctx.store.listLog({
        workItemId: item.id,
        limit: LOG_PAGE,
        ...(afterId !== undefined ? { afterId } : {}),
      });
      for (const e of page) {
        if (e.event !== 'session.review' || e.data.outcome !== 'posted' || e.data.verdict === null) continue;
        const at = `${e.data.prNumber}:${e.data.headSha}`;
        if (heads.has(at)) found.set(`${key}:${at}`, e.data.verdict); // the latest row wins
      }
      const last = page.at(-1);
      if (page.length < LOG_PAGE || !last) break;
      afterId = last.id;
    }
  }
  return (key, prNumber, headSha) => found.get(`${key}:${prNumber}:${headSha}`) ?? null;
}
