import { describe, expect, it } from 'vitest';
import { MAX_LINK_HOPS, resolveLink, sameResolution } from './links.js';

describe('resolveLink (segment by segment, as the kernel does)', () => {
  it('resolves plain relative targets', () => {
    expect(resolveLink('docs/l', '../README.md', new Map())).toEqual({
      ok: true,
      path: 'README.md',
      via: ['', 'README.md'],
    });
    expect(resolveLink('l', '.', new Map())).toMatchObject({ ok: true, path: '' });
  });
  it('expands a link met on the way before applying `..`', () => {
    const links = new Map([['d/b', '..']]);
    expect(resolveLink('d/e', 'b/../..', links)).toEqual({ ok: false, problem: 'symlink-escapes' });
    expect(resolveLink('d/e', 'b/x', links)).toMatchObject({ ok: true, path: 'x' });
  });
  it('follows chains and reports the walk', () => {
    const links = new Map([
      ['a', 'b'],
      ['b', 'c/d'],
    ]);
    const r = resolveLink('l', 'a/f', links);
    expect(r).toEqual({ ok: true, path: 'c/d/f', via: ['c', 'c/d', 'c/d/f'] });
  });
  it('stops a loop', () => {
    const links = new Map([
      ['x', 'y'],
      ['y', 'x'],
    ]);
    expect(resolveLink('l', 'x', links)).toEqual({ ok: false, problem: 'symlink-loop' });
    expect(MAX_LINK_HOPS).toBe(40);
  });
  it('refuses absolute targets anywhere in the chain', () => {
    expect(resolveLink('l', '/etc', new Map())).toMatchObject({ ok: false });
    expect(resolveLink('l', 'a', new Map([['a', '/etc']]))).toMatchObject({ ok: false, problem: 'symlink-escapes' });
  });
  it('compares resolutions', () => {
    const a = resolveLink('l', 'x', new Map());
    expect(sameResolution(a, resolveLink('l', './x', new Map()))).toBe(true);
    expect(sameResolution(null, a)).toBe(false);
    expect(sameResolution(a, resolveLink('l', 'y', new Map()))).toBe(false);
  });
});
