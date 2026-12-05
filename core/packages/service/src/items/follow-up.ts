// AU-2 (docs/poc/plan-autonomy.md §3, §4.5; proposed decision 87): owner comments become follow-up
// items. Once an item has a pull request, an owner's comment on the item's issue or on the pull
// request's conversation is a new request "like a PM asking a developer": a follow-up item in the
// same tracker as a new request for the app would go, its text the masked comment, linked to the
// parent (`item_follow_ups`), with origin `follow-up` for AU-1's rules. Its run starts from the
// parent's pull request head while that is open, else from the default branch (`follow-up-start.ts`).
//
// The lines (§4.5): only a comment whose forge author is the configured owner's ID acts (never a
// login, a bot, or any App, ours included); its text reaches a run only as the follow-up's request
// text, through triage, never as an instruction to the service. R-M3 (b): only a comment whose first
// line starts with `/factory ` (any case) is a follow-up, its request the rest of the comment; a
// "thanks" or any other plain comment is not, and the other `/` commands (`/accept`, `/approve`)
// stay commands. The same on the pull request's conversation. One follow-up per comment, across
// polls and restarts (the claim's primary key). Gated, event and private items are never watched.
// R-M3 (c): a follow-up on an unmerged parent starts from the parent's head, so a person accepts it
// (`review/needs-person.ts`); `followUpWaitsForPerson` says so for the "picked up" comment.
//
// `createFollowUp` is the one function that makes a follow-up item; AU-3's hand-over on an
// exhausted fix budget calls it with `source: 'review'` and the review's ID.
import type { FollowUpSource, ItemComment, Repo, TrackerUpdateStore } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { requestApp } from '../intake/common.js';
import { requestTitle } from '../intake/request.js';
import { recordFollowUp } from '../learn/record.js';
import { trackerKeyOf } from '../review/tracker-merged.js';
import { prOf } from './follow-up-parent.js';
import { serialItems } from './lock.js';
import { mayComment, trackerUpdatesOf } from './updates.js';

export { prOf } from './follow-up-parent.js';

/** The origin AU-1's `autoAccept` rules name for these items (`requesters: [follow-up]`). */
export const FOLLOW_UP_ORIGIN = 'follow-up' as const;
/** A merged parent is watched this long after its last change *(ours)*. */
export const FOLLOW_UP_WATCH_DAYS = 14;
/** At most this many parents are read per poll *(ours)*. */
const WATCH_MAX = 100;
/** The masked comment kept in the follow-up's body, in UTF-16 units (room for the footer). */
const TEXT_MAX = 60_000;
const DAY_MS = 86_400_000;

export type FollowUpDeps = Pick<ServiceContext, 'tracker' | 'store' | 'config' | 'clock' | 'log' | 'mask' | 'factory'>;

export interface FollowUpInput {
  parentWorkItemId: string;
  source: FollowUpSource;
  /** The comment's or review's forge ID: one follow-up per ID and source. */
  sourceId: number;
  /** Untrusted text (the owner's comment, or a review's body): masked here, never logged. */
  text: string;
}

export type FollowUpResult =
  | { made: true; key: string; workItemId: string }
  | { made: false; why: 'not-wired' | 'parent' | 'empty' | 'claimed' | 'unavailable' };

/** Whether AU-2's comment follow-ups are on for an app: `tracker.updates` set, or the app's own tracker. */
export function followUpsOn(d: Pick<ServiceContext, 'config' | 'factory'>, app: string): boolean {
  if (d.config.deploy?.tracker === undefined) return false;
  if (d.config.deploy.tracker.updates !== undefined) return true;
  const config = d.factory.current();
  return config !== null && Object.hasOwn(config.apps, app) && config.apps[app]?.tracker === 'issues';
}

/** R-M3 (b): the command that makes an owner's comment a follow-up: `/factory <request>`. */
export const FOLLOW_UP_COMMAND = '/factory';
const FOLLOW_UP_RE = /^\s*\/factory(?:[ \t]+(.*))?$/i;

