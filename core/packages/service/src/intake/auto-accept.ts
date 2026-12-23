// AU-1 (docs/poc/plan-autonomy.md §3, §4; issue #20; proposed decision 86): the service accepts a
// draft brief on the owner's behalf in two cases, both switched on only in the control repo's local
// policy (an always-human path, §4.1), and both off while it is absent (today's behaviour):
//
// - A standing rule (`policy.autoAccept`) matches the draft (`autoAcceptRuleFor`): the app, the
//   route, who asked (`work_items.requester_kind`) and the rule's expiry. The exclusions of §4.3 are
//   checked first: onboarding, Program, private items, open questions, apps below level 2, cross-app
//   items, expired rules, non-owner authors, event items, unchecked raises, Propose-level members.
//   A rule may name team members by level (`level:ship`, `level:build`): the poll records the
//   level the people registry gives the issue's author, and it is read again before the accept.
// - `policy.acceptFromTracker`: an `/accept` comment or `factory:accept` label on the item's issue,
//   made by the configured owner's forge account (its ID, as the forge records it; R-L: a renamed
//   login still acts and is logged `owner.login-mismatch`, a login alone never acts) or by a
//   person the people registry allows to accept now (Build or Ship, by forge ID; the App's own acts
//   carry no actor), at or after the draft was written. Text never acts (§4.5).
//
// With `access.fromGitHub` on (SW-3), a person's level is not read from the control repository: who
// may accept is `decisionRole`'s answer (the item's app's repository, the table's need for `accept`;
// an item with no requester, every polled issue before its accept included, is the owner's), and the
// level a rule names is the one the requester's role on that repository stands for (`levelOfRole`).
//
// Either way the accept is the one `handleAccept` makes without the forge session: the same store
// call, the same run fields and hand-over, the same refusals (the app must still take requests,
// its repo must be in the linked account, the owner must hold an accepting level), with
// `brief.accepted.via` `rule` (and the rule's index and control commit) or `tracker` (§4.7). Only a
// first accept (`triaged`): a waiting run's changed criteria still need the owner.
//
// Issue #42: an allowed person's `/accept` refused for a reason they can act on (open questions,
// not announced yet, onboarding, Program, cross-app, network sources) gets one plain-line reply on
// the issue with the next step, once per brief version and reason (`replyToRefusedAccept`).
// GH-121 spec 2: a draft with network sources is never accepted from the tracker, whose comments do
// not show the sources: `factory accept` and the accept page do.
import {
  type AcceptRuleRef,
  type AutoAcceptDecision,
  type Brief,
  // AU-16
  type BriefKind,
  type EffectiveConfig,
  effectiveRisk,
  factoryBranch,
  isAcceptableRoute,
  levelAtLeast,
  matchAutoAcceptRule,
  originLevel,
  type RequestOrigin,
  type RiskLevel,
  type Run,
  type RunLogEntry,
  StoreConflictError,
  type TrackerAcceptSignal,
  type WorkItem,
} from '@asf/api';
import { TrackerError } from '@asf/seams';
import { inLinkedAccount } from '../account.js';
import type { ServiceContext } from '../context.js';
import { trackerUpdatesOf } from '../items/updates-port.js';
import { isReviewFollowUp, startsFromHead } from '../review/needs-person.js';
import { trackerKeyOf } from '../review/tracker-merged.js';
import { newRunFields, resolveStart, unshownField } from './accept.js';
import { requestApp } from './common.js';
import { decisionRole, rolesOn, standingOnApp } from './decision-role.js';
import { isAgentItem, isEventItem, isTrackerItem, isUnacceptedAgentItem, isUnacceptedGatedItem } from './raised.js';

/**
 * The item's request origin: the recorded one, else what its kind says (a raised item is `raised`,
 * an event item `other`), else null (recorded before AU-1: no rule accepts it).
 */
export function requestOriginOf(
  item: Pick<WorkItem, 'requestOrigin' | 'origin' | 'eventKind' | 'gated'>,
): RequestOrigin | null {
  if (item.eventKind != null || item.gated === true) return 'other';
  if (item.requestOrigin != null) return item.requestOrigin;
  if (isAgentItem(item)) return 'raised';
  return null;
}

/** What `autoAcceptRuleFor` reads: the draft, its item, the applied config and the time. */
export interface AutoAcceptRuleInput {
  brief: Pick<Brief, 'body'>;
  item: Pick<WorkItem, 'app' | 'requestOrigin' | 'origin' | 'eventKind' | 'gated' | 'raise' | 'parentId'>;
  config: Pick<EffectiveConfig, 'policy' | 'lane'> | null;
  now: Date;
}

/**
 * The standing rule that accepts this draft, with its index in `policy.autoAccept`, or why none
 * does. Pure: the same answer `factory explain` gives for the same facts (`matchAutoAcceptRule`).
 * The interface agents B and C call (plan-autonomy AU-2, AU-5).
 */
