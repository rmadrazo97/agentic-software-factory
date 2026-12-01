// v0.6 sandbox and egress queries (plan-v0.6 §5, §6): what a step runs on (the reaper's and
// restart recovery's owned set, runtime 7), the denial reader's upsert and the digest's counts.
// A denied host is a destination a hostile run chose: only `deniedHostLabel`'s output is stored
// (the schema here, the column check in the database), and no message quotes one.
import {
  type Actor,
  type DenialInput,
  type DeniedDigest,
  DeniedHostSchema,
  type LiveStep,
  type StepSandbox,
  StoreConflictError,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';

/** The database's checks on `run_steps.{sandbox_id, proxy_id}` and `adapter`, refused here first with a code. */
const HANDLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ADAPTER = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** `integer` columns: a count saturates here instead of failing the reader's batch. */
const INT_MAX = 2_147_483_647;

// ---- what a step runs on ----

function checkStepSandbox(s: StepSandbox): void {
  if (typeof s.sandboxId !== 'string' || !HANDLE_ID.test(s.sandboxId)) {
    throw new StoreInputError('sandbox', 'sandboxId must be an adapter handle id');
  }
  if (s.proxyId !== null && (typeof s.proxyId !== 'string' || !HANDLE_ID.test(s.proxyId))) {
    throw new StoreInputError('sandbox', 'proxyId must be a proxy handle id or null');
  }
  if (typeof s.adapter !== 'string' || !ADAPTER.test(s.adapter)) {
    throw new StoreInputError('sandbox', 'adapter must be an adapter name');
  }
}

export async function setStepSandbox(db: Db, stepId: string, s: StepSandbox): Promise<void> {
  checkStepSandbox(s);
  if (!isUuid(stepId)) throw new StoreConflictError('not-found', 'step not found');
  await db.atomic(async (t) => {
    const rows = await t.query<{ state: string; sandbox_id: string | null; proxy_id: string | null }>(
      'SELECT state, sandbox_id, proxy_id FROM run_steps WHERE id = $1 FOR UPDATE',
      [stepId],
    );
    const step = rows[0];
    if (!step) throw new StoreConflictError('not-found', 'step not found');
    if (step.state !== 'running') throw new StoreConflictError('state', `step is ${step.state}`);
    // Set once (the database trigger is the backstop): a second sandbox would orphan the first.
    if (step.sandbox_id !== null || step.proxy_id !== null) {
      throw new StoreConflictError('state', 'step already has a sandbox');
    }
    await t.query('UPDATE run_steps SET sandbox_id = $2, proxy_id = $3, adapter = $4 WHERE id = $1', [
      stepId,
      s.sandboxId,
      s.proxyId,
      s.adapter,
    ]);
  });
}

export async function liveSteps(db: Db): Promise<LiveStep[]> {
  const rows = await db.query<{
    id: string;
    run_id: string | null;
    work_item_id: string;
    sandbox_id: string | null;
    proxy_id: string | null;
    adapter: string | null;
    started_at: Date;
  }>(
    `SELECT id, run_id, work_item_id, sandbox_id, proxy_id, adapter, started_at FROM run_steps
      WHERE state = 'running' ORDER BY started_at, id`,
  );
  return rows.map((r) => ({
    stepId: r.id,
    runId: r.run_id,
    workItemId: r.work_item_id,
    sandboxId: r.sandbox_id,
    proxyId: r.proxy_id,
    adapter: r.adapter,
    startedAt: r.started_at instanceof Date ? r.started_at : new Date(String(r.started_at)),
  }));
}

// ---- denials ----

interface Denial {
  host: string;
  port: number;
  internal: boolean;
  count: number;
}

/**
 * Validates the batch and folds repeated `(host, port)` pairs into one (counts add up; internal if
 * any says so), so one upsert never touches a row twice. Sorted, so log rows come in a stable order.
 */
function foldDenials(rows: readonly DenialInput[]): Denial[] {
  if (!Array.isArray(rows)) throw new StoreInputError('denial', 'rows must be an array');
  const byPair = new Map<string, Denial>();
  for (const r of rows) {
    if (r === null || typeof r !== 'object') throw new StoreInputError('denial', 'a denial must be an object');
    if (!DeniedHostSchema.safeParse(r.host).success) {
      // Never the host itself in the message: it is the run's choice.
      throw new StoreInputError('denial', 'host must be a masked denied-host label');
    }
    if (!Number.isInteger(r.port) || r.port < 0 || r.port > 65535) {
      throw new StoreInputError('denial', 'port must be an integer in 0..65535');
    }
    if (typeof r.internal !== 'boolean') throw new StoreInputError('denial', 'internal must be a boolean');
    if (!Number.isSafeInteger(r.count) || r.count <= 0) {
      throw new StoreInputError('denial', 'count must be a positive integer');
    }
    const key = `${r.host}\u0000${r.port}`;
    const seen = byPair.get(key);
    if (seen) {
      seen.count = Math.min(seen.count + r.count, INT_MAX);
      seen.internal = seen.internal || r.internal;
    } else {
      byPair.set(key, { host: r.host, port: r.port, internal: r.internal, count: Math.min(r.count, INT_MAX) });
    }
  }
  return [...byPair.values()].sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : a.port - b.port));
}

