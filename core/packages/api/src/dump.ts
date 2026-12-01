// v0.8 (plan-v0.8 3.1, inv-82; request ahead-v08-ops 1, 3, 4): the dump's pure rules, shared by
// `DeployConfig.dump` (deploy.ts), `install.restore_checked` (launch.ts), the `DumpStore` seam
// (seams re-exports them; every store refuses what `checkAgeHeader` refuses) and the service's
// `ops/**`. A store accepts only a binary `age` v1 file to X25519 recipients: a clear dump never
// leaves the host, and no host file, config or log may hold an identity (`AGE_IDENTITY_MARK`).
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

/** Why a restore check failed (`install.restore_checked.failure`); codes only. */
export const RESTORE_CHECK_FAILURES = [
  'no-dump',
  'identity',
  'decrypt',
  'restore',
  'counts',
  'store-unavailable',
  'store-denied',
  /**
   * v0.8 security review 4: the stored ciphertext is not the one the service wrote (its SHA-256 at
   * dump time, `dump.stored`), or no such record exists: nothing was restored.
   */
  'digest',
  /** The ciphertext is over `RESTORE_MAX_BYTES` (it is held in memory to check its digest first). */
  'too-large',
] as const;
export type RestoreCheckFailure = (typeof RESTORE_CHECK_FAILURES)[number];