export function autoAcceptRuleFor(i: AutoAcceptRuleInput): AutoAcceptDecision {
  const { brief, item, config } = i;
  if (!config) return { refused: 'no-rules' };
  const origin = requestOriginOf(item);
  const gate = Object.hasOwn(config.policy.apps, item.app) ? config.policy.apps[item.app] : undefined;
  return matchAutoAcceptRule(
    {
      app: item.app,
      route: brief.body.route,
      questions: brief.body.questions.length,
      crossApp: brief.body.crossApp !== undefined,
      // GH-121 spec 2: a draft listing network sources needs a person's accept.
      network: brief.body.network !== undefined,
      // V1 plan, item 7: so does an undo.
      undo: brief.body.undo !== undefined,
      assumptions: brief.body.assumptions !== undefined,
      origin,
      private: item.raise?.private === true,
      gated: item.gated === true,
      event: item.eventKind != null,
      evidence: item.raise?.evidence ?? null,
      programChild: item.parentId !== null && origin !== 'follow-up',
      // A level-1 app (`untested`) takes requests, but no rule accepts its briefs.
      appTakesRequests:
        gate?.triggers.includes('request') === true &&
        config.lane.triggers.includes('request') &&
        gate.untested !== true,
      // AU-16: the brief's kind and effective risk (the model's, raised by the service's floor).
      ...briefRiskFacts(brief.body, config.policy, item.app),
    },
    config.policy.autoAccept,
    i.now,
  );
}

// ---- AU-16 ----
/** A brief's kind and effective risk for a rule's `kinds` and `maxRisk` (null: unclassified). */
export function briefRiskFacts(
  body: Brief['body'],
  policy: Pick<EffectiveConfig['policy'], 'areas'>,
  app: string,
): { kind: BriefKind | null; risk: RiskLevel | null } {
  const r = effectiveRisk(body, { areas: policy.areas, app });
  return { kind: r.kind, risk: r.risk };
}
// ---- end AU-16 ----

/** Why a tracker signal does not accept (fixed codes, logged; never the signal's text). */
export type TrackerAcceptRefusal =
  | 'off'
  | 'not-tracker-item'
  | 'unaccepted-gated'
  | 'unaccepted-agent'
  | 'event'
  | 'onboarding'
  | 'program'
  | 'cross-app'
  // GH-121 spec 2: the draft lists network sources; the issue comment does not show them, so the
  // owner accepts where they are shown (`factory accept`, the accept page).
  | 'network'
  // V1 plan, item 7: accepted on the CLI, where the person was shown what goes away.
  | 'undo'
  // The issue does not show what the plan took for granted.
  | 'assumptions'
  // An onboarding's colour and related apps (an onboarding is refused as `onboarding` first).
  | 'onboardApp'
  | 'questions'
  | 'private'
  // AU fixes S-L3: status comments are on and this draft version was not announced on the issue yet.
  | 'not-announced'
  | 'no-owner-signal';

/**
 * Whether a signal on the issue accepts this draft. Pure. A person reads the brief on the issue
 * (AU-2's status comment) or the CLI and answers there; an item whose brief only the CLI shows (an
 * unaccepted raised or gated item, inv-41, inv-71) is accepted on the CLI only. Only a signal at or
 * after the draft (the forge's whole seconds) acts, by the configured owner's forge ID (R-L: the ID
 * alone; a different login is flagged `loginMismatch`), or by a forge ID in `accepters` (the
 * caller's `people.authorize(id, 'accept')` said yes just now).
 */
export function trackerAcceptFor(i: {
  brief: Pick<Brief, 'body' | 'createdAt'>;
  item: Pick<WorkItem, 'trackerId' | 'gated' | 'requesterId' | 'origin' | 'eventKind' | 'raise'>;
  config: Pick<EffectiveConfig, 'policy'> | null;
  owner: { id: number; login: string };
  signals: readonly TrackerAcceptSignal[];
  /** Team members allowed to accept (Build or Ship), by forge ID. Absent: the owner only. */
  accepters?: ReadonlySet<number>;
  /**
   * AU fixes S-L3: when this draft version's "picked up" status comment was posted on the issue
   * (`tracker.updates` on): only a signal at or after it accepts, so a signal meant for an earlier
   * version (announced before a re-triage) never accepts a newer one. Null: status comments are on
   * and this version was not announced yet (refused, `not-announced`). Absent: status comments are
   * off (the draft's own time binds, as before).
   */
  announcedAt?: Date | null;
}): { ok: true; signal: TrackerAcceptSignal; loginMismatch?: true } | { ok: false; refused: TrackerAcceptRefusal } {
  const { brief, item } = i;
  if (i.config?.policy.acceptFromTracker !== true) return { ok: false, refused: 'off' };
  if (!isTrackerItem(item)) return { ok: false, refused: 'not-tracker-item' };
  if (isEventItem(item)) return { ok: false, refused: 'event' };
  if (isUnacceptedGatedItem(item)) return { ok: false, refused: 'unaccepted-gated' };
  if (isUnacceptedAgentItem(item)) return { ok: false, refused: 'unaccepted-agent' };
  if (item.raise?.private === true) return { ok: false, refused: 'private' };
  if (brief.body.route === 'onboard') return { ok: false, refused: 'onboarding' };
  if (brief.body.route === 'program') return { ok: false, refused: 'program' };
  if (brief.body.crossApp !== undefined) return { ok: false, refused: 'cross-app' };
  const unshown = unshownField('issue', brief.body);
  if (unshown) return { ok: false, refused: unshown };
  if (brief.body.questions.length > 0) return { ok: false, refused: 'questions' };
  if (i.announcedAt === null) return { ok: false, refused: 'not-announced' };
  // SW-3: with `access.fromGitHub` on, the accept is recorded as the owner's when they signalled too.
  const signal = allowedSignal({ ...i, ownerFirst: i.config.policy.access?.fromGitHub === true });
  if (!signal) return { ok: false, refused: 'no-owner-signal' };
  return ownerLoginMismatch(signal, i.owner) ? { ok: true, signal, loginMismatch: true } : { ok: true, signal };
}

