import { Readable } from 'node:stream';
import { readTar, SandboxError, tarFromEntries } from '@asf/seams';
import tar from 'tar-stream';
import { describe, expect, it } from 'vitest';
import { cleanName, guardTar, refuseEntry } from './tar-guard.js';

type RawHeader = Partial<tar.Header> & { name: string };

function rawTar(headers: RawHeader[]): Readable {
  const pack = tar.pack();
  for (const h of headers) {
    if (h.type === 'file') pack.entry(h, 'x');
    else pack.entry(h);
  }
  pack.finalize();
  return pack as unknown as Readable;
}

describe('tar guard', () => {
  it('passes files, folders and symlinks, dropping special mode bits', async () => {
    const out = await readTar(
      guardTar(
        tarFromEntries([
          { path: 'a.txt', type: 'file', content: Buffer.from('a'), mode: 0o4755 },
          { path: 'd', type: 'directory' },
          { path: 'd/l', type: 'symlink', linkTarget: '../a.txt' },
        ]),
      ),
    );
    expect(out).toEqual([
      { path: 'a.txt', type: 'file', content: Buffer.from('a'), mode: 0o755 },
      { path: 'd', type: 'directory', mode: 0o755 },
      { path: 'd/l', type: 'symlink', linkTarget: '../a.txt' },
    ]);
  });

  const hostile: [string, RawHeader][] = [
    ['an escaping path', { name: '../x', type: 'file', size: 1 }],
    ['an absolute path', { name: '/etc/x', type: 'file', size: 1 }],
    ['a .git path', { name: 'sub/.git/config', type: 'file', size: 1 }],
    ['a hard link', { name: 'h', type: 'link', linkname: 'a' }],
    ['a device', { name: 'dev', type: 'character-device', devmajor: 1, devminor: 3 }],
    ['a FIFO', { name: 'fifo', type: 'fifo' }],
  ];
  for (const [what, header] of hostile) {
    it(`refuses ${what}`, async () => {
      const err = await readTar(guardTar(rawTar([{ name: 'ok.txt', type: 'file', size: 1 }, header]))).catch((e) => e);
      expect(err).toBeInstanceOf(SandboxError);
      expect((err as SandboxError).code).toBe('bad-tar');
    });
  }

  it('refuses a stream that is not a tar', async () => {
    const err = await readTar(guardTar(Readable.from([Buffer.alloc(1024, 7)]))).catch((e) => e);
    expect(err).toBeInstanceOf(SandboxError);
  });

  it('cleans names', () => {
    expect(cleanName('./a/b/')).toBe('a/b');
    for (const bad of ['', '/a', 'a/../b', 'a//b', '.', 'a\\b']) expect(cleanName(bad), bad).toBeNull();
    expect(refuseEntry('a', 'file')).toBeNull();
    expect(refuseEntry('a/.git', 'directory')).toMatch(/\.git/);
  });
});
