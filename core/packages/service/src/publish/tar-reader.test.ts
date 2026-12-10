// inv-11: sandbox output is data. The strict reader refuses every hostile entry kind.
import { Readable } from 'node:stream';
import { tarFromEntries } from '@asf/seams';
import tar from 'tar-stream';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TAR_LIMITS, readWorktreeTar } from './tar-reader.js';
import { file, rawTar, rawTarBuffer } from './testing/helpers.js';

async function packWith(headers: Parameters<tar.Pack['entry']>[0][]): Promise<Readable> {
  const pack = tar.pack();
  for (const h of headers) pack.entry(h, Buffer.alloc(0));
  pack.finalize();
  const chunks: Buffer[] = [];
  for await (const c of pack) chunks.push(c as Buffer);
  return Readable.from([Buffer.concat(chunks)]);
}

describe('readWorktreeTar: accepted', () => {
  it('reads files, modes, symlinks and directories', async () => {
    const r = await readWorktreeTar(
      tarFromEntries([
        { path: 'a.txt', type: 'file', content: Buffer.from('a') },
        { path: 'bin/run', type: 'file', content: Buffer.from('#!/bin/sh'), mode: 0o755 },
        { path: 'docs', type: 'directory' },
        { path: 'docs/link', type: 'symlink', linkTarget: '../a.txt' },
        { path: './dot.txt', type: 'file', content: Buffer.from('d') },
      ]),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries).toEqual([
      { kind: 'file', path: 'a.txt', executable: false, content: Buffer.from('a') },
      { kind: 'file', path: 'bin/run', executable: true, content: Buffer.from('#!/bin/sh') },
      { kind: 'directory', path: 'docs' },
      { kind: 'symlink', path: 'docs/link', target: '../a.txt' },
      { kind: 'file', path: 'dot.txt', executable: false, content: Buffer.from('d') },
    ]);
  });

  it('accepts an empty archive with an end marker (every file deleted)', async () => {
    const r = await readWorktreeTar(rawTar([]));
    expect(r).toEqual({ ok: true, entries: [] });
  });

  it('accepts long UTF-8 names (pax / GNU long names)', async () => {
    const long = `${'dir/'.repeat(40)}naïve-☃.txt`;
    const r = await readWorktreeTar(tarFromEntries([file(long, 'x')]));
    expect(r.ok && r.entries[0]?.path).toBe(long);
  });
});

