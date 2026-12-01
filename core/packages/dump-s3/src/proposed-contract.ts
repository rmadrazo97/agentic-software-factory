// Proposed contract for plan v0.8 §5 (`DumpStore`) and the parts of 3.1 the service half of V8-11
// (`service/src/ops/{dump,restore}.ts`, `health.ts`, wave B) needs from this rung. Defined here,
// built ahead of V8-0; the exact diff is `core/.build/requests/ahead-v08-ops.md`. Once V8-0 lands
// these in `@asf/seams` / `@asf/api`, this file becomes re-exports and nothing else changes.
//
// Everything here is pure and imports nothing but zod: the service may not import an adapter
// (dependency-cruiser `only-wiring-imports-adapters`), so what `ops/**` calls must live in seams/api.
import type { Readable } from 'node:stream';
import { z } from 'zod';

// ---- seams/src/types.ts --------------------------------------------------------------------------

/**
 * Where the nightly encrypted dump goes (plan v0.8 3.1, §5). Storage the client names; one adapter,
 * `dump-s3`. Every byte a `DumpStore` accepts is already `age`-encrypted on the host (inv-82): `put`
 * refuses anything else before a byte leaves, and `get` refuses an object that is not `age` either.
 */
export interface DumpStore {
  /** Stores `data` as `name` (`DUMP_NAME_RE`). Never overwrites: an existing name is `exists`. */
  put(name: string, data: Readable): Promise<void>;
  /** The newest stored dump (storage's own time, ties broken by name), or null when none. */
  latest(): Promise<{ name: string; at: Date } | null>;
  /** The stored bytes of `name`, still encrypted. Unknown name: `not-found`. */
  get(name: string): Promise<Readable>;
}

// ---- seams/src/errors.ts -------------------------------------------------------------------------

export const DUMP_STORE_ERRORS = ['refused', 'exists', 'not-found', 'denied', 'unavailable'] as const;
export type DumpStoreErrorCode = (typeof DUMP_STORE_ERRORS)[number];

/**
 * Why `put` (or `get`) refused. Codes only, never data. `source`: the stream itself failed (the
 * dump process died); whatever was started is abandoned and no object appears under the name.
 */
export const DUMP_REFUSALS = ['name', 'empty', 'not-age', 'age-recipient', 'too-large', 'source'] as const;
export type DumpRefusal = (typeof DUMP_REFUSALS)[number];

/**
 * A `DumpStore` failure. `refused`: the store's own check said no (a bad name, data that is not
 * `age`, data too large), nothing was sent. `exists`: the name is taken. `not-found`: no such dump.
 * `denied`: storage refused the credential or the prefix. `unavailable`: storage could not be reached
 * or answered with a server error. The message holds codes only (no key, no bytes, no URL query).
 */
export class DumpStoreError extends Error {
  override readonly name = 'DumpStoreError';
  constructor(
    readonly code: DumpStoreErrorCode,
    readonly reason: DumpRefusal | string,
  ) {
    super(`dump store ${code}: ${reason}`);
  }
}

// ---- seams (pure; moved with the seam) -----------------------------------------------------------

/** A dump name: one path segment, no leading dot, at most 128 characters. */
export const DUMP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isDumpName(name: string): boolean {
  return DUMP_NAME_RE.test(name) && !name.includes('..');
}

/** The service's dump name for a time: `asf-20261201T023000Z.dump.age` (UTC, sortable). */
export function dumpName(at: Date): string {
  const s = at.toISOString(); // 2026-12-01T02:30:00.000Z
  return `asf-${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}T${s.slice(11, 13)}${s.slice(14, 16)}${s.slice(17, 19)}Z.dump.age`;
}

/** The first line of every binary `age` v1 file (age-encryption.org/v1 format spec). */
export const AGE_MAGIC = 'age-encryption.org/v1\n';
/** The marker of an `age` identity (the private half). No host file, config or log may hold one. */
export const AGE_IDENTITY_MARK = 'AGE-SECRET-KEY-1';
/** An `age` X25519 recipient (the public half): `age1` + 58 bech32 characters. */
export const AGE_RECIPIENT_RE = /^age1[02-9ac-hj-np-z]{58}$/;
/** The header is read at most this far; a longer one is refused (`not-age`). */
export const AGE_HEADER_MAX = 64 * 1024;

export type AgeHeaderCheck =
  | { ok: true; headerBytes: number; stanzas: number }
  | { ok: false; reason: 'need-more' }
  | { ok: false; reason: 'not-age' | 'age-recipient' };

const B64 = /^[A-Za-z0-9+/]*$/;

/**
 * Checks that `bytes` start with a complete binary `age` v1 header whose every recipient stanza is
 * X25519 (key held off the host by the client's vault) or grease, with at least one X25519 stanza.
 * Refused as `age-recipient`: `scrypt` (a passphrase the host would need to know to write it) and
 * every other stanza type (SSH keys, plugins). Refused as `not-age`: clear text, armored `age`,
 * a malformed header. `need-more`: the header is not complete yet within `bytes`.
 */
