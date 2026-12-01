// The restore check (plan-v0.8 3.1, inv-82; request ahead-v08-ops 5): `factory-admin restore
// --check --identity -`. The client's contact pipes the `age` identity in; it stays in memory,
// reaches `age -d` on a pipe and is zeroed after. `latest()` → `get()` → decrypt → `pg_restore`
// into a scratch database on the same server → its row counts against those taken in the dump's
// own snapshot (`factory_state.last_dump_counts`, only when the names match) → one
// `install.restore_checked` row, and `restore_checked_at` when it passed. Until one has passed, no
// lane but `session` starts (`installGate`). The scratch database is always dropped.
import type { RestoreCheckedData, RestoreCheckFailure, Store } from '@asf/api';
import { type DumpStore, DumpStoreError } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { DbToolError, type DbTools } from './db-tools.js';
import { compareRowCounts } from './rules.js';

/** An identity file is small: one or a few `AGE-SECRET-KEY-1…` lines and comments. */
export const IDENTITY_MAX_BYTES = 64 * 1024;
const IDENTITY_LINE = /^AGE-SECRET-KEY-1[02-9AC-HJ-NP-Z]{58}$/;

/**
 * The identity lines of an `age` identity file (comments and blank lines dropped), or null when
 * the bytes are not one: anything else, too large, or no identity at all.
 */
export function identityLines(bytes: Buffer): Buffer | null {
  if (bytes.length === 0 || bytes.length > IDENTITY_MAX_BYTES) return null;
  const keep: string[] = [];
  for (const raw of bytes.toString('latin1').split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '' || line.startsWith('#')) continue;
    if (!IDENTITY_LINE.test(line)) return null;
    keep.push(line);
  }
  return keep.length === 0 ? null : Buffer.from(`${keep.join('\n')}\n`, 'latin1');
}

export interface RestoreDeps {
  store: Pick<Store, 'getFactoryState' | 'setOpsState' | 'appendLog'>;
  dumpStore: DumpStore;
  tools: DbTools;
  now: () => Date;
  log: ServiceLogger;
}

function storeFailure(e: unknown): RestoreCheckFailure {
  if (e instanceof DumpStoreError) {
    if (e.code === 'not-found') return 'no-dump';
    if (e.code === 'denied') return 'store-denied';
  }
  return 'store-unavailable';
}

async function check(d: RestoreDeps, identity: Buffer | null): Promise<RestoreCheckedData> {
  const fail = (failure: RestoreCheckFailure, dump: string | null = null, tables = 0, mismatched = 0) =>
    ({ ok: false, dump, tables, mismatched, failure }) satisfies RestoreCheckedData;
  if (identity === null) return fail('identity');
  let latest: { name: string; at: Date } | null;
  try {
    latest = await d.dumpStore.latest();
  } catch (e) {
    return fail(storeFailure(e));
  }
  if (latest === null) return fail('no-dump');
  const name = latest.name;
  let restored: Readonly<Record<string, number>>;
  try {
    let encrypted: Awaited<ReturnType<DumpStore['get']>>;
    try {
      encrypted = await d.dumpStore.get(name);
    } catch (e) {
      return fail(storeFailure(e), name);
    }
    try {
      restored = await d.tools.restoreScratch(encrypted, identity);
    } catch (e) {
      return fail(e instanceof DbToolError && e.code === 'decrypt' ? 'decrypt' : 'restore', name);
    }
  } finally {
    await d.tools.dropScratch().catch(() => d.log.warn('ops.restore_scratch_kept'));
  }
  const state = await d.store.getFactoryState();
  const tables = Object.keys(restored).length;
  // Counts taken in another dump's snapshot prove nothing about this one.
  if (state.lastDumpName !== name || !state.lastDumpCounts) return fail('counts', name, tables);
  const c = compareRowCounts(state.lastDumpCounts, restored);
  if (!c.ok) return fail('counts', name, c.tables, c.mismatched.length);
  return { ok: true, dump: name, tables: c.tables, mismatched: 0, failure: null };
}

/**
 * Runs the check with the identity file's bytes (zeroed before this returns) and records it. The
 * row holds the dump's name and numbers only; never a key, a path, a table name or a row.
 */
export async function runRestoreCheck(d: RestoreDeps, identityFile: Buffer): Promise<RestoreCheckedData> {
  const identity = identityLines(identityFile);
  identityFile.fill(0);
  let data: RestoreCheckedData;
  try {
    data = await check(d, identity);
  } finally {
    identity?.fill(0);
  }
  await d.store.appendLog({
    event: 'install.restore_checked',
    data,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: data.ok ? 'ok' : 'failed',
    reason: null,
    actor: 'service',
  });
  if (data.ok) await d.store.setOpsState({ restoreCheckedAt: d.now() });
  return data;
}
