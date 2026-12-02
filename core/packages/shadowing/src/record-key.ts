// The take record's MAC (v1.x fix-cht-shd; security review w23 finding 5). The record
// (`<take>/private/take.json`) lists the raw files `cleanTake` deletes, the raw paths SHD-2 checks
// and the prep's flags, and it sits beside the drafting session's folder, owned by the same user.
// A session driven by injected text could rewrite it: name another file for `clean` to delete, empty
// `rawPaths` (turning SHD-2's check off) or set `flags`. So the prep MACs the record (HMAC-SHA256)
// under a per-machine key kept outside every take folder, in the person's config folder
// (`LOCAL_FILES.shadowTakeKey`, 0600 in a 0700 folder), and every reader refuses a record whose
// MAC does not verify. The MAC also binds the take folder's real path, so a valid record copied into
// another take does not verify there.
//
// Residual (recorded as open in the notes): the key is only as safe as the session's reach. The
// drafting session's permission config (an open SHD spike) must keep it out of `~/.config/asf`.
import { createHmac, randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LOCAL_FILES } from '@asf/api';
import { refusal, ShadowingRefused } from './refusal.js';

const KEY_RE = /^[0-9a-f]{64}$/;
const MAC_RE = /^[0-9a-f]{64}$/;

function keyFile(keyHome: string): string {
  return join(keyHome, LOCAL_FILES.shadowTakeKey);
}

async function readKey(file: string): Promise<Buffer> {
  const st = await lstat(file);
  // A regular file the person alone can read and write (a link or a wide mode is refused).
  if (!st.isFile() || (st.mode & 0o077) !== 0) {
    throw new ShadowingRefused([refusal('take-key-invalid', 'the take record key file must be a 0600 regular file')]);
  }
  const text = (await readFile(file, 'utf8')).trim();
  if (!KEY_RE.test(text)) {
    throw new ShadowingRefused([refusal('take-key-invalid', 'the take record key file holds no valid key')]);
  }
  return Buffer.from(text, 'hex');
}

/** The per-machine key; `create` makes it on first use (the prep), else a missing key refuses. */
export async function takeRecordKey(keyHome: string, create: boolean): Promise<Buffer> {
  const file = keyFile(keyHome);
  try {
    return await readKey(file);
  } catch (e) {
    if (e instanceof ShadowingRefused) throw e;
    if ((e as { code?: unknown }).code !== 'ENOENT' || !create) {
      throw new ShadowingRefused([
        refusal('take-key-missing', 'no take record key on this machine: this take was not prepared here'),
      ]);
    }
  }
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'EEXIST') throw e;
  }
  return readKey(file);
}

/**
 * Equal digests, compared through a second HMAC under a fresh random key (the double-HMAC check):
 * an early mismatch tells an observer nothing about the MAC.
 */
function sameDigest(a: Buffer, b: Buffer): boolean {
  const k = randomBytes(32);
  return createHmac('sha256', k).update(a).digest().equals(createHmac('sha256', k).update(b).digest());
}

/** The fields the MAC covers, in a fixed order (whatever order or extra keys the file has). */
function macInput(takeDir: string, r: Record<string, unknown>): string {
  const media = Array.isArray(r.rawMedia)
    ? r.rawMedia.map((m) => {
        const x = (m ?? {}) as Record<string, unknown>;
        return [x.path ?? null, x.dev ?? null, x.ino ?? null, x.size ?? null];
      })
    : null;
  return JSON.stringify([
    'asf.shadowing.take-mac.v1',
    takeDir,
    r.marker ?? null,
    r.takeId ?? null,
    media,
    r.rawPaths ?? null,
    r.flags ?? null,
  ]);
}

/** The record as written: its fields and the MAC over them and the take folder's real path. */
export function sealTakeRecord<R extends object>(key: Buffer, takeDir: string, record: R): R & { mac: string } {
  const mac = createHmac('sha256', key)
    .update(macInput(takeDir, record as Record<string, unknown>))
    .digest('hex');
  return { ...record, mac };
}

/**
 * Parses and verifies a record read from `takeDir` (its real path). Refuses `take-record-forged`
 * when the MAC is missing or does not verify: nothing in such a record is trusted.
 */
export function openTakeRecord(key: Buffer, takeDir: string, text: string): Record<string, unknown> {
  let r: unknown;
  try {
    r = JSON.parse(text);
  } catch {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  if (r === null || typeof r !== 'object' || Array.isArray(r)) {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  const { mac, ...fields } = r as Record<string, unknown>;
  const want = createHmac('sha256', key).update(macInput(takeDir, fields)).digest();
  const ok = typeof mac === 'string' && MAC_RE.test(mac) && sameDigest(Buffer.from(mac, 'hex'), want);
  if (!ok) {
    throw new ShadowingRefused([
      refusal('take-record-forged', 'the take record was changed after the prep (its MAC does not verify)'),
    ]);
  }
  return fields;
}
