// The shared private-file reader (review m3): checks on the open descriptor, no symlink, no FIFO
// hang, mode, owner, size and the parent folder.
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrivateFileError, readPrivateFileChecked } from './private-file.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-private-file-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function problemOf(p: Promise<unknown>): Promise<string | null> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  return e instanceof PrivateFileError ? e.problem : e === null ? null : 'other';
}

async function file(name: string, content = 'secret\n', mode = 0o600): Promise<string> {
  const p = join(dir, name);
  await writeFile(p, content);
  await chmod(p, mode);
  return p;
}

describe('readPrivateFileChecked', () => {
  it('reads a 0600 file in a private folder', async () => {
    const p = await file('ok');
    expect((await readPrivateFileChecked(p)).toString()).toBe('secret\n');
  });

  it('refuses a missing file, a symlink, a folder and a wide mode', async () => {
    expect(await problemOf(readPrivateFileChecked(join(dir, 'none')))).toBe('missing');
    const target = await file('target');
    await symlink(target, join(dir, 'link'));
    expect(await problemOf(readPrivateFileChecked(join(dir, 'link')))).toBe('symlink');
    await mkdir(join(dir, 'sub'), { mode: 0o700 });
    expect(await problemOf(readPrivateFileChecked(join(dir, 'sub')))).toBe('not-a-file');
    expect(await problemOf(readPrivateFileChecked(await file('wide', 'x', 0o640)))).toBe('mode');
  });

  it('a FIFO is refused at once instead of hanging the reader', async () => {
    const p = join(dir, 'fifo');
    execFileSync('mkfifo', ['-m', '600', p]);
    expect(await problemOf(readPrivateFileChecked(p))).toBe('not-a-file');
  });

  it('refuses a file owned by another user and one over the size cap', async () => {
    const p = await file('mine');
    expect(await problemOf(readPrivateFileChecked(p, { uid: 99_999 }))).toBe('owner');
    expect(await problemOf(readPrivateFileChecked(await file('big', 'x'.repeat(100)), { maxBytes: 10 }))).toBe(
      'too-large',
    );
  });

  it('refuses a file in a folder others can write to', async () => {
    const open = join(dir, 'shared');
    await mkdir(open);
    await chmod(open, 0o777);
    const p = join(open, 'token');
    await writeFile(p, 'x');
    await chmod(p, 0o600);
    expect(await problemOf(readPrivateFileChecked(p))).toBe('folder');
    await chmod(open, 0o700);
    expect((await readPrivateFileChecked(p)).toString()).toBe('x');
  });
});
