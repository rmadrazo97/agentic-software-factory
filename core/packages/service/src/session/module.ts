// The `session` module (v0.2, V2-4): no HTTP action of its own (`ACTION_OWNERS`), one tick that
// keeps the review slots and starts session review briefs. V2-9 wires `createSessionParts` and
// places `session` after `run` in `MODULE_ORDER`, so a queued run takes the sandbox slot first.
import type { Handover, Module, ServiceContext, SessionLane } from '../context.js';
import { createHandover } from './handover.js';
import { createSessionLane } from './lane.js';
import { newSessionMemory, type SessionTickOptions, sessionTick } from './tick.js';

export function createSessionModule(opts: SessionTickOptions = {}): Module {
  const mem = newSessionMemory();
  return {
    name: 'session',
    register() {},
    async tick(ctx) {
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
