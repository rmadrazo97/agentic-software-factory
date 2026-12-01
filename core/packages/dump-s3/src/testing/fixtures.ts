// Test data for dump-s3: real `age` files when the `age` binary is installed. The synthetic files,
// the clear and wrongly-encrypted forms and the streams are the seam's (`@asf/seams/contract`).
import { spawnSync } from 'node:child_process';

export {
  ageFile,
  armoredAge,
  clearDump,
  clearSqlDump,
  failingStream,
  readAll,
  scryptAgeFile,
  sshAgeFile,
  streamOf,
} from '@asf/seams/contract';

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
