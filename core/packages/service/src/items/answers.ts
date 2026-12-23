// AU-2, the owner's call for non-engineers (2026-12-05): a designer or a business person files a
// request in plain words; triage's draft often has open questions. The "picked up" status comment
// lists them (`updates.ts`); this poll reads the item's issue for the answer and re-triages the item
// with it (`retriageWithAnswer`), so the brief's next version is drafted from the request and the
// answer together.
//
// The lines (plan-autonomy §4.5): a comment acts only when its forge author is the owner, or the
// item's requester while a registered member of the factory (`people.levelOf`); never a login, a bot
// or any App (ours included), never a `/` command (AU-1's). With `access.fromGitHub` on, either acts
// only while their GitHub role on the item's app's repository allows `answer` (SW-3). A comment's
// masked text reaches triage only as data appended to the request, never as an instruction to the
// service. One re-triage per comment:
// each acting comment is claimed (`tracker_updates`, kind `answer`) before the step; a step that
// does not start (paused month, redactor down) gives the claims back. On only while
// `DeployConfig.tracker.updates` is set (the questions are posted only then); off, nothing is read.
//
// Issue #63: the re-triage gets every answered round, not only the newest answer: each runless
// draft's questions (oldest first) with the acting comments posted between that draft and the next
// (`answerRounds`; the last earlier draft takes every earlier answer after it). Once a new answer
// is claimed, the comments are read again from the first draft on; nothing new is stored. An
// earlier answer is any acting comment not claimed now. One with hidden text stays out, as it did
// when it was claimed.
//
// Issue #69: a draft past the question backstop (`QUESTION_ROUNDS_BACKSTOP` answered rounds before
// it) is not watched: its questions are a person's (`updates.ts`), so the rounds stop there.
import { type ItemComment, isUnsafeForTerminal, type RunLogEntry, type WorkItem } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { requestApp } from '../intake/common.js';
import { type AppStanding, rolesOn, standingOnApp } from '../intake/decision-role.js';
import { isTrackerItem } from '../intake/raised.js';
import { type AnswerRound, pastQuestionBackstop, retriageWithAnswer } from '../intake/triage.js';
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

/** The roles read for one item in one poll, by forge ID: each author's is read once. */
export type AnswerRoles = Map<number, AppStanding>;

/**
 * Whether a comment acts as an answer: written by the owner, or by the item's requester who is a
 * registered member; not empty, not a `/` command. `requesterId` null: the owner only. With
 * `access.fromGitHub` on (SW-3), that person's role on `app`'s repository, read live once per item and
 * poll (`roles`), must meet the table's need for `answer`. `unreadable`: GitHub could not say; the
 * caller leaves the whole item for the next poll, so no answer is taken without another.
 */
export async function actsAsAnswer(
  d: Pick<ServiceContext, 'config' | 'people' | 'factory' | 'forge' | 'log'>,
  c: ItemComment,
  requesterId: number | null,
  app: string,
  roles: AnswerRoles = new Map(),
): Promise<boolean | 'unreadable'> {
  if (c.author.reason !== 'user') return false;
  const by = c.author.forgeId;
  if (by !== d.config.owner.id && (requesterId === null || by !== requesterId)) return false;
  // The rest: not empty, not a `/` command (R-M3: the follow-up predicate now asks for `/factory`).
  const plain = plainCommentBy({ ...c, author: { forgeId: by, reason: 'user' } }, by);
  if (rolesOn(d)) {
    if (!plain) return false;
    const s = roles.get(by) ?? (await standingOnApp(d, 'answer', by, app));
    roles.set(by, s);
    if (!s.ok) return s.why === 'level-unreadable' ? 'unreadable' : false;
  } else if (by !== d.config.owner.id) {
    const level = await d.people.levelOf(by).catch(() => null);
    if (level?.kind !== 'level') return false;
  }
  return plain;
}

/**
 * The requester's forge ID: the item's, or (a polled item before accept) the issue's author's. An
 * author that could not be read is nobody; with `access.fromGitHub` on it is `unreadable`, as a role is.
 */
async function requesterOf(ctx: ServiceContext, item: WorkItem, key: string): Promise<number | null | 'unreadable'> {
  if (item.requesterId !== null) return item.requesterId;
  const unread = rolesOn(ctx) ? 'unreadable' : null;
  try {
    const a = await ctx.tracker.authorOf(key);
    if (a.reason === 'unavailable') return unread;
    return a.reason === 'user' ? a.forgeId : null;
  } catch {
    return unread;
  }
}

/** A runless draft of the item: when it was drafted and its open questions. */
export interface DraftRound {
  at: Date;
  questions: readonly string[];
}

/**
 * Issue #63: the answered rounds, oldest first. Pure. Each draft with questions is a round; its
 * answer is the acting comments' masked texts (already capped and checked) posted at or after it and
 * before the next draft. A draft no comment answers is left out (its questions are not settled).
 */
