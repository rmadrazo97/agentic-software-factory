// The `sandbox-slot` advisory lock (plan §8): one step at a time, triage included. It is a
// session lock on a connection of its own, so it is released when that connection ends, even
// if the process dies. The unique index `run_steps_one_running` backs it: should the lock's
// connection drop while a step runs, a second running step is still impossible.
import pg from 'pg';

/** `pg_advisory_lock(int, int)` key: namespace 'ASF\0', lock 1 = sandbox-slot. */
const SLOT_NAMESPACE = 0x41534600;
const SLOT_KEY = 1;

export type SlotResult<T> = { acquired: true; value: T } | { acquired: false };

export async function withSandboxSlot<T>(
  config: pg.ClientConfig,
  fn: () => Promise<T>,
  opts: { wait: boolean },
  onError: (e: Error) => void,
): Promise<SlotResult<T>> {
  const client = new pg.Client(config);
  // A dropped connection emits 'error'; without a listener it would crash the process.
  client.on('error', onError);
  await client.connect();
  try {
    if (opts.wait) {
      await client.query('SELECT pg_advisory_lock($1, $2)', [SLOT_NAMESPACE, SLOT_KEY]);
    } else {
      const rows = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', [
        SLOT_NAMESPACE,
        SLOT_KEY,
      ]);
      if (rows.rows[0]?.ok !== true) return { acquired: false };
    }
    try {
      return { acquired: true, value: await fn() };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [SLOT_NAMESPACE, SLOT_KEY]).catch(onError);
    }
  } finally {
    await client.end().catch(onError);
  }
}
