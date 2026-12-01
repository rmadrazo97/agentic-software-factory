// `door.auth` refusal rows, coalesced (v0.4 review M1). The MCP door reports every bearer check;
// a refusal needs no credential, so anything that reaches the loopback port (a local process, a
// web page's no-cors POST, a sandboxed agent) can cause one. One row per refusal let a flood grow
// the run log without bound, break the digest and bury other security events in the export.
//
// Per outcome, at most one row per window: the first refusal of a quiet window is written at once
// (a security event leaves promptly), every further one in that window is counted in memory and
// written as one row with `count` when the next window opens. Nothing is lost: a failed write puts
// its count back, and `stop` writes what is left. The rows are written one after another, so the
// in-flight work is one insert at most and memory holds one number per outcome.
import { DOOR_AUTH_WINDOW_MS, type DoorAuthOutcome, type Store } from '@asf/api';
import type { ServiceLogger } from './context.js';

type Refusal = Exclude<DoorAuthOutcome, 'ok'>;

export interface DoorAuthLog {
  /** One bearer check's outcome. `ok` goes to the operator log only (v0.3 owner call 12). */
  record(outcome: DoorAuthOutcome): void;
  /** Opens the next window now and waits until every row due is written (tests, `stop`). */
  flush(): Promise<void>;
  /** Stops the window timer and writes every count still held. Idempotent. */
  stop(): Promise<void>;
}

export interface DoorAuthLogOptions {
  /** The window (default `DOOR_AUTH_WINDOW_MS`). */
  windowMs?: number;
  /** `false`: no timer; windows open only on `flush` (tests). Default true. */
  timer?: boolean;
}

interface Slot {
  /** Refusals counted and not yet written. */
  pending: number;
  /** A row for this outcome was written in the current window. */
  used: boolean;
}

export function createDoorAuthLog(
  store: Pick<Store, 'appendLog'>,
  log: ServiceLogger,
  opts: DoorAuthLogOptions = {},
): DoorAuthLog {
  const slots = new Map<Refusal, Slot>();
  let writing: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  const windowMs = opts.windowMs ?? DOOR_AUTH_WINDOW_MS;
  const handle = opts.timer === false ? null : setInterval(() => void openWindow(), windowMs);
  handle?.unref();

  const slot = (o: Refusal): Slot => {
    let s = slots.get(o);
    if (s === undefined) {
      s = { pending: 0, used: false };
      slots.set(o, s);
    }
    return s;
  };

  async function write(outcome: Refusal, count: number): Promise<boolean> {
    try {
      await store.appendLog({
        event: 'door.auth',
        data: { door: 'mcp', outcome, count },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'refused',
        reason: null,
        actor: 'service',
      });
      return true;
    } catch {
      log.error('door.auth_log_failed', { outcome, count });
      return false;
    }
  }

  /** Writes every outcome that has a count and no row in this window (all of them when `final`). */
  async function drain(final: boolean): Promise<void> {
    do {
      again = false;
      for (const [outcome, s] of slots) {
        if (s.pending === 0 || (s.used && !final)) continue;
        const n = s.pending;
        s.pending = 0;
        s.used = true;
        // A failed write keeps its count for the next window: refusals are never dropped silently.
        if (!(await write(outcome, n))) s.pending += n;
      }
    } while (again && !final);
  }

  function kick(final = false): Promise<void> {
    if (writing !== null) {
      again = true;
      return writing;
    }
    writing = drain(final).finally(() => {
      writing = null;
    });
    return writing;
  }

  function openWindow(): Promise<void> {
    for (const s of slots.values()) s.used = false;
    return kick();
  }

  return {
    record(outcome) {
      if (outcome === 'ok') {
        log.info('door.auth', { door: 'mcp', outcome });
        return;
      }
      const s = slot(outcome);
      s.pending += 1;
      if (!s.used && !stopped) void kick();
    },
    async flush() {
      await writing;
      await openWindow();
      await writing;
    },
    async stop() {
      if (handle !== null) clearInterval(handle);
      if (stopped) return;
      stopped = true;
      while (writing !== null) await writing;
      await kick(true);
    },
  };
}