/**
 * One transaction. The run row is locked first, so batches for one run are serialised (no
 * deadlock between two upserts over the same pairs in different orders, and the "new to the run"
 * answer is exact); batches for different runs touch different rows. `xmax = 0` on the returned
 * row tells an insert from an update. Counts saturate at the column's maximum.
 */
export async function addDenials(
  db: Db,
  runId: string,
  rows: readonly DenialInput[],
  actor: Actor,
): Promise<{ added: number }> {
  const denials = foldDenials(rows);
  if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
  return db.atomic(async (t) => {
    const runs = await t.query<{ work_item_id: string }>('SELECT work_item_id FROM runs WHERE id = $1 FOR UPDATE', [
      runId,
    ]);
    const run = runs[0];
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    if (denials.length === 0) return { added: 0 };

    const upserted = await t.query<{ host: string; port: number; internal: boolean; inserted: boolean }>(
      `INSERT INTO egress_denials (run_id, host, port, internal, count)
       SELECT $1, d.host, d.port, d.internal, d.count
         FROM unnest($2::text[], $3::int[], $4::boolean[], $5::int[]) AS d(host, port, internal, count)
       ON CONFLICT (run_id, host, port) DO UPDATE
         SET count = least(egress_denials.count::bigint + EXCLUDED.count, ${INT_MAX})::int,
             internal = egress_denials.internal OR EXCLUDED.internal
       RETURNING host, port, internal, (xmax = 0) AS inserted`,
      [
        runId,
        denials.map((d) => d.host),
        denials.map((d) => d.port),
        denials.map((d) => d.internal),
        denials.map((d) => d.count),
      ],
    );
    const total = denials.reduce((n, d) => n + d.count, 0);
    await t.query(
      `UPDATE runs SET egress_denied = least(egress_denied::bigint + $2::bigint, ${INT_MAX})::int WHERE id = $1`,
      [runId, total],
    );

    const added = upserted
      .filter((r) => r.inserted)
      .map((r) => ({ host: r.host, port: Number(r.port), internal: r.internal }))
      .sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : a.port - b.port));
    for (const d of added) {
      await appendLog(t, {
        event: 'egress.denied',
        data: { host: d.host, port: d.port, internal: d.internal },
        workItemId: run.work_item_id,
        runId,
        stepId: null,
        decision: 'refused',
        reason: null,
        actor,
      });
    }
    return { added: added.length };
  });
}

function validDate(d: Date, what: string): Date {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new StoreInputError('denial', `${what} must be a date`);
  return d;
}

export async function deniedDigestRows(db: Db, i: { from: Date; to: Date }): Promise<DeniedDigest> {
  const from = validDate(i.from, 'from');
  const to = validDate(i.to, 'to');
  const rows = await db.query<{ total: string; internal: string; runs: number }>(
    `SELECT coalesce(sum(count), 0)::bigint AS total,
            coalesce(sum(count) FILTER (WHERE internal), 0)::bigint AS internal,
            count(DISTINCT run_id)::int AS runs
       FROM egress_denials WHERE first_at >= $1 AND first_at < $2`,
    [from, to],
  );
  const r = rows[0];
  return { total: Number(r?.total ?? 0), internal: Number(r?.internal ?? 0), runs: r?.runs ?? 0 };
}
