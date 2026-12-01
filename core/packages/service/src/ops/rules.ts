// The pure rules of V8-11's service half (plan-v0.8 3.1, inv-82; request ahead-v08-ops 5): the
// restore check's comparison, the install gate and the health ages. `ops/dump.ts`, `ops/restore.ts`
// and `health.ts` (wave B) call them.
import { PATCH_STALE_DAYS } from '@asf/release';

export { PATCH_STALE_DAYS };
/** Table → row count, taken in the dump's own snapshot (`pg_dump --snapshot`). */
export type RowCounts = Readonly<Record<string, number>>;

/**
 * The restore check's comparison (plan 3.1: "compares row counts"): every table counted when the
 * dump was taken must exist in the scratch restore with exactly that many rows, and the restore
 * holds no table the dump did not count. Empty `expected` fails (`tables: 0` proves nothing).
 */
export function compareRowCounts(
  expected: RowCounts,
  restored: RowCounts,
): { ok: boolean; tables: number; mismatched: string[] } {
  const names = [...new Set([...Object.keys(expected), ...Object.keys(restored)])].sort();
  const mismatched = names.filter((t) => expected[t] === undefined || restored[t] !== expected[t]);
  return { ok: Object.keys(expected).length > 0 && mismatched.length === 0, tables: names.length, mismatched };
}

/**
 * The install gate (plan 3.1, inv-82's runtime half): until one restore check has passed
 * (`factory_state.restore_checked_at`), no lane but `session` starts: `install-incomplete`.
 */
export function installGate(lane: string, restoreCheckedAt: Date | null): 'install-incomplete' | null {
  return restoreCheckedAt === null && lane !== 'session' ? 'install-incomplete' : null;
}

/** The health fields of 3.1 this rung feeds (`GET /healthz`): ages in whole hours, null = never. */
export interface OpsHealth {
  lastDumpAgeHours: number | null;
  restoreCheckAgeHours: number | null;
}

export function ageHours(at: Date | null, now: Date): number | null {
  return at === null ? null : Math.max(0, Math.floor((now.getTime() - at.getTime()) / 3_600_000));
}

/**
 * The nightly slot (`DeployConfig.dump.at`, `HH:MM` UTC): the latest slot at or before `now`. A
 * dump is due when none was taken since that slot (so a service down at the slot dumps on start).
 */
export function dumpDue(at: string, lastDumpAt: Date | null, now: Date): boolean {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(at);
  if (!m) return false;
  const slot = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Number(m[1]), Number(m[2])),
  );
  if (slot.getTime() > now.getTime()) slot.setUTCDate(slot.getUTCDate() - 1);
  return lastDumpAt === null || lastDumpAt.getTime() < slot.getTime();
}

/**
 * `patch.stale` for the image (OP-2: counted from the day the release was offered, `offered_at`):
 * due when the offered release is not the one running and the offer is at least 14 days old. The
 * offer is the image digest the update bot's pull request pins (decision 63), matched against the
 * running image's digest (`ASF_SERVICE_IMAGE`), or a release name matched against `ASF_RELEASE`. An
 * unknown running release or digest counts as not running it: fail closed.
 */
export function patchStaleOf(
  running: { release: string | null; digest: string | null },
  offered: { release: string | null; at: Date | null },
  now: Date,
): { component: 'image'; ageDays: number } | null {
  if (offered.release === null || offered.at === null) return null;
  const runs = offered.release.startsWith('sha256:') ? running.digest : running.release;
  if (runs === offered.release) return null;
  const ageDays = Math.max(0, Math.floor((now.getTime() - offered.at.getTime()) / 86_400_000));
  return ageDays >= PATCH_STALE_DAYS ? { component: 'image', ageDays } : null;
}
