// The `session` module (v0.2, V2-4): no HTTP action of its own (`ACTION_OWNERS`), one tick that
// keeps the review slots and starts session review briefs. V2-9 wires `createSessionParts` and
// places `session` after `run` in `MODULE_ORDER`, so a queued run takes the sandbox slot first
// (with one live step; #116: with more, the run module's claims run on their own timer).
import type { Handover, Module, ServiceContext, SessionLane } from '../context.js';
import { createHandover } from './handover.js';
import { createSessionLane } from './lane.js';
import { DEFAULT_SESSION_POLL_MS, newSessionMemory, pollDue, type SessionTickOptions, sessionTick } from './tick.js';

/**
 * Review M3: the loop runs every 2 seconds; the session lane polls the forge only once per
 * `pollMs` (default: the config's `sessionPollSeconds`, else 60 s), the first time at once.
 */
export function createSessionModule(opts: SessionTickOptions = {}): Module {
  const mem = newSessionMemory();
  return {
    name: 'session',
    register() {},
    async tick(ctx) {
      const pollMs =
        opts.pollMs ??
        (ctx.config.sessionPollSeconds !== undefined ? ctx.config.sessionPollSeconds * 1000 : DEFAULT_SESSION_POLL_MS);
      const now = ctx.clock.now().getTime();
      if (!pollDue(mem, now, pollMs)) return;
      mem.lastPollAt = now;
      await sessionTick(ctx, mem, opts);
    },
  };
}

export interface SessionParts {
  module: Module;
  sessionLane: SessionLane;
  handover: Handover;
}

/**
 * The module and the two context parts. `ctx` is a getter: the parts read the context only when
 * called, never while it is being built (the `run` parts' pattern).
 */
export function createSessionParts(ctx: () => ServiceContext, opts: SessionTickOptions = {}): SessionParts {
  return {
    module: createSessionModule(opts),
    sessionLane: createSessionLane(ctx),
    handover: createHandover(ctx),
  };
}