describe('inv-11: hostile tar entries are refused', () => {
  const cases: [string, Readable | (() => Promise<Readable>), string, string][] = [
    ['absolute path', rawTar([{ name: '/etc/passwd', type: '0', content: 'x' }]), 'bad-tar', 'absolute-path'],
    ['.. segment', rawTar([{ name: '../outside', type: '0', content: 'x' }]), 'bad-tar', 'dot-dot'],
    ['inner .. segment', rawTar([{ name: 'a/../../b', type: '0', content: 'x' }]), 'bad-tar', 'dot-dot'],
    ['empty segment', rawTar([{ name: 'a//b', type: '0', content: 'x' }]), 'bad-tar', 'empty-segment'],
    ['backslash', rawTar([{ name: 'a\\..\\b', type: '0', content: 'x' }]), 'bad-tar', 'backslash'],
    ['newline in name', rawTar([{ name: 'a\nb', type: '0', content: 'x' }]), 'bad-tar', 'control-character'],
    [
      'invalid UTF-8 name',
      rawTar([{ name: Buffer.from([0x61, 0xff, 0xfe]), type: '0', content: 'x' }]),
      'bad-tar',
      'not-utf8',
    ],
    ['hard link', rawTar([{ name: 'h', type: '1', linkname: 'a.txt' }]), 'bad-tar', 'entry-type-link'],
    [
      'hard link to an outside path',
      rawTar([{ name: 'h', type: '1', linkname: '/etc/shadow' }]),
      'bad-tar',
      'entry-type-link',
    ],
    ['character device', rawTar([{ name: 'tty', type: '3' }]), 'bad-tar', 'entry-type-character-device'],
    ['block device', rawTar([{ name: 'sda', type: '4' }]), 'bad-tar', 'entry-type-block-device'],
    ['fifo', rawTar([{ name: 'pipe', type: '6' }]), 'bad-tar', 'entry-type-fifo'],
    ['absolute symlink', rawTar([{ name: 'l', type: '2', linkname: '/etc/passwd' }]), 'bad-tar', 'symlink-absolute'],
    [
      'escaping symlink',
      rawTar([{ name: 'a/l', type: '2', linkname: '../../etc/passwd' }]),
      'bad-tar',
      'symlink-escapes',
    ],
    ['symlink to ..', rawTar([{ name: 'l', type: '2', linkname: '..' }]), 'bad-tar', 'symlink-escapes'],
    [
      'entry below a symlink',
      rawTar([
        { name: 'l', type: '2', linkname: 'real' },
        { name: 'l/x', type: '0', content: 'x' },
      ]),
      'bad-tar',
      'below-symlink',
    ],
    [
      'entry below a file',
      rawTar([
        { name: 'f', type: '0', content: 'x' },
        { name: 'f/x', type: '0', content: 'x' },
      ]),
      'bad-tar',
      'below-file',
    ],
    [
      'duplicate path',
      rawTar([
        { name: 'a', type: '0', content: 'x' },
        { name: 'a', type: '0', content: 'y' },
      ]),
      'bad-tar',
      'duplicate-path',
    ],
    [
      'no end marker (truncated)',
      rawTar([{ name: 'a', type: '0', content: 'x' }], { endMarker: false }),
      'bad-tar',
      'no-end-marker',
    ],
    ['empty stream', Readable.from([Buffer.alloc(0)]), 'bad-tar', 'no-end-marker'],
    ['garbage', Readable.from([Buffer.from('not a tar at all'.repeat(64))]), 'bad-tar', 'malformed'],
    [
      'short entry',
      Readable.from([rawTarBuffer([{ name: 'a', type: '0', content: 'x', size: 4096 }], { endMarker: false })]),
      'bad-tar',
      'malformed',
    ],
    [
      'symlink with content',
      rawTar([{ name: 'l', type: '2', linkname: 'a', content: 'zz' }]),
      'bad-tar',
      'non-file-with-content',
    ],
    [
      'pax-path traversal',
      () => packWith([{ name: 'x'.repeat(120).concat('/../../../escape'), type: 'file', size: 0 }]),
      'bad-tar',
      'dot-dot',
    ],
  ];
  for (const [name, source, check, rule] of cases) {
    it(`${name} → ${check} (${rule})`, async () => {
      const s = typeof source === 'function' ? await source() : source;
      const r = await readWorktreeTar(s);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.check).toBe(check);
      expect(r.rule).toBe(rule);
    });
  }
});

describe('size caps → too-large', () => {
  const small = { ...DEFAULT_TAR_LIMITS, maxFileBytes: 1000, maxTotalBytes: 1500, maxEntries: 3 };
  it('one file over the cap, refused from the header', async () => {
    // Declared 1 GiB; the reader must refuse before reading the body.
    const r = await readWorktreeTar(
      Readable.from([rawTarBuffer([{ name: 'big', type: '0', size: 1024 ** 3 }], { endMarker: false })]),
      small,
    );
    expect(r).toMatchObject({
      ok: false,
      check: 'too-large',
      rule: 'file-too-large',
      size: { got: 1024 ** 3, limit: 1000 },
    });
  });
  it('the sum of files over the cap', async () => {
    const r = await readWorktreeTar(tarFromEntries([file('a', 'x'.repeat(900)), file('b', 'y'.repeat(900))]), small);
    expect(r).toMatchObject({
      ok: false,
      check: 'too-large',
      rule: 'total-too-large',
      size: { got: 1800, limit: 1500 },
    });
  });
  it('too many entries', async () => {
    const r = await readWorktreeTar(tarFromEntries(['a', 'b', 'c', 'd'].map((p) => file(p, ''))), small);
    expect(r).toMatchObject({
      ok: false,
      check: 'too-large',
      rule: 'too-many-entries',
      size: { got: 4, limit: 3 },
    });
  });
  it('a stream far longer than the caps allow', async () => {
    async function* endless() {
      for (let i = 0; i < 10_000; i++) yield Buffer.alloc(64 * 1024);
    }
    const r = await readWorktreeTar(Readable.from(endless()), small);
    expect(r).toMatchObject({ ok: false });
  });
  it('a path over the byte cap', async () => {
    const r = await readWorktreeTar(tarFromEntries([file(`${'d/'.repeat(2100)}x`, '')]));
    expect(r).toMatchObject({ ok: false, check: 'bad-tar', rule: 'path-too-long' });
  });
});
