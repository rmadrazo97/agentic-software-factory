// AU-2, the owner's call for non-engineers (2026-12-05): a designer or a business person files a
// request in plain words; triage's draft often has open questions. The "picked up" status comment
// lists them (`updates.ts`); this poll reads the item's issue for the answer and re-triages the item
// with it (`retriageWithAnswer`), so the brief's next version is drafted from the request and the
// answer together.
//
// The lines (plan-autonomy §4.5): a comment acts only when its forge author is the owner, or the
// item's requester while a registered member of the factory (`people.levelOf`); never a login, a bot
// or any App (ours included), never a `/` command (AU-1's). Its masked text reaches triage only as
// data appended to the request, never as an instruction to the service. One re-triage per comment:
// each acting comment is claimed (`tracker_updates`, kind `answer`) before the step; a step that
// does not start (paused month, redactor down) gives the claims back. On only while
// `DeployConfig.tracker.updates` is set (the questions are posted only then); off, nothing is read.
import { type ItemComment, isUnsafeForTerminal, type WorkItem } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { requestApp } from '../intake/common.js';
import { isTrackerItem } from '../intake/raised.js';
import { retriageWithAnswer } from '../intake/triage.js';
import { trackerKeyOf } from '../review/tracker-merged.js';
import { plainCommentBy } from './follow-up.js';
import { mayComment, trackerUpdatesOf } from './updates.js';

/** At most this many triaged items are read per poll *(ours)*. */
const WATCH_MAX = 100;
/** The answer appended to the request, in UTF-16 units *(ours)*. */
const ANSWER_MAX = 4_000;

export interface AnswerPollReport {
  watched: number;
  retriaged: number;
  unreadable: number;
}

/**
 * Whether a comment acts as an answer: written by the owner, or by the item's requester who is a
 * registered member; not empty, not a `/` command. `requesterId` null: the owner only.
 */
export async function actsAsAnswer(
  d: Pick<ServiceContext, 'config' | 'people'>,
  c: ItemComment,
  requesterId: number | null,
): Promise<boolean> {
  if (c.author.reason !== 'user') return false;
  const by = c.author.forgeId;
  if (by !== d.config.owner.id) {
    if (requesterId === null || by !== requesterId) return false;
    const level = await d.people.levelOf(by).catch(() => null);
    if (level?.kind !== 'level') return false;
  }
  // The rest: not empty, not a `/` command (R-M3: the follow-up predicate now asks for `/factory`).
  return plainCommentBy({ ...c, author: { forgeId: by, reason: 'user' } }, by);
}

/** The requester's forge ID: the item's, or (a polled item before accept) the issue's author's. */
async function requesterOf(ctx: ServiceContext, item: WorkItem, key: string): Promise<number | null> {
  if (item.requesterId !== null) return item.requesterId;
  try {
    const a = await ctx.tracker.authorOf(key);
    return a.reason === 'user' ? a.forgeId : null;
  } catch {
    return null;
  }
}

/** One poll (see the header): at most one re-triage. */
export async function pollTriageAnswers(ctx: ServiceContext): Promise<AnswerPollReport> {
  const report: AnswerPollReport = { watched: 0, retriaged: 0, unreadable: 0 };
  const port = trackerUpdatesOf(ctx.store);
  if (!port || ctx.config.deploy?.tracker?.updates === undefined || !ctx.tracker.comments) return report;
  const config = ctx.factory.current();
  if (!config || (await ctx.control.paused())) return report;
  const items = await ctx.store.listWorkItems({ states: ['triaged'], limit: WATCH_MAX });
  for (const item of items) {
    if (!mayComment(item) || !isTrackerItem(item) || !requestApp(config, item.app).ok) continue;
    const brief = await ctx.store.getLatestBrief(item.id);
    if (brief?.status !== 'draft' || brief.redactedAt || brief.body.questions.length === 0) continue;
    const rows = await ctx.store.listLog({ workItemId: item.id, limit: 500 });
    const drafted = rows.find((r) => r.event === 'brief.drafted' && r.data.version === brief.version);
    if (!drafted) continue;
    report.watched += 1;
    const key = await trackerKeyOf(ctx.store, item);
    let comments: ItemComment[];
    try {
      comments = await ctx.tracker.comments(key, drafted.at);
    } catch {
      report.unreadable += 1;
      continue;
    }
    const requesterId = await requesterOf(ctx, item, key);
    const claimed: ItemComment[] = [];
    for (const c of comments) {
      if (c.createdAt.getTime() < drafted.at.getTime() || !(await actsAsAnswer(ctx, c, requesterId))) continue;
      if (await port.claimUpdate({ workItemId: item.id, kind: 'answer', ref: `c-${c.id}`, at: ctx.clock.now() })) {
        claimed.push(c);
      }
    }
    if (claimed.length === 0) continue;
    const release = async (): Promise<void> => {
      for (const c of claimed) {
        await port.releaseUpdate({ workItemId: item.id, kind: 'answer', ref: `c-${c.id}` }).catch(() => undefined);
      }
    };
    const masked = claimed.map((c) => ctx.mask(c.body).trim()).join('\n\n');
    const answer = masked.length > ANSWER_MAX ? masked.slice(0, ANSWER_MAX) : masked;
    // Hidden text never reaches triage; the claims are kept (the same comment is never read again).
    if ([...answer].some((ch) => isUnsafeForTerminal(ch.codePointAt(0) ?? 0))) {
      ctx.log.warn('items.answer.hidden-text', { key: item.key });
      continue;
    }
    let ran: Awaited<ReturnType<typeof retriageWithAnswer>>;
    try {
      ran = await retriageWithAnswer(ctx, item, answer);
    } catch (e) {
      await release();
      throw e;
    }
    if (ran !== 'ran') {
      await release();
      continue;
    }
    report.retriaged += 1;
    ctx.log.info('items.answer.retriaged', { key: item.key, comments: claimed.length });
    return report;
  }
  return report;
}
