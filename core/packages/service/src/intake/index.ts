// The intake module (WP-11; plan §14): `request`, the triage step, `accept`, `needsYou`, and the
// expiry of drafts. v0.3 (V3-9): `answer` for parked questions; accept of Spec and Program briefs,
// onboarding estimates and changed-criteria versions; the hand-over shape; `question` rows.
// v0.5 (V5-8): agent-raised items: triage once evidence is set, accept by the owner on the CLI
// (who becomes requester), `raised` rows and counts in `needsYou` (`raised.ts`).
// Other modules are reached only through `ServiceContext` (context.ts).
import type { Module, ServiceContext } from '../context.js';
import { pollSreEvents } from '../events/poll.js';
import { pollTriageAnswers } from '../items/answers.js'; // AU-2
import { handleCancel } from '../items/cancel.js'; // GH-115 part 3
import { pollFollowUps } from '../items/follow-up.js'; // AU-2
import { pollTrackerItems } from '../items/poll.js';
import { postTrackerUpdates } from '../items/updates.js'; // AU-2
import { handleAccept } from './accept.js';
import { handleAdjust, runAdjustRetriages } from './adjust.js';
import { handleAnswer } from './answer.js';
// AU-1: standing accept rules and accept from the tracker.
import { standingAccepts } from './auto-accept.js';
import { expireDrafts } from './expiry.js';
import { handleNeedsYou } from './needs-you.js';
import { handleRequest } from './request.js';
import { triageNext } from './triage.js';

export {
  type AcceptHandOver,
  AGENT_HANDOVER_TITLE,
  acceptDoorCheck,
  acceptHandOver,
  buildAcceptHandover,
  handleAccept,
} from './accept.js';
export { adjustAnswers, handleAdjust, runAdjustRetriages } from './adjust.js';
export { handleAnswer } from './answer.js';
// AU-1
export {
  acceptOnOwnersBehalf,
  autoAcceptRuleFor,
  requestOriginOf,
  serviceAcceptOf,
  serviceAcceptOfRow,
  standingAccepts,
  trackerAcceptFor,
} from './auto-accept.js';
export { expireDrafts } from './expiry.js';
export { handleNeedsYou } from './needs-you.js';
export { maskCapped, type ParkedAnswers, parseParkedQuestions, resolveAnswers } from './parked.js';
export {
  GATED_HANDOVER_TITLE,
  isAgentItem,
  isEventItem,
  isTrackerItem,
  isUnacceptedAgentItem,
  isUnacceptedGatedItem,
  mayAccept,
  mayShowRow,
  mayTriage,
  raisedNeedsYou,
  raisedView,
} from './raised.js';
export { handleRequest, REQUEST_TITLE_MAX, requestTitle } from './request.js';
export { keyFromBranch, readSessionRows, sessionStates, sharedFiles } from './session-rows.js';
export { TRIAGE_BUDGET_MS, type TriageOutcome, triageNext, triageOutcome } from './triage.js';

