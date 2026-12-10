// The `sandbox-slot` advisory locks (plan §8; decision 93). Every step, triage included, runs
// holding one slot. With one slot (the default), this is the one lock of plan §8: one step at a
// time. Decision 93: `run.maxLiveSteps: N` gives N slots, one Lima VM each in local mode. Each lock
// is a session lock on a connection of its own, so it is released when that connection ends, even
// if the process dies. The unique index `run_steps_one_running_per_slot` backs them: should a
// lock's connection drop while a step runs, a second running step in that slot is still impossible.
import pg from 'pg';

/** Slot 1's `pg_advisory_lock(int, int)` key: namespace 'ASF\0', lock 1 (plan §8, unchanged). */
const SLOT_NAMESPACE = 0x41534600;
const SLOT_KEY = 1;
/** Decision 93: slots 2..4 in namespace 'ASF\6', key = the slot number. */
const EXTRA_SLOT_NAMESPACE = 0x41534606;
/** The largest slot (the schema's `run_steps_slot_range`). */
export const MAX_SANDBOX_SLOTS = 4;
/** How often a waiting caller tries every slot again when there is more than one. */
const RETRY_MS = 250;

export type SlotResult<T> = { acquired: true; value: T } | { acquired: false };

export interface SlotOptions {
  /** Wait for a free slot (true), or answer `{ acquired: false }` at once. */
  wait: boolean;
  /** How many slots exist (default 1). */
  slots?: number;
  /** Take exactly this slot (1-based), not any free one (health probes each slot VM in its own). */
  slot?: number;
  /** Take a free one of these slots only (the executor leaves out a slot the crash sweep still owns). */
  among?: readonly number[];
  /**
   * Take every slot at once, never waiting (the reaper: nothing of this process may be between a
   * sandbox's `create` and `destroy` while it sweeps). `fn` gets 0. With one slot, the same as
   * `{ wait: false }`.
   */
  all?: boolean;
}

function keyOf(slot: number): [number, number] {
  return slot === 1 ? [SLOT_NAMESPACE, SLOT_KEY] : [EXTRA_SLOT_NAMESPACE, slot];
}

function checkSlot(n: number, what: string): number {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SANDBOX_SLOTS) throw new RangeError(`bad ${what}`);
  return n;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withSandboxSlot<T>(
  config: pg.ClientConfig,
  fn: (slot: number) => Promise<T>,
  opts: SlotOptions,
  onError: (e: Error) => void,
): Promise<SlotResult<T>> {
  const slots = checkSlot(opts.slots ?? 1, 'slot count');
  const candidates =
    opts.slot !== undefined
      ? [checkSlot(opts.slot, 'slot')]
      : opts.among !== undefined
        ? [...new Set(opts.among.map((s) => checkSlot(s, 'slot')))].filter((s) => s <= slots).sort()
        : Array.from({ length: slots }, (_, i) => i + 1);
  // Nothing to take (every slot left out): answered at once, waiting or not.
  if (candidates.length === 0) return { acquired: false };
  const client = new pg.Client(config);
  // A dropped connection emits 'error'; without a listener it would crash the process.
  client.on('error', onError);
  await client.connect();
  try {
    if (opts.all) {
      const got: number[] = [];
      try {
        for (const s of candidates) {
          const rows = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', keyOf(s));
          if (rows.rows[0]?.ok !== true) return { acquired: false };
          got.push(s);
        }
        return { acquired: true, value: await fn(0) };
      } finally {
        for (const s of got) await client.query('SELECT pg_advisory_unlock($1, $2)', keyOf(s)).catch(onError);
      }
    }
    let held: number | null = null;
    if (opts.wait && candidates.length === 1) {
      // One candidate: block on its lock, exactly as the one-slot service always did.
      const only = candidates[0] as number;
      await client.query('SELECT pg_advisory_lock($1, $2)', keyOf(only));
      held = only;
    } else {
      for (;;) {
        for (const s of candidates) {
          const rows = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', keyOf(s));
          if (rows.rows[0]?.ok === true) {
            held = s;
            break;
          }
        }
        if (held !== null || !opts.wait) break;
        await sleep(RETRY_MS);
      }
      if (held === null) return { acquired: false };
    }
    const slot = held;
    try {
      return { acquired: true, value: await fn(slot) };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1, $2)', keyOf(slot)).catch(onError);
    }
  } finally {
    await client.end().catch(onError);
  }
}
