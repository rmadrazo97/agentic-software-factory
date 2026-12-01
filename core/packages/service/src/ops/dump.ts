// The nightly encrypted dump (plan-v0.8 3.1, inv-82; request ahead-v08-ops 5). At `dump.at` (UTC)
// in the service, and as `factory-admin dump [--if-older-hours N]` (install.sh's first dump):
// a REPEATABLE READ snapshot, every table counted in it, `pg_dump --snapshot` piped through
// `age -r <recipient>…` straight into `DumpStore.put(dumpName(now))`. Nothing touches disk and the
// host holds only recipients: what leaves is `age`, which the host cannot read (the store refuses
// anything else, before a byte leaves). Then a `dump.stored` row with the ciphertext's SHA-256 as it
// left (security review 4: the restore check restores only bytes with that digest) and
// `factory_state.last_dump_{at,name,counts}`, which the restore check compares against and health reports.
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { type DeployDump, dumpName, type Store } from '@asf/api';
import { type DumpStore, DumpStoreError } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { DbToolError, type DbTools } from './db-tools.js';
import { ageHours, dumpDue } from './rules.js';

export type DumpOutcome =
  | { status: 'done'; name: string; tables: number }
  | { status: 'skipped'; ageHours: number }
  | {
      status: 'failed';
      reason:
        | 'no-dump-config'
        | 'snapshot'
        | 'dump'
        | 'encrypt'
        | 'store-refused'
        | 'store-exists'
        | 'store-denied'
        | 'store-unavailable';
    };

export interface DumpDeps {
  /** `DeployConfig.dump`; absent: no dump (and so no restore check can pass). */
  dump: Pick<DeployDump, 'recipients' | 'at'> | undefined;
  store: Pick<Store, 'getFactoryState' | 'setOpsState' | 'appendLog'>;
  dumpStore: DumpStore;
  tools: DbTools;
  now: () => Date;
  log: ServiceLogger;
}

function storeReason(e: unknown): Extract<DumpOutcome, { status: 'failed' }>['reason'] {
  if (e instanceof DumpStoreError) {
    if (e.code === 'refused') return 'store-refused';
    if (e.code === 'exists') return 'store-exists';
    if (e.code === 'denied') return 'store-denied';
  }
  return 'store-unavailable';
}

/** One dump now. `ifOlderHours`: skip when the last one is younger (install.sh passes 20). */
export async function runDump(d: DumpDeps, o: { ifOlderHours?: number } = {}): Promise<DumpOutcome> {
  if (!d.dump) return { status: 'failed', reason: 'no-dump-config' };
  const at = d.now();
  if (o.ifOlderHours !== undefined) {
    const state = await d.store.getFactoryState();
    const age = ageHours(state.lastDumpAt ?? null, at);
    if (age !== null && age < o.ifOlderHours) return { status: 'skipped', ageHours: age };
  }
  let snap: Awaited<ReturnType<DbTools['snapshot']>>;
  try {
    snap = await d.tools.snapshot();
  } catch {
    return { status: 'failed', reason: 'snapshot' };
  }
  const name = dumpName(at);
  // The ciphertext's digest as it leaves (every byte the store reads passes the hash first).
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    const { data, done } = d.tools.dumpEncrypted(snap.id, d.dump.recipients);
    const hashed = new PassThrough();
    data.on('data', (c: Buffer) => {
      hash.update(c);
      bytes += c.length;
    });
    data.on('error', (e) => hashed.destroy(e));
    data.pipe(hashed);
    const [put, tool] = await Promise.allSettled([d.dumpStore.put(name, hashed), done]);
    // A tool failure explains a store `source` refusal: report the tool.
    if (tool.status === 'rejected') {
      return {
        status: 'failed',
        reason: tool.reason instanceof DbToolError && tool.reason.code === 'encrypt' ? 'encrypt' : 'dump',
      };
    }
    if (put.status === 'rejected') return { status: 'failed', reason: storeReason(put.reason) };
  } finally {
    await snap.release().catch(() => d.log.warn('ops.dump_release_failed'));
  }
  // The digest first: a dump `factory_state` names always has its `dump.stored` row (a crash in
  // between leaves the older dump named, which has its own).
  await d.store.appendLog({
    event: 'dump.stored',
    data: { name, sha256: hash.digest('hex'), bytes },
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: 'service',
  });
  await d.store.setOpsState({ lastDump: { at, name, counts: snap.counts } });
  return { status: 'done', name, tables: Object.keys(snap.counts).length };
}

/** Retry a failed nightly dump at most this often. */
export const DUMP_RETRY_MS = 60 * 60_000;

export interface DumpScheduler {
  /** Dumps when the nightly slot has passed with no dump since; one at a time. */
  tick(): Promise<DumpOutcome | null>;
}

/** The nightly dump, driven by the ops tick (`ops/index.ts`). */
export function createDumpScheduler(d: DumpDeps): DumpScheduler {
  let running: Promise<DumpOutcome | null> | null = null;
  let lastFailure: Date | null = null;

  async function once(): Promise<DumpOutcome | null> {
    if (!d.dump) return null;
    const now = d.now();
    if (lastFailure && now.getTime() - lastFailure.getTime() < DUMP_RETRY_MS) return null;
    const state = await d.store.getFactoryState();
    if (!dumpDue(d.dump.at, state.lastDumpAt ?? null, now)) return null;
    const r = await runDump(d);
    if (r.status === 'done') {
      lastFailure = null;
      d.log.info('ops.dump_done', { tables: r.tables });
    } else if (r.status === 'failed') {
      lastFailure = now;
      d.log.error('ops.dump_failed', { reason: r.reason });
    }
    return r;
  }

  return {
    tick() {
      running ??= once().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
