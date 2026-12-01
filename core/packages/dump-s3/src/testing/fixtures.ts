// Test data for the dump seam: `age` files (synthetic, and real when the `age` binary is
// installed), the clear-text and wrongly-encrypted forms a dump store must refuse, and streams.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { AGE_MAGIC } from '../proposed-contract.js';

const raw64 = (n: number) => randomBytes(n).toString('base64').replace(/=+$/, '');

/** A well-formed binary `age` header to one X25519 recipient (random values), then `payload`. */
export function ageFile(payload: Buffer = randomBytes(64), opts: { grease?: boolean; recipients?: number } = {}) {
  const stanzas: string[] = [];
  for (let i = 0; i < (opts.recipients ?? 1); i += 1) stanzas.push(`-> X25519 ${raw64(32)}\n${raw64(32)}\n`);
  // A grease stanza whose body spans two lines (a full 64-character line, then a short one).
  if (opts.grease) stanzas.push(`-> 7v-grease abc\n${raw64(48)}\n${raw64(10)}\n`);
  return Buffer.concat([Buffer.from(`${AGE_MAGIC}${stanzas.join('')}--- ${raw64(32)}\n`, 'latin1'), payload]);
}

/** A passphrase (`scrypt`) `age` file: the host would have to know the passphrase to write it. */
export function scryptAgeFile(payload: Buffer = randomBytes(64)): Buffer {
  return Buffer.concat([
    Buffer.from(`${AGE_MAGIC}-> scrypt ${raw64(16)} 18\n${raw64(32)}\n--- ${raw64(32)}\n`, 'latin1'),
    payload,
  ]);
}

/** An `age` file to an SSH key: a recipient type the host config cannot name. */
export function sshAgeFile(): Buffer {
  return Buffer.concat([
    Buffer.from(`${AGE_MAGIC}-> ssh-ed25519 AbCdEf ${raw64(32)}\n${raw64(32)}\n--- ${raw64(32)}\n`, 'latin1'),
    randomBytes(32),
  ]);
}

/** Armored `age` (PEM-like): not the one form a store accepts. */
export const armoredAge = (): Buffer =>
  Buffer.from(
    `-----BEGIN AGE ENCRYPTED FILE-----\n${randomBytes(90).toString('base64')}\n-----END AGE ENCRYPTED FILE-----\n`,
  );

/** What `pg_dump --format=custom` writes first: a clear-text dump. */
export const clearDump = (): Buffer =>
  Buffer.concat([Buffer.from('PGDMP\x01\x10\x00\x04\x08\x08\x01\x01'), randomBytes(200)]);

/** A plain SQL dump, with a recognisable canary row. */
export const clearSqlDump = (canary: string): Buffer =>
  Buffer.from(`--\n-- PostgreSQL database dump\n--\nCOPY public.work_items (key) FROM stdin;\n${canary}\n\\.\n`);

/** A readable that yields `data` in chunks of `size` bytes (default: one chunk). */
export function streamOf(data: Buffer, size = data.length || 1): Readable {
  const chunks: Buffer[] = [];
  for (let i = 0; i < data.length; i += size) chunks.push(data.subarray(i, i + size));
  return Readable.from(chunks, { objectMode: false });
}

/** A readable that yields `first`, then fails (a dump process that died). */
export function failingStream(first: Buffer): Readable {
  return Readable.from(
    (async function* () {
      yield first;
      throw new Error('pg_dump exited 1');
    })(),
    { objectMode: false },
  );
}

export async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

/** True when the `age` and `age-keygen` binaries are installed (CI may not have them). */
export function hasAge(): boolean {
  return (
    spawnSync('age', ['--version'], { encoding: 'utf8' }).status === 0 &&
    spawnSync('age-keygen', ['--help'], { encoding: 'utf8' }).error === undefined
  );
}

/** A fresh key pair from `age-keygen` (the identity stays in this process). */
export function ageKeyPair(): { recipient: string; identity: string } {
  const out = spawnSync('age-keygen', [], { encoding: 'utf8' });
  const recipient = /public key: (age1[0-9a-z]+)/.exec(out.stdout + out.stderr)?.[1];
  const identity = out.stdout.split('\n').find((l) => l.startsWith('AGE-SECRET-KEY-1'));
  if (!recipient || !identity) throw new Error('age-keygen gave no key pair');
  return { recipient, identity };
}

/** Real `age` encryption to `recipient`, as the host's dump job does. */
export function ageEncrypt(data: Buffer, recipient: string): Buffer {
  const r = spawnSync('age', ['-r', recipient], { input: data });
  if (r.status !== 0) throw new Error('age failed');
  return r.stdout;
}

/** Real `age` decryption with an identity given on a pipe (never a file), as the restore check does. */
export function ageDecrypt(data: Buffer, identity: string): Buffer {
  const r = spawnSync('bash', ['-c', 'age -d -i <(printf "%s\\n" "$ID") '], {
    input: data,
    env: { PATH: process.env.PATH ?? '', ID: identity },
  });
  if (r.status !== 0) throw new Error('age -d failed');
  return r.stdout;
}