/**
 * The first signal on the issue by the owner's forge ID or a forge ID in `accepters`, at or after
 * the draft (and its announcement, when known), in the forge's whole seconds; undefined when none.
 * Pure: `trackerAcceptFor`'s signal rule, also read for a refused draft (issue #42: its reply).
 * `ownerFirst`: the owner's first such signal, when there is one, before anyone else's earlier one.
 */
export function allowedSignal(i: {
  brief: Pick<Brief, 'createdAt'>;
  owner: { id: number };
  signals: readonly TrackerAcceptSignal[];
  accepters?: ReadonlySet<number>;
  announcedAt?: Date | null;
  ownerFirst?: boolean;
}): TrackerAcceptSignal | undefined {
  const drafted = i.brief.createdAt ? i.brief.createdAt.getTime() : null;
  // AU fixes S-L3: the later of the draft and its announcement on the issue.
  const bound = drafted !== null && i.announcedAt ? Math.max(drafted, i.announcedAt.getTime()) : drafted;
  const since = bound !== null ? Math.floor(bound / 1000) * 1000 : null;
  // R-L (owner rename): the forge ID is authoritative; a login that differs from the configured one
  // still accepts (the caller warns `owner.login-mismatch`). A login alone never acts.
  const allowed = i.signals.filter(
    (s) =>
      since !== null &&
      s.at.getTime() >= since &&
      s.actorId !== null &&
      (s.actorId === i.owner.id || i.accepters?.has(s.actorId) === true),
  );
  return (i.ownerFirst ? allowed.find((s) => s.actorId === i.owner.id) : undefined) ?? allowed[0];
}

// ---- issue #42: a refused `/accept` gets one reply ----
/**
 * The reply to an allowed person's `/accept` (or `factory:accept` label) that the service refused
 * for a reason they can act on (open questions, not announced yet, onboarding, Program, cross-app,
 * network sources, undo, assumptions): why and the next step, in fixed words on one line (no brief or issue text);
 * null for a refusal that gets none. `answersHere`: answer comments on the issue re-triage
 * (`tracker.updates` on). An `/accept` counts only after the plan it accepts is posted, so the
 * answered plan is waited for.
 */
export function acceptRefusalReply(refused: TrackerAcceptRefusal, key: string, answersHere: boolean): string | null {
  switch (refused) {
    case 'questions':
      // Brief mode may keep the questions off a public issue (S-L2): `factory status` always shows them.
      return answersHere
        ? `This has open questions (read them with \`factory status ${key}\`): the owner or the requester answers them in a comment, then \`/accept\` once the updated plan is posted here.`
        : `This has open questions: read them with \`factory status ${key}\`, then accept it with \`factory accept ${key}\`.`;
    case 'not-announced':
      return `This version of the plan is not posted on this issue yet: accept it with \`factory accept ${key}\`, or \`/accept\` again once it is posted here.`;
    case 'onboarding':
      return `An onboarding request is not accepted with \`/accept\`: accept it with \`factory accept ${key}\`.`;
    case 'program':
      return `A program (work split into several requests) is not accepted with \`/accept\`: accept it with \`factory accept ${key}\`.`;
    case 'cross-app':
      return 'This changes more than one app, which the factory does not take as one request: open one issue per app instead.';
    case 'network':
      return `This plan reads from outside the app (network sources), which this issue does not show: accept it with \`factory accept ${key}\` or on the accept page, which list the sources.`;
    case 'undo':
      return `An undo is not accepted with \`/accept\`: accept it with \`factory accept ${key}\`.`;
    case 'assumptions':
      return `This plan makes assumptions, which this issue does not show: read and accept it with \`factory accept ${key}\`.`;
    default:
      return null;
  }
}

/** The claim ref of a refusal's reply: once per brief version and reason (`reply-`: not a status). */
export function acceptReplyRef(version: number, refused: TrackerAcceptRefusal): string {
  return `reply-accept:v${version}:${refused}`;
}