export function answerRounds(
  drafts: readonly DraftRound[],
  answers: readonly { createdAt: Date; text: string }[],
): AnswerRound[] {
  const sorted = [...drafts].sort((a, b) => a.at.getTime() - b.at.getTime());
  const rounds: AnswerRound[] = [];
  sorted.forEach((d, i) => {
    if (d.questions.length === 0) return;
    const until = sorted[i + 1]?.at.getTime() ?? Number.POSITIVE_INFINITY;
    const said = [...answers]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .filter((a) => a.createdAt.getTime() >= d.at.getTime() && a.createdAt.getTime() < until)
      .map((a) => a.text)
      .filter((t) => t.length > 0);
    if (said.length > 0) rounds.push({ questions: d.questions, answer: said.join('\n\n') });
  });
  return rounds;
}

/** An answer's masked text, capped; null when it holds hidden text (it never reaches triage). */
function answerText(ctx: ServiceContext, bodies: readonly string[]): string | null {
  const masked = bodies.map((b) => ctx.mask(b).trim()).join('\n\n');
  const answer = masked.length > ANSWER_MAX ? masked.slice(0, ANSWER_MAX) : masked;
  return [...answer].some((ch) => isUnsafeForTerminal(ch.codePointAt(0) ?? 0)) ? null : answer;
}

/** Issue #63: the item's runless drafts, oldest first (a redacted or unreadable one has no questions). */
async function draftsOf(ctx: ServiceContext, rows: readonly RunLogEntry[]): Promise<DraftRound[]> {
  const drafts: DraftRound[] = [];
  for (const r of rows) {
    if (r.event !== 'brief.drafted' || r.runId !== null || typeof r.data.briefId !== 'string') continue;
    const b = await ctx.store.getBrief(r.data.briefId).catch(() => null);
    drafts.push({ at: r.at, questions: b && !b.redactedAt ? b.body.questions : [] });
  }
  return drafts.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** The comments that act as answers, or `unreadable` when one author's role could not be read. */
async function actingOf(
  ctx: ServiceContext,
  item: WorkItem,
  requesterId: number | null,
  roles: AnswerRoles,
  comments: readonly ItemComment[],
): Promise<ItemComment[] | 'unreadable'> {
  const acting: ItemComment[] = [];
  for (const c of comments) {
    const acts = await actsAsAnswer(ctx, c, requesterId, item.app, roles);
    if (acts === 'unreadable') return 'unreadable';
    if (acts) acting.push(c);
  }
  return acting;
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
    // Issue #69: past the backstop the questions were not posted and a person has the item: no
    // answer is read for it, so no comment re-triages it again.
    if (pastQuestionBackstop(rows, brief.version)) continue;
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
    if (requesterId === 'unreadable') {
      report.unreadable += 1;
      continue;
    }
    // Every comment is judged before any is claimed: with one author unreadable, the item waits whole.
    const roles: AnswerRoles = new Map();
    const acting = await actingOf(
      ctx,
      item,
      requesterId,
      roles,
      comments.filter((c) => c.createdAt.getTime() >= drafted.at.getTime()),
    );
    if (acting === 'unreadable') {
      report.unreadable += 1;
      continue;
    }
    const claimed: ItemComment[] = [];
    for (const c of acting) {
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
    const answer = answerText(
      ctx,
      claimed.map((c) => c.body),
    );
    // Hidden text never reaches triage; the claims are kept (the same comment is never read again).
    if (answer === null) {
      ctx.log.warn('items.answer.hidden-text', { key: item.key });
      continue;
    }
    // Issue #63: the earlier rounds. Only once something is claimed, a second read from the first
    // draft on (the claiming read above stays as narrow as before: a page from the current draft).
    // An earlier answer: any acting comment not claimed now (posted before this draft, or claimed
    // by an earlier round; the forge's and the service's clocks may differ). Never claimed again.
    const drafts = await draftsOf(ctx, rows);
    const before = drafts.filter((d) => d.at.getTime() < drafted.at.getTime());
    const earlier: { createdAt: Date; text: string }[] = [];
    if (before.length > 0) {
      const since = before[0]?.at ?? drafted.at;
      let all: ItemComment[];
      try {
        all = await ctx.tracker.comments(key, since);
      } catch {
        await release();
        report.unreadable += 1;
        continue;
      }
      const now = new Set(claimed.map((c) => c.id));
      const said = all.filter((c) => !now.has(c.id) && c.createdAt.getTime() >= since.getTime());
      const acted = await actingOf(ctx, item, requesterId, roles, said);
      if (acted === 'unreadable') {
        await release();
        report.unreadable += 1;
        continue;
      }
      for (const c of acted) {
        const text = answerText(ctx, [c.body]);
        if (text !== null) earlier.push({ createdAt: c.createdAt, text });
      }
    }
    // The current draft's round is always the last, answered by the claimed comments.
    const rounds = [...answerRounds(before, earlier), { questions: brief.body.questions, answer }];
    let ran: Awaited<ReturnType<typeof retriageWithAnswer>>;
    try {
      ran = await retriageWithAnswer(ctx, item, rounds);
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