/**
 * A plain comment by `by`: written by that forge ID as a person, not empty, not a `/` command
 * (`/accept`, `/approve`, `/factory`). The triage answer poll's predicate (`answers.ts`).
 */
export function plainCommentBy(c: ItemComment, by: number): boolean {
  if (c.author.reason !== 'user' || c.author.forgeId !== by) return false;
  const first = c.body.split('\n').find((l) => l.trim() !== '');
  if (first === undefined) return false;
  return !first.trimStart().startsWith('/');
}

/**
 * R-M3 (b): the request in an owner's follow-up comment, or null. Only a comment by the owner's
 * forge ID whose first non-blank line starts with `/factory` (any case) followed by a space, a tab
 * or the line's end; the request is the rest of that line and every line after it. Empty: null.
 */
export function followUpRequestOf(c: ItemComment, ownerId: number): string | null {
  if (c.author.reason !== 'user' || c.author.forgeId !== ownerId) return null;
  const lines = c.body.split('\n');
  const at = lines.findIndex((l) => l.trim() !== '');
  if (at < 0) return null;
  const m = FOLLOW_UP_RE.exec((lines[at] as string).replace(/\r$/, ''));
  if (!m) return null;
  const rest = [m[1] ?? '', ...lines.slice(at + 1)].join('\n').trim();
  return rest === '' ? null : rest;
}

/** Whether a comment acts as a follow-up (R-M3 (b): `followUpRequestOf` finds a request in it). */
export function actsAsFollowUp(c: ItemComment, ownerId: number): boolean {
  return followUpRequestOf(c, ownerId) !== null;
}

/**
 * Makes one follow-up item (see the header), or answers why not. Idempotent per source and ID: a
 * second call for the same comment answers `claimed`. A tracker that cannot be written gives the
 * claim back (`unavailable`: the next poll tries again); nothing is recorded.
 */
export async function createFollowUp(d: FollowUpDeps, i: FollowUpInput): Promise<FollowUpResult> {
  const port = trackerUpdatesOf(d.store);
  if (!port) return { made: false, why: 'not-wired' };
  const parent = await d.store.getWorkItem(i.parentWorkItemId);
  if (!parent || !mayComment(parent) || !requestApp(d.factory.current(), parent.app).ok) {
    return { made: false, why: 'parent' };
  }
  const masked = d.mask(i.text);
  if (masked.trim() === '') return { made: false, why: 'empty' };
  const now = d.clock.now();
  if (!(await port.claimFollowUp({ source: i.source, sourceId: i.sourceId, parentWorkItemId: parent.id, at: now }))) {
    return { made: false, why: 'claimed' };
  }
  // The requester's opaque ID first: a store failure leaves no orphan issue behind.
  let requester: string;
  try {
    requester = (await d.store.personId(d.config.owner.id)).id;
  } catch (e) {
    await port.releaseFollowUp({ source: i.source, sourceId: i.sourceId }).catch(() => undefined);
    throw e;
  }
  let parentUrl: string | null = null;
  try {
    parentUrl = d.tracker.url(await trackerKeyOf(d.store, parent));
  } catch {
    parentUrl = null;
  }
  const words = masked.length > TEXT_MAX ? masked.slice(0, TEXT_MAX) : masked;
  const title = `Follow-up to ${parent.key}: ${requestTitle(masked)}`;
  const body = `${words}\n\n---\nFollow-up to ${parentUrl ?? parent.key}, made by the factory from the owner's ${
    i.source === 'review' ? 'review' : 'comment'
  }.`;
  return serialItems(d.tracker, async (): Promise<FollowUpResult> => {
    let facts: Awaited<ReturnType<ServiceContext['tracker']['create']>>;
    try {
      facts = await d.tracker.create({ kind: 'request', app: parent.app, title, body });
    } catch {
      d.log.warn('items.follow_up.tracker-unavailable', { key: parent.key });
      await port.releaseFollowUp({ source: i.source, sourceId: i.sourceId }).catch(() => undefined);
      return { made: false, why: 'unavailable' };
    }
    // From here the issue exists: the claim is kept whatever happens (no second issue for it).
    const put = await d.store.putItemRef({
      key: facts.key,
      trackerId: facts.trackerId,
      app: parent.app,
      gated: false,
      eventKind: null,
      requester,
      requesterId: d.config.owner.id,
      // AU-1: an owner's comment made this item: rules that name `follow-up` may accept it.
      requestOrigin: FOLLOW_UP_ORIGIN,
      actor: 'service',
    });
    // The link is the audit record (`item_follow_ups`): no new log event, so the served schemas stay
    // as the default install's (X-1 snapshot); `item.created` logs the item itself.
    await port.setFollowUpItem({ source: i.source, sourceId: i.sourceId, workItemId: put.ref.workItemId });
    d.log.info('items.follow_up.created', { key: put.ref.key, parent: parent.key, source: i.source });
    // AU-17: one lesson per follow-up (the parent's app, route and key; never the comment). Off: nothing.
    await recordFollowUp(d, { parent, source: i.source, sourceId: i.sourceId });
    return { made: true, key: put.ref.key, workItemId: put.ref.workItemId };
  });
}

