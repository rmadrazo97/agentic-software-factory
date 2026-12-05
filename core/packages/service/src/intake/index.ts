// The intake module (WP-11; plan §14): `request`, the triage step, `accept`, `needsYou`, and the
// expiry of drafts. v0.3 (V3-9): `answer` for parked questions; accept of Spec and Program briefs,
// onboarding estimates and changed-criteria versions; the hand-over shape; `question` rows.
// v0.5 (V5-8): agent-raised items: triage once evidence is set, accept by the owner on the CLI
// (who becomes requester), `raised` rows and counts in `needsYou` (`raised.ts`).
// Other modules are reached only through `ServiceContext` (context.ts).
import type { Module, ServiceContext } from '../context.js';
import { pollSreEvents } from '../events/poll.js';
import { pollTrackerItems } from '../items/poll.js';
import { handleAccept } from './accept.js';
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
export { handleNeedsYou, MAX_BRIEF_ROWS } from './needs-you.js';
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
    http.handle('needsYou', (input) => handleNeedsYou(ctx, input));
    http.handle('answer', (input, caller) => handleAnswer(ctx, input, caller));
  },
  /**
   * Expires overdue drafts, then (v0.8, with a tracker deployed) polls the tracker label and the
   * forge's event kinds when due, then triages at most one `created` item (the step is awaited).
   */
  async tick(ctx) {
    await expireDrafts(ctx);
    await pollsDue(ctx);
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

const lastPolls = new WeakMap<object, { items: number; events: number }>();

/**
 * v0.8 (3.2, 3.6): the two polls, each at most once per interval, only with `DeployConfig.tracker`
 * set (no tracker: v0.7's intake, unchanged). A failed poll is logged and retried next interval;
 * it never stops triage.
 */
export async function pollsDue(ctx: ServiceContext): Promise<void> {
  if (!ctx.config.deploy?.tracker) return;
  const now = ctx.clock.now().getTime();
  const last = lastPolls.get(ctx.store) ?? { items: Number.NEGATIVE_INFINITY, events: Number.NEGATIVE_INFINITY };
  lastPolls.set(ctx.store, last);
  if (now - last.items >= TRACKER_POLL_MS) {
    last.items = now;
    try {
      const r = await pollTrackerItems(ctx);
      if (r.recorded > 0 || r.unplaced > 0) ctx.log.info('intake.poll.items', { ...r });
    } catch (e) {
      ctx.log.warn('intake.poll.items-failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }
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
