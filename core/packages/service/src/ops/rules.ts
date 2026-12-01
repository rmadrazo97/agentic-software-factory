// The pure rules of V8-11's service half (plan-v0.8 3.1, inv-82; request ahead-v08-ops 5): the
// restore check's comparison, the install gate and the health ages. `ops/dump.ts`, `ops/restore.ts`
// and `health.ts` (wave B) call them.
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
