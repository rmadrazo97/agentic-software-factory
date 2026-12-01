// The intake module (WP-11; plan §14): `request`, the triage step, `accept`, `needsYou`, and the
// expiry of drafts. v0.3 (V3-9): `answer` for parked questions; accept of Spec and Program briefs,
// onboarding estimates and changed-criteria versions; the hand-over shape; `question` rows.
// v0.5 (V5-8): agent-raised items: triage once evidence is set, accept by the owner on the CLI
// (who becomes requester), `raised` rows and counts in `needsYou` (`raised.ts`).
// Other modules are reached only through `ServiceContext` (context.ts).
import type { Module } from '../context.js';
import { handleAccept } from './accept.js';
import { handleAnswer } from './answer.js';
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
export { expireDrafts } from './expiry.js';
export { handleNeedsYou, MAX_BRIEF_ROWS } from './needs-you.js';
export { maskCapped, type ParkedAnswers, parseParkedQuestions, resolveAnswers } from './parked.js';
export {
  isAgentItem,
  isUnacceptedAgentItem,
  mayAccept,
  mayShowRow,
  mayTriage,
  raisedNeedsYou,
  raisedView,
} from './raised.js';
export { handleRequest } from './request.js';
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
  /** Expires overdue drafts, then triages at most one `created` item (the step is awaited). */
  async tick(ctx) {
    await expireDrafts(ctx);
    await triageNext(ctx);
  },
};