/** A refused draft's issue is read for an `/accept` at most this often at first *(ours)*. */
export const REFUSED_LOOK_MS = 10 * 60_000;
/** ...and never less often than this, however old the draft *(ours)*. */
export const REFUSED_LOOK_MAX_MS = 60 * 60_000;
/** Refused drafts whose issue is read per tick, at most *(ours)*; the rest wait for the next. */
export const REFUSED_READS_PER_TICK = 5;
/** Posts of one reply tried, at most, before it is given up (the claim kept) *(ours)*. */
export const REPLY_TRIES = 3;
/** Back-off entries kept per store, at most *(ours)*; the oldest go first (only a later look). */
const REFUSED_LOOKS_MAX = 1000;

/**
 * How long after one look a refused draft's issue is read again: `REFUSED_LOOK_MS`, growing with
 * the draft's age (a sixth of it), at most `REFUSED_LOOK_MAX_MS`. Pure.
 */
export function refusedLookInterval(draftAgeMs: number): number {
  return Math.min(REFUSED_LOOK_MAX_MS, Math.max(REFUSED_LOOK_MS, Math.floor(draftAgeMs / 6)));
}

/** Tracker failures a retry does not cure: the reply is given up (its claim kept). */
const LASTING_TRACKER_ERRORS: ReadonlySet<string> = new Set(['not-found', 'bad-token', 'bad-input', 'bad-key']);

/** Per store, this process's reply state, by `key:version:reason`. */
interface ReplyState {
  /** Replied, given up, or claimed already: never looked for again. */
  done: Set<string>;
  /** When the issue may be read again (back-off). */
  next: Map<string, number>;
  /** Failed posts so far. */
  failures: Map<string, number>;
}
const replyStates = new WeakMap<object, ReplyState>();

function replyStateOf(ctx: ServiceContext): ReplyState {
  let s = replyStates.get(ctx.store);
  if (!s) {
    s = { done: new Set(), next: new Map(), failures: new Map() };
    replyStates.set(ctx.store, s);
  }
  return s;
}

function noteNextLook(s: ReplyState, once: string, at: number): void {
  s.next.delete(once);
  s.next.set(once, at);
  for (const k of s.next.keys()) {
    if (s.next.size <= REFUSED_LOOKS_MAX) break;
    s.next.delete(k);
  }
}

/** One tick's budget of refused-draft issue reads (`REFUSED_READS_PER_TICK`). */
export interface RefusedReadBudget {
  reads: number;
}

/**
 * Issue #42: an allowed person's `/accept` on a draft `trackerAcceptFor` refused for a reason they
 * can act on gets one reply on the issue: `acceptRefusalReply`, logged `intake.tracker-accept.refused`
 * (key and rule). Only a signal at or after the draft (and its announcement) counts, as for an
 * accept. Once per brief version and reason: claimed in `tracker_updates` (ref `acceptReplyRef`)
 * when the store has the port, else once per process; a claimed reply is never looked for again.
 *
 * Forge load: a gated item (§4.6) or a tracker without comments is never read (logged once,
 * `intake.tracker-accept.refused-no-reply`). Otherwise the issue is read at most every
 * `refusedLookInterval` per draft version and reason, and at most `budget.reads` per tick.
 * Never throws. A failed post gives the claim back and is tried again at the next look, up to
 * `REPLY_TRIES` times; a lasting failure (not found, refused) or the last try keeps the claim
 * (given up, logged once).
 */
async function replyToRefusedAccept(
  ctx: ServiceContext,
  item: WorkItem,
  brief: Brief,
  refused: TrackerAcceptRefusal,
  announcedAt: Date | null | undefined,
  budget: RefusedReadBudget,
): Promise<void> {
  const text = acceptRefusalReply(refused, item.key, ctx.config.deploy?.tracker?.updates !== undefined);
  if (text === null) return;
  // Never a comment on a gated item's issue (private and event items are refused before these
  // reasons), nor on a tracker without comments: nothing to post, so the issue is not read.
  const comment = item.gated === true ? undefined : ctx.tracker.comment;
  if (!comment) {
    logOnce(ctx, item.key, brief.version, 'intake.tracker-accept.refused-no-reply', {
      rule: refused,
      why: item.gated === true ? 'gated' : 'no-comments',
    });
    return;
  }
  const s = replyStateOf(ctx);
  const once = `${item.key}:${brief.version}:${refused}`;
  if (s.done.has(once)) return;
  const now = ctx.clock.now().getTime();
  if ((s.next.get(once) ?? Number.NEGATIVE_INFINITY) > now) return;
  const port = trackerUpdatesOf(ctx.store);
  const claim = { workItemId: item.id, kind: 'needs-you' as const, ref: acceptReplyRef(brief.version, refused) };
  if (port) {
    const at = await port.updateClaimedAt(claim).catch(() => null);
    if (at !== null) {
      s.done.add(once);
      s.next.delete(once);
      return;
    }
  }
  if (budget.reads <= 0) return;
  budget.reads -= 1;
  const drafted = brief.createdAt ? brief.createdAt.getTime() : now;
  noteNextLook(s, once, now + refusedLookInterval(now - drafted));
  let signals: TrackerAcceptSignal[];
  try {
    signals = await (ctx.tracker.acceptSignals as (k: string) => Promise<TrackerAcceptSignal[]>).call(
      ctx.tracker,
      item.key,
    );
  } catch {
    ctx.log.warn('intake.tracker-accept.unavailable', { key: item.key });
    return;
  }
  const accepters = await trackerAccepters(ctx, item, signals);
  if (!allowedSignal({ brief, owner: ctx.config.owner, signals, accepters, announcedAt })) return;
  logOnce(ctx, item.key, brief.version, 'intake.tracker-accept.refused', { rule: refused });
  if (port && !(await port.claimUpdate({ ...claim, at: ctx.clock.now() }).catch(() => false))) return;
  try {
    await comment.call(ctx.tracker, await trackerKeyOf(ctx.store, item), text);
    s.done.add(once);
    s.next.delete(once);
    s.failures.delete(once);
  } catch (e) {
    const tries = (s.failures.get(once) ?? 0) + 1;
    s.failures.set(once, tries);
    const code = e instanceof TrackerError ? e.code : 'unknown';
    if (tries >= REPLY_TRIES || LASTING_TRACKER_ERRORS.has(code)) {
      // Given up: the claim is kept (no post, no read again), logged once.
      s.done.add(once);
      s.next.delete(once);
      s.failures.delete(once);
      logOnce(ctx, item.key, brief.version, 'intake.tracker-accept.reply-gave-up', { rule: refused, code, tries });
      return;
    }
    ctx.log.warn('intake.tracker-accept.reply-failed', { key: item.key, rule: refused, code });
    if (port) await port.releaseUpdate(claim).catch(() => undefined);
  }
}
// ---- end issue #42 ----