export function checkAgeHeader(bytes: Uint8Array): AgeHeaderCheck {
  const magic = Buffer.from(AGE_MAGIC, 'latin1');
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, AGE_HEADER_MAX));
  const n = Math.min(head.length, magic.length);
  if (!head.subarray(0, n).equals(magic.subarray(0, n))) return { ok: false, reason: 'not-age' };
  if (head.length < magic.length) return need(bytes);
  let pos = magic.length;
  let stanzas = 0;
  let x25519 = 0;
  for (;;) {
    const nl = head.indexOf(0x0a, pos);
    if (nl < 0) return need(bytes);
    const line = head.subarray(pos, nl).toString('latin1');
    pos = nl + 1;
    if (line.startsWith('--- ')) {
      const mac = line.slice(4);
      if (mac.length !== 43 || !B64.test(mac)) return { ok: false, reason: 'not-age' };
      if (stanzas === 0) return { ok: false, reason: 'not-age' };
      if (x25519 === 0) return { ok: false, reason: 'age-recipient' };
      return { ok: true, headerBytes: pos, stanzas };
    }
    if (!line.startsWith('-> ')) return { ok: false, reason: 'not-age' };
    const args = line.slice(3).split(' ');
    const type = args[0] ?? '';
    if (!/^[\x21-\x7e]+$/.test(type) || args.some((a) => !/^[\x21-\x7e]+$/.test(a))) {
      return { ok: false, reason: 'not-age' };
    }
    if (type === 'X25519') {
      if (args.length !== 2 || args[1]?.length !== 43 || !B64.test(args[1])) return { ok: false, reason: 'not-age' };
      x25519 += 1;
    } else if (!type.endsWith('-grease')) {
      return { ok: false, reason: 'age-recipient' };
    }
    stanzas += 1;
    // The stanza body: base64 lines of 64 characters, ended by the first shorter line (maybe empty).
    for (;;) {
      const bl = head.indexOf(0x0a, pos);
      if (bl < 0) return need(bytes);
      const body = head.subarray(pos, bl).toString('latin1');
      pos = bl + 1;
      if (body.length > 64 || !B64.test(body)) return { ok: false, reason: 'not-age' };
      if (body.length < 64) break;
    }
  }
}

function need(bytes: Uint8Array): AgeHeaderCheck {
  return bytes.byteLength >= AGE_HEADER_MAX ? { ok: false, reason: 'not-age' } : { ok: false, reason: 'need-more' };
}

// ---- api/src/config.ts: DeployConfig.dump --------------------------------------------------------

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const PREFIX_RE = /^[a-z0-9][a-z0-9._-]{0,62}(\/[a-z0-9][a-z0-9._-]{0,62}){0,3}$/;
const REGION_RE = /^[a-z]{2}(-[a-z0-9]+){1,3}$/;

/**
 * `DeployConfig.dump` (plan v0.8 3.1, inv-82). Strict: there is no field for an `age` identity, a
 * key, a token or a secret, and no string in it may hold an identity. The credential is the host's
 * instance role (limited to put, get and list on `prefix`), so the config names none. `at` is the
 * nightly time in UTC. `endpoint` is for S3-compatible storage; absent means AWS S3 in `region`.
 */
export const DeployDumpConfigSchema = z
  .object({
    adapter: z.literal('s3'),
    bucket: z.string().regex(BUCKET_RE),
    prefix: z.string().regex(PREFIX_RE),
    region: z.string().regex(REGION_RE),
    endpoint: z
      .url({ protocol: /^https$/ })
      .refine((u) => {
        const p = new URL(u);
        return !p.username && !p.password && !p.search && !p.hash && (p.pathname === '/' || p.pathname === '');
      }, 'an origin only: no credentials, path, query or fragment')
      .optional(),
    recipients: z.array(z.string().regex(AGE_RECIPIENT_RE)).min(1).max(4),
    at: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (JSON.stringify(c).toUpperCase().includes(AGE_IDENTITY_MARK)) {
      ctx.addIssue({ code: 'custom', message: 'an age identity never belongs in the host config (inv-82)' });
    }
  });
export type DeployDumpConfig = z.infer<typeof DeployDumpConfigSchema>;

// ---- api/src/events.ts: `install.restore_checked` ------------------------------------------------

export const RESTORE_CHECK_FAILURES = [
  'no-dump',
  'identity',
  'decrypt',
  'restore',
  'counts',
  'store-unavailable',
  'store-denied',
] as const;
export type RestoreCheckFailure = (typeof RESTORE_CHECK_FAILURES)[number];

/**
 * The run-log row `factory-admin restore --check` writes (plan §5 `events.ts`). Codes and numbers
 * only: the dump's name, how many tables were compared and how many differed. Never a key, a path,
 * a row or a table's content.
 */
export const InstallRestoreCheckedSchema = z
  .object({
    ok: z.boolean(),
    dump: z.string().regex(DUMP_NAME_RE).nullable(),
    tables: z.number().int().nonnegative(),
    mismatched: z.number().int().nonnegative(),
    failure: z.enum(RESTORE_CHECK_FAILURES).nullable(),
  })
  .strict()
  .refine((e) => e.ok === (e.failure === null), 'ok exactly when there is no failure');
export type InstallRestoreChecked = z.infer<typeof InstallRestoreCheckedSchema>;

// ---- service/src/ops (pure rules the wave-B service half calls) ----------------------------------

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
