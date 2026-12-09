// Issue #12: the MCP door's run-token tool calls (`McpDoorOptions.onRunCall`) in the operator log,
// bounded like `door-auth-log.ts`. A call reaches the door with any `asfr_`-shaped bearer, so one
// line per call would let anything on the loopback port flood the log.
//
// - A call no live step holds (`stepId` null: a forged, unknown or ended token) writes no line; it
//   is counted as a `door.auth` `bad-token` refusal (`onNoStep`), which that log coalesces.
// - Per (step, tool, outcome, code), at most one line per window. The first refusal or error of a
//   quiet window is a `warn` line at once; further ones in that window are summed into one line with
//   `count` when the next window opens. Answered calls (`ok`) are only summed: one `info` line per
//   step and tool per window. `stop` writes what is held.
// Fixed fields only: tool, outcome, code, step and count (never arguments, answers or tokens).
import { DOOR_AUTH_WINDOW_MS, type McpRunCall } from '@asf/api';
import type { ServiceLogger } from './context.js';

export interface RunCallLog {
  record(call: McpRunCall): void;
  /** Opens the next window now: writes every sum held (tests). */
  flush(): void;
  /** Stops the window timer and writes every sum still held. Idempotent. */
  stop(): void;
}

export interface RunCallLogOptions {
  /** The window (default `DOOR_AUTH_WINDOW_MS`). */
  windowMs?: number;
  /** `false`: no timer; windows open only on `flush` (tests). Default true. */
  timer?: boolean;
}

interface Slot {
  call: Omit<McpRunCall, 'stepId'> & { stepId: string };
  /** Calls counted and not yet written. */
  pending: number;
  /** A refusal line for this key was written in the current window. */
  used: boolean;
}

export const RUN_CALL_EVENT = 'mcp.run_call';

export function createRunCallLog(log: ServiceLogger, onNoStep: () => void, opts: RunCallLogOptions = {}): RunCallLog {
  const slots = new Map<string, Slot>();
  let stopped = false;
  const windowMs = opts.windowMs ?? DOOR_AUTH_WINDOW_MS;
  const handle = opts.timer === false ? null : setInterval(() => openWindow(), windowMs);
  handle?.unref();

  const write = (s: Slot, count: number) => {
    const fields = { ...s.call, count };
    if (s.call.outcome === 'ok') log.info(RUN_CALL_EVENT, fields);
    else log.warn(RUN_CALL_EVENT, fields);
  };

  function openWindow(): void {
    for (const [key, s] of slots) {
      const had = s.pending;
      if (had > 0) {
        write(s, had);
        s.pending = 0;
      }
      // A refusal summed into this window's first line holds the slot for it; a quiet one is gone.
      s.used = had > 0 && s.call.outcome !== 'ok';
      if (!s.used) slots.delete(key);
    }
  }

  return {
    record(call) {
      if (call.stepId === null) {
        try {
          onNoStep();
        } catch {
          // Counting never throws into the door's hook.
        }
        return;
      }
      const key = JSON.stringify([call.stepId, call.tool, call.outcome, call.code]);
      let s = slots.get(key);
      if (s === undefined) {
        s = {
          call: { tool: call.tool, outcome: call.outcome, code: call.code, stepId: call.stepId },
          pending: 0,
          used: false,
        };
        slots.set(key, s);
      }
      if (call.outcome === 'ok' || s.used || stopped) {
        s.pending += 1;
        return;
      }
      // The first refusal or error of the window: a line of one, at once.
      s.used = true;
      write(s, 1);
    },
    flush() {
      openWindow();
    },
    stop() {
      if (handle !== null) clearInterval(handle);
      if (stopped) return;
      stopped = true;
      openWindow();
    },
  };
}