export const intakeModule: Module = {
  name: 'intake',
  register(ctx, http) {
    http.handle('request', (input, caller) => handleRequest(ctx, input, caller));
    http.handle('accept', (input, caller) => handleAccept(ctx, input, caller));
    http.handle('needsYou', (input, caller) => handleNeedsYou(ctx, input, caller));
    http.handle('answer', (input, caller) => handleAnswer(ctx, input, caller));
    // GH-115 part 3: the owner's adjust and cancel (CLI and console).
    http.handle('adjust', (input, caller) => handleAdjust(ctx, input, caller));
    http.handle('cancel', (input, caller) => handleCancel(ctx, input, caller));
  },
  /**
   * Expires overdue drafts, then (v0.8, with a tracker deployed) polls the tracker label and the
   * forge's event kinds when due, then triages at most one `created` item (the step is awaited).
   */
  async tick(ctx) {
    await expireDrafts(ctx);
    await pollsDue(ctx);
    // GH-115 part 3: an owner's adjust back to triage runs here, never beside the tick's own triage.
    try {
      await runAdjustRetriages(ctx);
    } catch (e) {
      ctx.log.warn('intake.adjust.retriage-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
    await triageNext(ctx);
    // AU-1: a draft a standing rule (or the owner on its issue) accepts starts now. Off without
    // `policy.autoAccept` and `policy.acceptFromTracker`: nothing is read. A failure waits for the next tick.
    try {
      await standingAccepts(ctx);
    } catch (e) {
      ctx.log.warn('intake.auto-accept.failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  },
};

/** Seconds between tracker polls and between `sre` event polls (ours). */
export const TRACKER_POLL_MS = 60_000;
export const EVENTS_POLL_MS = 5 * 60_000;

/** AU-2: seconds between status-comment sweeps and between follow-up polls (ours). */
export const TRACKER_UPDATES_MS = 60_000;
export const FOLLOW_UPS_POLL_MS = 120_000;

const lastPolls = new WeakMap<object, { items: number; events: number; updates: number; followUps: number }>();

/**
 * v0.8 (3.2, 3.6): the two polls, each at most once per interval, only with `DeployConfig.tracker`
 * set (no tracker: v0.7's intake, unchanged). A failed poll is logged and retried next interval;
 * it never stops triage.
 */
export async function pollsDue(ctx: ServiceContext): Promise<void> {
  if (!ctx.config.deploy?.tracker) return;
  const now = ctx.clock.now().getTime();
  const last = lastPolls.get(ctx.store) ?? {
    items: Number.NEGATIVE_INFINITY,
    events: Number.NEGATIVE_INFINITY,
    updates: Number.NEGATIVE_INFINITY, // AU-2
    followUps: Number.NEGATIVE_INFINITY, // AU-2
  };
  lastPolls.set(ctx.store, last);
  if (now - last.items >= TRACKER_POLL_MS) {
    last.items = now;
    try {
      const r = await pollTrackerItems(ctx);
      if (r.recorded > 0 || r.unplaced > 0 || r.unreadable) ctx.log.info('intake.poll.items', { ...r });
    } catch (e) {
      ctx.log.warn('intake.poll.items-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }
  // ---- AU-2 (plan-autonomy §3): status comments, then owner comments as follow-ups. Each is off
  // (reads and writes nothing) unless `tracker.updates` is set or an app has its own tracker. ----
  if (now - last.updates >= TRACKER_UPDATES_MS) {
    last.updates = now;
    try {
      const r = await postTrackerUpdates(ctx);
      if (r.posted > 0 || r.failed > 0) ctx.log.info('intake.tracker.updates', { ...r });
    } catch (e) {
      ctx.log.warn('intake.tracker.updates-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }
  if (now - last.followUps >= FOLLOW_UPS_POLL_MS) {
    last.followUps = now;
    try {
      const r = await pollFollowUps(ctx);
      if (r.made > 0 || r.unreadable > 0) ctx.log.info('intake.tracker.follow-ups', { ...r });
    } catch (e) {
      ctx.log.warn('intake.tracker.follow-ups-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
    // Answers to triage's open questions, on the same interval (the owner's call, 2026-12-05).
    try {
      const r = await pollTriageAnswers(ctx);
      if (r.retriaged > 0 || r.unreadable > 0) ctx.log.info('intake.tracker.answers', { ...r });
    } catch (e) {
      ctx.log.warn('intake.tracker.answers-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }
  // ---- end AU-2 ----
  if (now - last.events >= EVENTS_POLL_MS) {
    last.events = now;
    try {
      const r = await pollSreEvents(ctx);
      if (r.opened.length > 0 || r.unreadable > 0) {
        ctx.log.info('intake.poll.events', { opened: r.opened.length, unreadable: r.unreadable, skipped: r.skipped });
      }
    } catch (e) {
      ctx.log.warn('intake.poll.events-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }
}