/** R-L: the owner's signal carries a login other than the configured one (renamed on the forge). */
export function ownerLoginMismatch(
  s: Pick<TrackerAcceptSignal, 'actorId' | 'actorLogin'>,
  owner: { id: number; login: string },
): boolean {
  if (s.actorId !== owner.id) return false;
  return typeof s.actorLogin !== 'string' || s.actorLogin.toLowerCase() !== owner.login.toLowerCase();
}

export type ServiceAccept = { via: 'rule'; rule: AcceptRuleRef } | { via: 'tracker' };
/** How the service accepts: by a rule (for the owner), or on the tracker by `by` (a forge ID). */
export type ServiceAcceptHow = { via: 'rule'; rule: AcceptRuleRef } | { via: 'tracker'; by: number };

/** Why the service did not complete an accept it decided on (logged; the draft waits for a person). */
export type ServiceAcceptSkip =
  | 'app'
  | 'level'
  | 'requester-level'
  | 'repo-not-owned'
  | 'forge-unavailable'
  | 'handover'
  | 'run-fields'
  | 'conflict'
  // Autonomy review fixes (S-M1): a change request's follow-up, or a start from an unmerged head.
  | 'needs-person';

/**
 * Whether a team member's item still comes from a person at its recorded level: the forge's record
 * of the issue's author, read again, and that person's level now (levels change, inv-78). True for
 * every origin that is not `level:<x>`. With `access.fromGitHub` on, the level is the one their role on
 * the item's app's repository stands for now: `write` or above for `level:build`, never `triage`.
 */
async function requesterStillAtLevel(ctx: ServiceContext, item: WorkItem): Promise<boolean> {
  const recorded = originLevel(requestOriginOf(item));
  if (recorded === null) return true;
  try {
    const author = await ctx.tracker.authorOf(item.key);
    let forgeId: number | null = author.reason === 'user' ? author.forgeId : null;
    // R-M4: a member's door request is filed by the factory's App; the person is the item's
    // recorded requester (the door's verified caller), mapped back to their forge ID.
    if (forgeId === null && author.reason === 'app' && item.requester) {
      forgeId = await ctx.store.forgeIdOf(item.requester);
    }
    if (forgeId === null) return false;
    if (rolesOn(ctx)) {
      const s = await standingOnApp(ctx, 'request', forgeId, item.app);
      return s.ok && levelAtLeast(s.level, recorded);
    }
    const now = await ctx.people.levelOf(forgeId);
    return now.kind === 'level' && levelAtLeast(now.level, recorded);
  } catch {
    return false;
  }
}

/**
 * Whether `forgeId` may accept this item now. `access.fromGitHub` off: Build or Ship. On: as
 * `factory accept` judges them (`decisionRole`), and a gated item is the owner's whatever the role,
 * even once it has a requester.
 */
async function mayAcceptNow(ctx: ServiceContext, item: WorkItem, forgeId: number): Promise<boolean> {
  if (!rolesOn(ctx)) return (await ctx.people.authorize(forgeId, 'accept')).ok;
  if (item.gated === true && forgeId !== ctx.config.owner.id) return false;
  return (await decisionRole(ctx, 'accept', forgeId, item)).ok;
}

/**
 * Accepts `brief` (the item's latest, unexpired draft, on a `triaged` item) on the owner's behalf
 * (a rule) or for the person who signalled on the issue: the checks and writes of `handleAccept`
 * without the forge session. The run starts where a CLI accept would start it (v0.2's hand-over).
 * Returns the run ID, or why nothing was accepted.
 */
