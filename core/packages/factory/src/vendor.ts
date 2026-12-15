// Where a pack's built OFS output lands in a control repo's `.factory/` (plan-ofs §8.2, §8.3). A
// pack ships `ofs/` and `x-asf/` (built from its sources by `build:ofs`); `factory install` (WP5)
// copies them under these paths and lists each in lock v2's `files`. Pure: paths in, paths out.

/** The packs that ship OFS fragments (`packs/<name>/ofs/pack.ofs.yaml`). */
export const OFS_PACKS = ['core', 'security', 'new-product', 'visual'] as const;
export type OfsPack = (typeof OFS_PACKS)[number];

/** A pack's OFS manifest, relative to the pack folder. It is read by install, never vendored. */
export const PACK_OFS_MANIFEST = 'ofs/pack.ofs.yaml';
/** A pack's blueprint fragment, relative to the pack folder. */
export const PACK_BLUEPRINT = 'ofs/blueprint.yaml';
/** The pack-relative folders `build:ofs` writes and install reads. */
export const PACK_OFS_DIRS = ['ofs/', 'x-asf/'] as const;

/** Where `pack`'s blueprint fragment is vendored (§6.4). */
export const vendoredBlueprint = (pack: string): string => `x-asf/packs/${pack}/blueprint.yaml`;
/** Where `pack`'s assets are vendored (§8.3). */
export const vendoredAssets = (pack: string): string => `x-asf/packs/${pack}/assets/`;

/**
 * §8.3 "Mapping pack output to vendored paths": `ofs/<x>` → `<x>`, `ofs/blueprint.yaml` →
 * `x-asf/packs/<pack>/blueprint.yaml`, `x-asf/kit/*` → `x-asf/kit/*`, `x-asf/assets/**` →
 * `x-asf/packs/<pack>/assets/**`. Null: the file is not vendored (the manifest, the legacy sources,
 * anything else in the pack folder).
 */
export function vendoredPath(pack: string, packRel: string): string | null {
  if (packRel === PACK_OFS_MANIFEST) return null;
  if (packRel === PACK_BLUEPRINT) return vendoredBlueprint(pack);
  if (packRel.startsWith('ofs/') && packRel.length > 'ofs/'.length) return packRel.slice('ofs/'.length);
  if (/^x-asf\/kit\/[^/]+$/.test(packRel)) return packRel;
  if (packRel.startsWith('x-asf/assets/') && packRel.length > 'x-asf/assets/'.length) {
    return `${vendoredAssets(pack)}${packRel.slice('x-asf/assets/'.length)}`;
  }
  return null;
}

/** The vendored files of one pack: its `ofs/` and `x-asf/` output under their `.factory/` paths. */
export function vendorPack<T>(pack: string, files: ReadonlyMap<string, T>): Map<string, T> {
  const out = new Map<string, T>();
  for (const [rel, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const to = vendoredPath(pack, rel.startsWith('./') ? rel.slice(2) : rel);
    if (to !== null) out.set(to, bytes);
  }
  return out;
}
