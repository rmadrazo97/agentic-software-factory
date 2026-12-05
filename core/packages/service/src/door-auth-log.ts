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
//
// AU-12 (#15): a row's count is fixed when it becomes due (queued), not when its insert starts.
// Before, the first refusal of a second outcome waited behind the first outcome's insert, and
// refusals counted meanwhile were folded into that "first" row, which then stood for two or more.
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
  /** Refusals counted and not yet due as a row. */
  pending: number;
  /** A row for this outcome was due (queued or written) in the current window. */
  used: boolean;
}

/** One row due: an outcome and the refusals it stands for (at most one per outcome per window). */
interface Due {
  outcome: Refusal;
  count: number;
}

export function createDoorAuthLog(
  store: Pick<Store, 'appendLog'>,
  log: ServiceLogger,
  opts: DoorAuthLogOptions = {},
): DoorAuthLog {
  const slots = new Map<Refusal, Slot>();
  const queue: Due[] = [];
  let writing: Promise<void> | null = null;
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

  /** Writes the due rows one after another, rows queued meanwhile included. */
  async function drain(): Promise<void> {
    for (let due = queue.shift(); due !== undefined; due = queue.shift()) {
      // A failed write keeps its count for the next window: refusals are never dropped silently.
      if (!(await write(due.outcome, due.count))) slot(due.outcome).pending += due.count;
    }
  }

  function kick(): Promise<void> {
    if (writing === null) {
      writing = drain().finally(() => {
        writing = null;
        // A row queued between the drain's last check and here is not left waiting.
        if (queue.length > 0) void kick();
      });
    }
    return writing;
  }

  /** Until no insert is in flight and nothing is due. */
  async function settled(): Promise<void> {
    while (writing !== null || queue.length > 0) await kick();
  }

  /** Makes every held count due (`final`: also the outcomes that already had a row this window). */
  function due(final: boolean): void {
    for (const [outcome, s] of slots) {
      if (s.pending === 0 || (s.used && !final)) continue;
      queue.push({ outcome, count: s.pending });
      s.pending = 0;
      s.used = true;
    }
  }

  async function openWindow(): Promise<void> {
    for (const s of slots.values()) s.used = false;
    due(false);
    await settled();
  }

  return {
    record(outcome) {
      if (outcome === 'ok') {
        log.info('door.auth', { door: 'mcp', outcome });
        return;
      }
      const s = slot(outcome);
      if (s.used || stopped) {
        s.pending += 1;
        return;
      }
      // The first refusal of the window: a row of one, due at once.
      s.used = true;
      queue.push({ outcome, count: 1 });
      void kick();
    },
    async flush() {
      await settled();
      await openWindow();
    },
    async stop() {
      if (handle !== null) clearInterval(handle);
      if (stopped) return;
      stopped = true;
      await settled();
      due(true);
      await settled();
    },
  };
}
