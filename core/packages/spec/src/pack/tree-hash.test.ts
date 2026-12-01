// Invariant 24: the content hash is one function for `factory install` and apply.
import { createHash } from 'node:crypto';
import type { PackTreeEntry } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { spec } from '../loader.js';
import { PackTreeError, treeHash } from './tree-hash.js';

const sha = (c: string) => c.repeat(40);
const entries: PackTreeEntry[] = [
  { mode: '100644', path: 'skills/triage/SKILL.md', blobSha: sha('b') },
  { mode: '100644', path: 'pack.yaml', blobSha: sha('a') },
  { mode: '100755', path: 'skills/onboard/scripts/detect', blobSha: sha('c') },
];

describe('treeHash', () => {
  it('is sha256 over sorted `<mode> <path> <blob-sha>` lines, one newline after each', () => {
    const lines = [
      `100644 pack.yaml ${sha('a')}\n`,
      `100755 skills/onboard/scripts/detect ${sha('c')}\n`,
      `100644 skills/triage/SKILL.md ${sha('b')}\n`,
    ].join('');
    expect(treeHash(entries)).toBe(`sha256:${createHash('sha256').update(lines).digest('hex')}`);
    expect(treeHash(entries)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('does not depend on input order, and changes with one byte of any field', () => {
    const h = treeHash(entries);
    expect(treeHash([...entries].reverse())).toBe(h);
    expect(treeHash(entries.map((e, i) => (i === 0 ? { ...e, blobSha: sha('d') } : e)))).not.toBe(h);
    expect(treeHash(entries.map((e, i) => (i === 2 ? { ...e, mode: '100644' } : e)))).not.toBe(h);
    expect(treeHash(entries.slice(1))).not.toBe(h);
  });

  it('sorts bytewise, as git does', () => {
    const a = [
      { mode: '100644', path: 'a-b', blobSha: sha('1') },
      { mode: '100644', path: 'a/b', blobSha: sha('2') },
      { mode: '100644', path: 'aé', blobSha: sha('3') },
    ];
    const expected = [`100644 a-b ${sha('1')}\n`, `100644 a/b ${sha('2')}\n`, `100644 aé ${sha('3')}\n`].join('');
    expect(treeHash(a.reverse())).toBe(`sha256:${createHash('sha256').update(expected).digest('hex')}`);
  });

  it.each([
    ['a symlink', { mode: '120000', path: 'kit/run.md', blobSha: sha('a') }],
    ['a submodule', { mode: '160000', path: 'vendor', blobSha: sha('a') }],
    ['a dot-dot path', { mode: '100644', path: '../x', blobSha: sha('a') }],
    ['an absolute path', { mode: '100644', path: '/etc/x', blobSha: sha('a') }],
    ['a newline in a path', { mode: '100644', path: 'a\nb', blobSha: sha('a') }],
    ['a short blob SHA', { mode: '100644', path: 'a', blobSha: 'abc' }],
  ])('refuses %s', (_name, entry) => {
    expect(() => treeHash([entry])).toThrow(PackTreeError);
  });

  it('refuses a path listed twice', () => {
    expect(() => treeHash([entries[0] as PackTreeEntry, entries[0] as PackTreeEntry])).toThrow(PackTreeError);
  });

  it('is SpecApi.treeHash', () => {
    expect(spec.treeHash(entries)).toBe(treeHash(entries));
  });
});