export interface FollowUpPollReport {
  watched: number;
  made: number;
  unreadable: number;
}

/**
 * One poll (see the header): every watched parent's issue comments and pull request comments since
 * the pull request opened. Off (no store port, AU-2 off for the app): nothing is read.
 */
export async function pollFollowUps(
  d: FollowUpDeps & Pick<ServiceContext, 'forge'> & Partial<Pick<ServiceContext, 'control'>>,
): Promise<FollowUpPollReport> {
  const report: FollowUpPollReport = { watched: 0, made: 0, unreadable: 0 };
  const port: TrackerUpdateStore | null = trackerUpdatesOf(d.store);
  if (!port || d.config.deploy?.tracker === undefined) return report;
  const config = d.factory.current();
  if (!config) return report;
  // Off (no `tracker.updates`, no app tracker): nothing is read (X-1).
  if (
    d.config.deploy.tracker.updates === undefined &&
    !Object.values(config.apps).some((a) => a.tracker === 'issues')
  ) {
    return report;
  }
  // Paused: nothing new starts from a comment; the comments are read again after resume.
  if (d.control && (await d.control.paused())) return report;
  const now = d.clock.now().getTime();
  // Items that may have a pull request (a queued one is a fix run's); each is checked for one below.
  const items = await d.store.listWorkItems({
    states: ['queued', 'running', 'in_review', 'merged'],
    limit: WATCH_MAX * 2,
  });
  for (const item of items) {
    if (report.watched >= WATCH_MAX) break;
    if (!mayComment(item) || !followUpsOn(d, item.app) || !requestApp(config, item.app).ok) continue;
    if (item.state === 'merged' && now - item.updatedAt.getTime() > FOLLOW_UP_WATCH_DAYS * DAY_MS) continue;
    const pr = await prOf(d.store, item);
    if (!pr) continue;
    report.watched += 1;
    const repo: Repo | undefined = config.apps[item.app]?.repo;
    const found: { source: FollowUpSource; c: ItemComment }[] = [];
    if (d.tracker.comments) {
      try {
        for (const c of await d.tracker.comments(await trackerKeyOf(d.store, item), pr.openedAt)) {
          found.push({ source: 'issue', c });
        }
      } catch {
        report.unreadable += 1;
      }
    }
    if (repo && d.forge.prComments) {
      try {
        for (const c of await d.forge.prComments(repo, pr.prNumber, pr.openedAt)) found.push({ source: 'pr', c });
      } catch {
        report.unreadable += 1;
      }
    }
    for (const { source, c } of found) {
      if (c.createdAt.getTime() < pr.openedAt.getTime()) continue;
      // R-M3 (b): `/factory <request>` only; the request (not the command word) is the item's text.
      const text = followUpRequestOf(c, d.config.owner.id);
      if (text === null) continue;
      if (await port.followUpBySource(source, c.id)) continue;
      const r = await createFollowUp(d, { parentWorkItemId: item.id, source, sourceId: c.id, text });
      if (r.made) report.made += 1;
    }
  }
  return report;
}