export async function acceptOnOwnersBehalf(
  ctx: ServiceContext,
  item: WorkItem,
  brief: Brief,
  how: ServiceAcceptHow,
): Promise<{ ok: true; runId: string } | { ok: false; skip: ServiceAcceptSkip }> {
  const owner = ctx.config.owner;
  // The acceptor: the owner for a rule (their standing decision), the signalling person otherwise.
  const acceptor = how.via === 'tracker' ? how.by : owner.id;
  const config = ctx.factory.current();
  const target = requestApp(config, item.app);
  if (!config || !target.ok || !isAcceptableRoute(brief.body.route)) return { ok: false, skip: 'app' };
  // v0.8 (inv-78): the acceptor accepts at the level read just now (decision 60's default: Ship).
  try {
    if (!(await mayAcceptNow(ctx, item, acceptor))) return { ok: false, skip: 'level' };
    // The level read made the acceptor's opaque ID (the accept's row names it); the role read does not.
    if (rolesOn(ctx)) await ctx.store.personId(acceptor);
  } catch {
    return { ok: false, skip: 'level' };
  }
  // AU-1: a rule that names a level accepts only while the item's author still holds it.
  if (how.via === 'rule' && !(await requesterStillAtLevel(ctx, item))) return { ok: false, skip: 'requester-level' };
  // Autonomy review fixes (S-M1): a follow-up of the owner's change request is accepted by a person.
  if (how.via === 'rule' && (await isReviewFollowUp(ctx, item.id)) !== false)
    return { ok: false, skip: 'needs-person' };
  let repoOwnerId: number;
  try {
    repoOwnerId = (await ctx.forge.installation(target.repo)).ownerId;
  } catch {
    return { ok: false, skip: 'forge-unavailable' };
  }
  if (!inLinkedAccount(ctx.config, target.repo, repoOwnerId)) return { ok: false, skip: 'repo-not-owned' };
  let start: Awaited<ReturnType<typeof resolveStart>>;
  try {
    start = await resolveStart(ctx, { actor: 'service' }, { id: item.id, key: item.key, app: item.app }, owner.id);
  } catch {
    return { ok: false, skip: 'handover' };
  }
  // S-M1: work that builds on an unmerged parent's (or a session's) head is accepted by a person.
  if (how.via === 'rule' && startsFromHead(start)) return { ok: false, skip: 'needs-person' };
  let run: ReturnType<typeof newRunFields>;
  try {
    run = newRunFields(
      ctx,
      { workItemId: item.id, app: item.app, appCommit: start.commit, config },
      // A raised item accepted by a rule starts in the background class (no person read its brief).
      requestOriginOf(item) !== 'raised' || how.via === 'tracker',
    );
  } catch {
    return { ok: false, skip: 'run-fields' };
  }
  const now = ctx.clock.now();
  try {
    const accepted = await ctx.store.tx(async (q) => {
      const r = await q.acceptBrief({
        briefId: brief.id,
        version: brief.version,
        sha256: brief.sha256,
        // A forge ID: the configured owner for a rule, the signalling person on the tracker (and the
        // requester when the item has none yet), as on the CLI; `via` says the service acted.
        acceptedBy: acceptor,
        at: now,
        run: { ...run, branch: `factory/${item.key}-pending` },
        actor: 'service',
        via: how.via,
        ...(how.via === 'rule' ? { rule: how.rule } : {}),
        startFrom: start.startFrom,
        sessionPr: start.sessionPr,
      });
      // The branch is named from the run, as a CLI accept names it (never from the item title).
      return q.updateRun(r.run.id, { branch: factoryBranch(item.key, r.run.id) });
    });
    return { ok: true, runId: accepted.id };
  } catch (e) {
    if (e instanceof StoreConflictError) return { ok: false, skip: 'conflict' };
    throw e;
  }
}

/** `triaged` items read per pass, at most (the same page `triageNext` reads). */
const TRIAGED_MAX = 1000;

/** At most once per this interval, the tracker's signals are read for each waiting draft (ours). */
export const TRACKER_ACCEPT_POLL_MS = 60_000;

const lastTrackerRead = new WeakMap<object, number>();
/** Skip reasons already logged, per item and brief version (no line every tick). */
const logged = new WeakMap<object, Set<string>>();

function logOnce(ctx: ServiceContext, key: string, version: number, what: string, data: Record<string, unknown>): void {
  const seen = logged.get(ctx.store) ?? new Set<string>();
  logged.set(ctx.store, seen);
  const k = `${key}:${version}:${what}`;
  if (seen.has(k)) return;
  seen.add(k);
  ctx.log.info(what, { key, ...data });
}

/**
 * The forge IDs among `signals` (not the owner's) who may accept `item` now (`mayAcceptNow`). A
 * Propose member, a non-member and an unreadable level or role are left out.
 */
