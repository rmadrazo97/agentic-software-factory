// plan-ofs WP6b (§8.1, §8.6; review of #204): the pack source on an OFS install. Adopted packs are
// kept apart from the evicting caches; once a tree has been adopted, a pack that is not there is
// refused, never rebuilt from the pack repo's legacy files. `resolveRef` takes a tag from the forge.
import type { CorePack, LockedPack } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { PackRefused } from '../context.js';
import { LockedPackSource } from './source.js';

const lock = (n: number, ref = 'v0.9.0'): LockedPack => ({
  alias: 'core',
  git: 'https://github.com/asf-packs/core',
  ref,
  commit: String(n).repeat(40).slice(0, 40),
  contentHash: `sha256:${String(n).repeat(64).slice(0, 64)}`,
});
const pack = { name: 'core' } as unknown as CorePack;

function source(tags: Record<string, string> = {}) {
  const fetched: string[] = [];
  const src = new LockedPackSource({
    forge: {
      mirrorCommit: async (_r, c) => {
        fetched.push(c);
        throw new Error('offline');
      },
      resolveTag: async (_r, t) => {
        const c = tags[t];
        if (!c) throw new Error('no such tag');
        return c;
      },
    },
    treeHash: () => 'sha256:x',
    loadPack: () => pack,
    memoryEntries: 1,
  });
  return { src, fetched };
}

describe('LockedPackSource after an OFS apply', () => {
  it('an adopted pack is served past the memory cache size; any other is refused without a fetch', async () => {
    const { src, fetched } = source();
    src.adoptVendored({ core: { lock: lock(1), pack } });
    src.adoptVendored({ core: { lock: lock(2), pack } });
    expect(await src.load(lock(1))).toBe(pack);
    expect(await src.load(lock(2))).toBe(pack);
    await expect(src.load(lock(3))).rejects.toEqual(new PackRefused('fetch'));
    expect(fetched).toEqual([]);
  });

  it('before any adoption, a miss fetches as before (the legacy path)', async () => {
    const { src, fetched } = source();
    await expect(src.load(lock(3))).rejects.toBeInstanceOf(PackRefused);
    expect(fetched).toHaveLength(1);
  });

  it('resolveRef: a SHA ref is itself; a tag is asked of the forge; anything else refuses', async () => {
    const { src } = source({ 'v0.9.0': 'c'.repeat(40) });
    expect(await src.resolveRef(lock(1))).toBe('c'.repeat(40));
    expect(await src.resolveRef(lock(1, 'a'.repeat(40)))).toBe('a'.repeat(40));
    await expect(src.resolveRef(lock(1, 'v1.0.0'))).rejects.toBeInstanceOf(PackRefused);
    await expect(src.resolveRef(lock(1, 'main'))).rejects.toBeInstanceOf(PackRefused);
  });
});
