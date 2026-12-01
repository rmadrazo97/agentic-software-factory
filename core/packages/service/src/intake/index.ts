// The intake module (WP-11; plan §14): `request`, the triage step, `accept`, `needsYou`, and the
// expiry of drafts. Other modules are reached only through `ServiceContext` (context.ts).
import { ApiError } from '@asf/api';
import type { Module } from '../context.js';
import { handleAccept } from './accept.js';
import { expireDrafts } from './expiry.js';
import { handleNeedsYou } from './needs-you.js';
import { handleRequest } from './request.js';
import { triageNext } from './triage.js';

export { type AcceptHandOver, acceptDoorCheck, acceptHandOver, handleAccept } from './accept.js';
export { expireDrafts } from './expiry.js';
export { handleNeedsYou, MAX_BRIEF_ROWS } from './needs-you.js';
export { handleRequest } from './request.js';
export { keyFromBranch, readSessionRows, sessionStates, sharedFiles } from './session-rows.js';
export { TRIAGE_BUDGET_MS, type TriageOutcome, triageNext, triageOutcome } from './triage.js';

export const intakeModule: Module = {
  name: 'intake',
  register(ctx, http) {
    http.handle('request', (input, caller) => handleRequest(ctx, input, caller));
    http.handle('accept', (input, caller) => handleAccept(ctx, input, caller));
    http.handle('needsYou', (input) => handleNeedsYou(ctx, input));
    // V3-0 placeholder (wave A): V3-9 builds `answer` (plan-v0.3 §3.1 step 3). Refuses, changing nothing.
    http.handle('answer', async () => {
      throw new ApiError('unavailable', 'answer is not available yet', 'not-built');
    });
  },
  /** Expires overdue drafts, then triages at most one `created` item (the step is awaited). */
  async tick(ctx) {
    await expireDrafts(ctx);
    await triageNext(ctx);
  },
};