async function trackerAccepters(
  ctx: ServiceContext,
  item: WorkItem,
  signals: readonly TrackerAcceptSignal[],
): Promise<Set<number>> {
  const out = new Set<number>();
  const ids = new Set(signals.map((s) => s.actorId).filter((id): id is number => id !== null));
  ids.delete(ctx.config.owner.id);
  for (const id of ids) {
    try {
      if (await mayAcceptNow(ctx, item, id)) out.add(id);
    } catch {
      // Unreadable: not an accepter.
    }
  }
  return out;
}

/**
 * AU fixes S-L3: when the item's issue was told about this draft version (its "picked up" status
 * comment's claim), for `trackerAcceptFor`'s `announcedAt`. Undefined while status comments are off
 * (`tracker.updates` absent, or no store port); null when on but not announced, or unreadable.
 */
export async function announcedAtOf(
  ctx: Pick<ServiceContext, 'config' | 'store'>,
  workItemId: string,
  version: number,
): Promise<Date | null | undefined> {
  const port = ctx.config.deploy?.tracker?.updates ? trackerUpdatesOf(ctx.store) : null;
  if (!port) return undefined;
  try {
    return await port.updateClaimedAt({ workItemId, kind: 'picked-up', ref: `v${version}` });
  } catch {
    return null;
  }
}

export interface StandingAcceptReport {
  byRule: string[];
  byTracker: string[];
}

/**
 * The intake tick's AU-1 pass: each `triaged` item's latest live draft, by rule first, then (at most
 * once per `TRACKER_ACCEPT_POLL_MS`) by the owner's signal on its issue. With neither switch in the
 * applied policy it reads nothing and returns at once. Paused: nothing. A killed app: its items wait.
 */
export async function standingAccepts(ctx: ServiceContext): Promise<StandingAcceptReport> {
  const report: StandingAcceptReport = { byRule: [], byTracker: [] };
  const config = ctx.factory.current();
  const rulesOn = (config?.policy.autoAccept?.length ?? 0) > 0;
  const trackerOn = config?.policy.acceptFromTracker === true && typeof ctx.tracker.acceptSignals === 'function';
  if (!config || (!rulesOn && !trackerOn)) return report;
  if (await ctx.control.paused()) return report;
  const now = ctx.clock.now();
  let readTracker = false;
  if (trackerOn) {
    const last = lastTrackerRead.get(ctx.store) ?? Number.NEGATIVE_INFINITY;
    if (now.getTime() - last >= TRACKER_ACCEPT_POLL_MS) {
      lastTrackerRead.set(ctx.store, now.getTime());
      readTracker = true;
    }
  }
  if (!rulesOn && !readTracker) return report;

  const triaged = await ctx.store.listWorkItems({ states: ['triaged'], limit: TRIAGED_MAX });
  // Issue #42: this tick's budget of refused-draft issue reads.
  const refusedReads: RefusedReadBudget = { reads: REFUSED_READS_PER_TICK };
  for (const item of triaged.reverse()) {
    if (ctx.control.appKilled) {
      let blocked: boolean;
      try {
        blocked = await ctx.control.appKilled(item.app);
      } catch {
        blocked = true;
      }
      if (blocked) continue;
    }
    const brief = await ctx.store.getLatestBrief(item.id);
    if (brief?.status !== 'draft' || brief.redactedAt || brief.expiresAt.getTime() <= now.getTime()) continue;

    if (rulesOn) {
      const d = autoAcceptRuleFor({ brief, item, config, now });
      if ('rule' in d) {
        const r = await acceptOnOwnersBehalf(ctx, item, brief, {
          via: 'rule',
          rule: { index: d.index, commit: config.commit },
        });
        if (r.ok) {
          report.byRule.push(item.key);
          ctx.log.info('intake.auto-accept.accepted', { key: item.key, rule: d.index, runId: r.runId });
          continue;
        }
        logOnce(ctx, item.key, brief.version, 'intake.auto-accept.not-accepted', { rule: d.index, skip: r.skip });
      } else if (d.refused !== 'no-matching-rule') {
        logOnce(ctx, item.key, brief.version, 'intake.auto-accept.excluded', { why: d.refused });
      }
    }

    if (readTracker && isTrackerItem(item)) {
      const announcedAt = await announcedAtOf(ctx, item.id, brief.version);
      const pre = trackerAcceptFor({ brief, item, config, owner: ctx.config.owner, signals: [], announcedAt });
      // Read the issue only when nothing but a signal is missing, or (issue #42) to answer an
      // allowed `/accept` refused for a reason a person can act on.
      if (!pre.ok && pre.refused !== 'no-owner-signal') {
        await replyToRefusedAccept(ctx, item, brief, pre.refused, announcedAt, refusedReads);
        continue;
      }
      let signals: TrackerAcceptSignal[];
      try {
        signals = await (ctx.tracker.acceptSignals as (k: string) => Promise<TrackerAcceptSignal[]>).call(
          ctx.tracker,
          item.key,
        );
      } catch {
        ctx.log.warn('intake.tracker-accept.unavailable', { key: item.key });
        continue;
      }
      const accepters = await trackerAccepters(ctx, item, signals);
      const t = trackerAcceptFor({ brief, item, config, owner: ctx.config.owner, signals, accepters, announcedAt });
      if (!t.ok || t.signal.actorId === null) {
        // Signals by anyone else are counted, never acted on (§4.2, §4.5).
        const others = signals.filter(
          (s) => s.actorId !== ctx.config.owner.id && !accepters.has(s.actorId ?? -1),
        ).length;
        if (others > 0) logOnce(ctx, item.key, brief.version, 'intake.tracker-accept.ignored', { others });
        continue;
      }
      // R-L: the owner acted under a login service.yaml does not name (a rename): the ID decides.
      if (t.loginMismatch) {
        // Codes only (invariant 15): never the login the forge sent.
        ctx.log.warn('owner.login-mismatch', { key: item.key, fix: 'update-owner-login-in-service-yaml' });
      }
      const r = await acceptOnOwnersBehalf(ctx, item, brief, { via: 'tracker', by: t.signal.actorId });
      if (r.ok) {
        report.byTracker.push(item.key);
        ctx.log.info('intake.tracker-accept.accepted', { key: item.key, kind: t.signal.kind, runId: r.runId });
      } else {
        logOnce(ctx, item.key, brief.version, 'intake.tracker-accept.not-accepted', { skip: r.skip });
      }
    }
  }
  return report;
}

/**
 * How an item's brief was accepted, from its `brief.accepted` row: `rule` (with the rule) or
 * `tracker`, else null (a person on the CLI or the page, or not accepted). For the review brief.
 */
export async function serviceAcceptOf(
  ctx: Pick<ServiceContext, 'store'>,
  workItemId: string,
): Promise<ServiceAccept | null> {
  let rows: RunLogEntry[];
  try {
    rows = await ctx.store.listLog({ workItemId, limit: 1000 });
  } catch {
    return null;
  }
  const row = [...rows].reverse().find((r) => r.event === 'brief.accepted');
  return row ? serviceAcceptOfRow(row) : null;
}

/** `serviceAcceptOf` for one `brief.accepted` row (pure; status and digest readers share it). */
export function serviceAcceptOfRow(row: Pick<RunLogEntry, 'event' | 'data'>): ServiceAccept | null {
  if (row.event !== 'brief.accepted') return null;
  const d = row.data as { via?: unknown; rule?: { index?: unknown; commit?: unknown } };
  if (d.via === 'tracker') return { via: 'tracker' };
  if (d.via === 'rule' && typeof d.rule?.index === 'number' && typeof d.rule.commit === 'string') {
    return { via: 'rule', rule: { index: d.rule.index, commit: d.rule.commit } };
  }
  return null;
}

// ---- R-L: a member's accept and auto-merge ----
/** Why `acceptedForAutoMerge` could not decide (the caller's `accepted: null`, fail closed). */
export class AcceptorUnreadable extends Error {}

/**
 * R-L: whether the run's accepted brief counts like the owner's for auto-merge (AU-5's `accepted`
 * fact, `review/auto-merge.ts`). Yes when the owner or a rule accepted it (the owner's forge ID), or
 * a member the people registry places at Ship now (the level that may approve a merge, as
 * `/approve` reads it). A Build member's accept counts only while a standing rule would accept the
 * same brief had a Build member asked (`requesters: [level:build]`, with its kinds and risk limit).
 * Anyone else, or no accepted brief: no. A level that cannot be read throws `AcceptorUnreadable`.
 * With `access.fromGitHub` on, the member's level is the one their role on the item's app's repository
 * stands for, so nobody but the owner is Ship and an accept by `triage` never counts.
 */
export async function acceptedForAutoMerge(
  ctx: Pick<ServiceContext, 'store' | 'people' | 'config' | 'factory' | 'clock' | 'forge' | 'log'>,
  run: Pick<Run, 'briefId' | 'workItemId'>,
): Promise<boolean> {
  const brief = await ctx.store.getBrief(run.briefId);
  if (brief === null || brief.status !== 'accepted' || brief.acceptedBy === null) return false;
  if (brief.acceptedBy === ctx.config.owner.id) return true;
  let item: WorkItem | null;
  if (rolesOn(ctx)) {
    item = await ctx.store.getWorkItem(run.workItemId);
    if (!item) return false;
    const s = await standingOnApp(ctx, 'accept', brief.acceptedBy, item.app);
    if (!s.ok && s.why === 'level-unreadable') throw new AcceptorUnreadable('forge');
    if (!s.ok || s.level !== 'build') return false;
  } else {
    const level = await ctx.people.levelOf(brief.acceptedBy);
    if (level.kind === 'unreadable') throw new AcceptorUnreadable(level.why);
    if (level.kind !== 'level') return false;
    if (level.level === 'ship') return true;
    if (level.level !== 'build') return false;
    item = await ctx.store.getWorkItem(run.workItemId);
    if (!item) return false;
  }
  const d = autoAcceptRuleFor({
    brief,
    item: { ...item, requestOrigin: 'level:build' },
    config: ctx.factory.current(),
    now: ctx.clock.now(),
  });
  return 'rule' in d;
}
// ---- end R-L ----
